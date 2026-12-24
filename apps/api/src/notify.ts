import { all, bit, first, isDev, MIN, q, uid, type Env } from './env';
import { sendGmail, SmtpError } from './smtp';
import { parseAccount, sendFcm } from './fcm';
import { parseSubscription, sendWebPush } from './webpush';

export interface Message {
  userId: string;
  channel: 'push' | 'email' | 'sms';
  kind: string;
  critical?: boolean;
  target: string;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  refId?: string;
  alertId?: string;
  /** The same key is only ever sent once. */
  dedupeKey: string;
}
/** SQL condition checked inside the transaction, so a message is only queued if the state change happened. */
export interface Guard { sql: string; params: (string | number)[] }

export function queue(env: Env, now: number, m: Message, guard?: Guard): D1PreparedStatement {
  return q(env,
    `INSERT OR IGNORE INTO notifications
       (id, user_id, alert_id, channel, kind, critical, target, title, body, data, ref_id, dedupe_key, next_attempt_at, created_at)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? ${guard ? `WHERE ${guard.sql}` : ''}`,
    uid(), m.userId, m.alertId ?? null, m.channel, m.kind, bit(!!m.critical), m.target, m.title, m.body,
    m.data ? JSON.stringify(m.data) : null, m.refId ?? null, m.dedupeKey, now, now, ...(guard?.params ?? []));
}

/** Messages to every phone the person is signed in on. */
export async function pushToUser(
  env: Env, userId: string,
  m: Omit<Message, 'userId' | 'channel' | 'target'>,
  opts: { skipIfLocal?: boolean; now: number },
): Promise<Message[]> {
  const devices = await all(env,
    `SELECT d.id, d.push_token, d.local_reminders_until FROM login_devices d JOIN users u ON u.id = d.user_id
      WHERE d.user_id = ? AND d.push_token IS NOT NULL AND u.push_enabled = 1`, userId);
  return devices
    // The phone rings the first reminder itself, even offline; a push would ring it twice.
    .filter((d) => !(opts.skipIfLocal && d.local_reminders_until > opts.now))
    .map((d) => ({ ...m, userId, channel: 'push', target: d.push_token, dedupeKey: `${m.dedupeKey}:${d.id}` }));
}

/** Messages to the app of a contact who connected it. Their own reminder setting does not apply: this is about someone else. */
export async function linkedPush(env: Env, linkedUserId: string, m: Omit<Message, 'channel' | 'target'>): Promise<Message[]> {
  return (await all(env, 'SELECT id, push_token FROM login_devices WHERE user_id = ? AND push_token IS NOT NULL', linkedUserId))
    .map((d) => ({ ...m, channel: 'push', target: d.push_token, dedupeKey: `${m.dedupeKey}:app:${d.id}` }));
}

type Result =
  | { status: 'sent'; providerId?: string }
  | { status: 'not_configured' | 'simulated' }
  | { status: 'failed'; error: string; retry: boolean };

const httpFailure = async (r: Response): Promise<Result> => ({
  status: 'failed', error: `HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`, retry: r.status === 429 || r.status >= 500,
});

const gmail = (env: Env) => (env.GMAIL_ADDRESS && env.GMAIL_APP_PASSWORD ? { user: env.GMAIL_ADDRESS.trim(), password: env.GMAIL_APP_PASSWORD.replace(/\s/g, '') } : null);
const resend = (env: Env) => !!(env.RESEND_API_KEY && env.EMAIL_FROM);
export const usesGmail = (env: Env) => !resend(env) && !!gmail(env);

/** One email, through Resend when it is set up and otherwise through Gmail. */
export async function sendEmail(env: Env, m: { id: string; to: string; subject: string; text: string }): Promise<Result> {
  if (resend(env)) {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(10_000),
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json', 'idempotency-key': m.id },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [m.to], subject: m.subject, text: m.text }),
    });
    return r.ok ? { status: 'sent', providerId: ((await r.json()) as any).id } : httpFailure(r);
  }
  const login = gmail(env);
  if (!login) return { status: isDev(env) ? 'simulated' : 'not_configured' };
  try {
    await sendGmail(login, m);
    return { status: 'sent' };
  } catch (e) {
    return { status: 'failed', error: String(e).slice(0, 200), retry: !(e instanceof SmtpError) || e.retry };
  }
}

const twilio = (env: Env) => !!(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_FROM);
const telnyx = (env: Env) => !!(env.TELNYX_API_KEY && env.TELNYX_FROM);

export async function sendSms(env: Env, m: { to: string; text: string }): Promise<Result> {
  const signal = AbortSignal.timeout(10_000);
  if (telnyx(env)) {
    const r = await fetch('https://api.telnyx.com/v2/messages', {
      method: 'POST', signal, headers: { authorization: `Bearer ${env.TELNYX_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: env.TELNYX_FROM, to: m.to, text: m.text }),
    });
    return r.ok ? { status: 'sent', providerId: ((await r.json()) as any).data?.id } : httpFailure(r);
  }
  if (!twilio(env)) return { status: isDev(env) ? 'simulated' : 'not_configured' };
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
    method: 'POST', signal,
    headers: { authorization: `Basic ${btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`)}` },
    body: new URLSearchParams({ To: m.to, From: env.TWILIO_FROM!, Body: m.text, StatusCallback: `${env.PUBLIC_API_URL}/hooks/twilio` }),
  });
  return r.ok ? { status: 'sent', providerId: ((await r.json()) as any).sid } : httpFailure(r);
}

async function send(env: Env, n: any): Promise<Result> {
  const signal = AbortSignal.timeout(10_000);
  if (n.channel === 'push') {
    if (isDev(env)) return { status: 'simulated' };
    const data = n.data ? JSON.parse(n.data) : {};
    const subscription = n.target.startsWith('{') ? parseSubscription(n.target) : null;
    if (subscription) {
      if (!env.VAPID_KEY) return { status: 'not_configured' };
      const r = await sendWebPush(env.VAPID_KEY, env.PUBLIC_API_URL, subscription, { title: n.title, body: n.body, tag: n.ref_id, url: data.url }, signal);
      if (r.ok) return { status: 'sent' };
      // The person removed the app or turned notifications off.
      if (r.status === 404 || r.status === 410) await q(env, 'UPDATE login_devices SET push_token = NULL WHERE push_token = ?', n.target).run();
      return httpFailure(r);
    }
    if (n.target.startsWith('fcm:')) {
      const account = env.FIREBASE_ACCOUNT ? parseAccount(env.FIREBASE_ACCOUNT) : null;
      if (!account) return { status: 'not_configured' };
      const r = await sendFcm(account, n.target.slice(4), { title: n.title, body: n.body, category: data.category, channel: n.critical ? 'urgent' : 'reminders', data }, signal);
      if (r.ok) return { status: 'sent' };
      // The app was removed from the phone.
      if (r.status === 404) await q(env, 'UPDATE login_devices SET push_token = NULL WHERE push_token = ?', n.target).run();
      return httpFailure(r);
    }
    const r = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST', signal,
      headers: {
        'content-type': 'application/json',
        ...(env.EXPO_ACCESS_TOKEN ? { authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` } : {}),
      },
      body: JSON.stringify({
        to: n.target, title: n.title, body: n.body, data, sound: 'default', priority: 'high',
        interruptionLevel: 'time-sensitive', categoryId: data.category, channelId: n.critical ? 'urgent' : 'reminders',
      }),
    });
    if (!r.ok) return httpFailure(r);
    const ticket = ((await r.json()) as any).data;
    if (ticket.status === 'ok') return { status: 'sent', providerId: ticket.id };
    const error = ticket.details?.error ?? ticket.message ?? 'Push rejected';
    if (error === 'DeviceNotRegistered') await q(env, 'UPDATE login_devices SET push_token = NULL WHERE push_token = ?', n.target).run();
    return { status: 'failed', error, retry: error === 'MessageRateExceeded' };
  }
  if (n.channel === 'email') return sendEmail(env, { id: n.id, to: n.target, subject: n.title, text: n.body });
  return sendSms(env, { to: n.target, text: n.body });
}

/** Send whatever is due. Rows are leased first, so overlapping runs do not send twice. */
export async function deliver(env: Env, now: number, onlyRef?: string): Promise<number> {
  const rows = await all(env,
    `UPDATE notifications SET next_attempt_at = ?, attempts = attempts + 1
      WHERE id IN (SELECT id FROM notifications WHERE next_attempt_at <= ? AND status = 'queued' ${onlyRef ? 'AND ref_id = ?' : ''}
                    ORDER BY critical DESC, next_attempt_at LIMIT ?)
      RETURNING *`,
    now + 2 * MIN, now, ...(onlyRef ? [onlyRef] : []), Number(env.TICK_BATCH ?? 20));
  await Promise.all(rows.map(async (n) => {
    let r: Result;
    try {
      r = await send(env, n);
    } catch (e) {
      r = { status: 'failed', error: String(e).slice(0, 200), retry: true };
    }
    if (r.status === 'failed') {
      const again = r.retry && n.attempts < (n.critical ? 8 : 3);
      await q(env, 'UPDATE notifications SET status = ?, error = ?, next_attempt_at = ? WHERE id = ?',
        again ? 'queued' : 'failed', r.error, again ? now + n.attempts * MIN : null, n.id).run();
      return;
    }
    const providerId = r.status === 'sent' ? r.providerId ?? null : null;
    // A push is checked again later: Expo reports Apple/Google rejections in a receipt.
    await q(env, `UPDATE notifications SET status = ?, provider_id = ?, sent_at = ?, error = NULL, next_attempt_at = ? WHERE id = ? AND status = 'queued'`,
      r.status, providerId, r.status === 'not_configured' ? null : now, n.channel === 'push' && providerId ? now + 5 * MIN : null, n.id).run();
  }));
  return rows.length;
}

export async function checkPushReceipts(env: Env, now: number) {
  const rows = await all(env,
    `SELECT id, provider_id, target FROM notifications WHERE next_attempt_at <= ? AND status = 'sent' AND channel = 'push' LIMIT 100`, now);
  if (!rows.length) return;
  const r = await fetch('https://exp.host/--/api/v2/push/getReceipts', {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ ids: rows.map((x) => x.provider_id) }),
  });
  if (!r.ok) return;
  const receipts = ((await r.json()) as any).data ?? {};
  const work = rows.flatMap((x) => {
    const bad = receipts[x.provider_id]?.status === 'error' ? receipts[x.provider_id] : null;
    const code = bad?.details?.error ?? bad?.message;
    return [
      bad
        ? q(env, `UPDATE notifications SET status = 'failed', error = ?, next_attempt_at = NULL WHERE id = ?`, code ?? 'Rejected', x.id)
        : q(env, 'UPDATE notifications SET next_attempt_at = NULL WHERE id = ?', x.id),
      ...(code === 'DeviceNotRegistered' ? [q(env, 'UPDATE login_devices SET push_token = NULL WHERE push_token = ?', x.target)] : []),
    ];
  });
  await env.DB.batch(work);
}

/** Called by the signed provider webhooks. */
export async function recordProviderStatus(env: Env, providerId: string, outcome: 'delivered' | 'failed', error: string | null) {
  const row = await first(env, 'SELECT id FROM notifications WHERE provider_id = ?', providerId);
  if (!row) return;
  await q(env, `UPDATE notifications SET status = ?, delivered_at = ?, error = ? WHERE id = ? AND status <> 'delivered'`,
    outcome, outcome === 'delivered' ? Date.now() : null, error, row.id).run();
}

export const channelsAvailable = (env: Env) => ({
  email: isDev(env) || resend(env) || !!gmail(env),
  sms: isDev(env) || twilio(env) || telnyx(env),
  android: isDev(env) || !!env.FIREBASE_ACCOUNT,
});
