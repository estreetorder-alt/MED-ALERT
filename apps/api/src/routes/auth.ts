import type { LoginDevice } from '@medalert/shared';
import { body, requireUser, router, SESSION_LIFE, type Ctx } from '../app';
import { hmac, randomCode, randomToken, safeEqual, sha256 } from '../crypto';
import { all, fail, first, isAdminEmail, isDev, isTester, isTestVersion, MIN, q, setClause, uid } from '../env';
import { channelsAvailable, deliver, queue } from '../notify';
import * as S from '../schemas';

export const MAX_DEVICES = 5;
const ip = (c: Ctx) => c.req.header('cf-connecting-ip') ?? 'local';

export const deviceDto = (d: any, currentId: string): LoginDevice => ({
  id: d.id, name: d.name, platform: d.platform, lastSeenAt: d.last_seen_at, createdAt: d.created_at, current: d.id === currentId,
  notificationsAllowed: d.notifications_allowed === null ? null : !!d.notifications_allowed,
});

export const auth = router()
  .post('/code', async (c) => {
    const { destination } = await body(c, S.destination);
    const isEmail = destination.includes('@');
    const tester = isTester(c.env, destination);
    if (isTestVersion(c.env) && !tester) fail(403, 'invited_only', 'This is a test version. Only invited testers can sign in.');
    if (!tester && !channelsAvailable(c.env)[isEmail ? 'email' : 'sms']) {
      fail(400, 'channel_unavailable', isEmail ? 'Email sign-in is not available yet.' : 'Text message sign-in is not available yet. Please use your email address.');
    }
    const now = Date.now();
    const recent = await first(c.env,
      `SELECT SUM(destination = ?) AS mine, SUM(ip = ?) AS from_ip, MAX(CASE WHEN destination = ? THEN created_at END) AS last
         FROM otp_codes WHERE created_at > ? AND (destination = ? OR ip = ?)`,
      destination, ip(c), destination, now - 60 * MIN, destination, ip(c));
    if ((recent?.last ?? 0) > now - 30_000) fail(429, 'slow_down', 'Please wait 30 seconds before asking for another code.');
    if ((recent?.mine ?? 0) >= 5 || (recent?.from_ip ?? 0) >= 20) fail(429, 'slow_down', 'Too many codes requested. Please try again in an hour.');
    const code = tester ? c.env.TEST_CODE! : randomCode();
    const id = uid();
    await q(c.env, 'INSERT INTO otp_codes (id, destination, code_hash, ip, created_at, expires_at) VALUES (?,?,?,?,?,?)',
      id, destination, await hmac(c.env.OTP_KEY, `${id}:${code}`), ip(c), now, now + 10 * MIN).run();
    if (tester) return c.json({ sent: true, useTestCode: true });
    const sent = await sendCode(c, destination, code, isEmail);
    if (!sent) fail(500, 'send_failed', 'We could not send the code. Please try again.');
    return c.json({ sent: true, ...(isDev(c.env) ? { devCode: code } : {}) });
  })

  .post('/verify', async (c) => {
    const r = await body(c, S.verify);
    const now = Date.now();
    // Count the attempt before comparing, so parallel guesses cannot exceed the limit.
    const otp = await first(c.env,
      `UPDATE otp_codes SET attempts = attempts + 1
        WHERE id = (SELECT id FROM otp_codes WHERE destination = ? ORDER BY created_at DESC LIMIT 1)
          AND consumed_at IS NULL AND expires_at > ? AND attempts < 8 RETURNING *`, r.destination, now);
    if (!otp || !safeEqual(otp.code_hash, await hmac(c.env.OTP_KEY, `${otp.id}:${r.code}`))) {
      fail(400, 'wrong_code', 'That code is not right or has expired. Check it, or ask for a new one.');
    }
    const column = r.destination.includes('@') ? 'email' : 'phone';
    let user = await first(c.env, `SELECT * FROM users WHERE ${column} = ?`, r.destination);
    if (user?.status === 'suspended') fail(403, 'suspended', 'This account is suspended. Please contact support.');

    const devices = user ? await all(c.env, 'SELECT * FROM login_devices WHERE user_id = ? ORDER BY last_seen_at DESC', user.id) : [];
    const known = devices.find((d) => d.install_id === r.installId);
    const replace = devices.find((d) => d.id === r.replaceDeviceId);
    if (!known && !replace && devices.length >= MAX_DEVICES) {
      // The code stays valid so the person can pick a device to remove and continue.
      return c.json({ deviceLimit: true, devices: devices.map((d) => deviceDto(d, '')) });
    }
    const consumed = await q(c.env, 'UPDATE otp_codes SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL', now, otp.id).run();
    if (!consumed.meta.changes) fail(400, 'wrong_code', 'That code was already used. Ask for a new one.');

    if (!user) {
      await q(c.env, `INSERT OR IGNORE INTO users (id, ${column}, time_zone, created_at) VALUES (?,?,?,?)`, uid(), r.destination, r.timeZone ?? 'America/New_York', now).run();
      user = await first(c.env, `SELECT * FROM users WHERE ${column} = ?`, r.destination);
    }
    if (column === 'email' && isAdminEmail(c.env, r.destination) && user.role !== 'admin') {
      await q(c.env, `UPDATE users SET role = 'admin' WHERE id = ?`, user.id).run();
    }
    const deviceId = known?.id ?? uid();
    const token = randomToken();
    await c.env.DB.batch([
      ...(replace && !known ? [q(c.env, 'DELETE FROM login_devices WHERE id = ? AND user_id = ?', replace.id, user.id)] : []),
      q(c.env, `INSERT INTO login_devices (id, user_id, install_id, name, platform, last_seen_at, created_at) VALUES (?,?,?,?,?,?,?)
                ON CONFLICT (user_id, install_id) DO UPDATE SET name = excluded.name, last_seen_at = excluded.last_seen_at`,
        deviceId, user.id, r.installId, r.deviceName, r.platform, now, now),
      q(c.env, 'DELETE FROM sessions WHERE login_device_id = ?', deviceId),
      q(c.env, 'INSERT INTO sessions (token_hash, user_id, login_device_id, created_at, expires_at) VALUES (?,?,?,?,?)',
        await sha256(token), user.id, deviceId, now, now + SESSION_LIFE),
    ]);
    if (!known && devices.length) c.executionCtx.waitUntil(alertNewDevice(c, user, r.deviceName, deviceId, now));
    return c.json({ token, isNew: !user.name });
  })

  .post('/sign-out', requireUser, async (c) => {
    await q(c.env, 'DELETE FROM login_devices WHERE id = ?', c.get('deviceId')).run();
    return c.json({ ok: true });
  })
  .get('/devices', requireUser, async (c) =>
    c.json((await all(c.env, 'SELECT * FROM login_devices WHERE user_id = ? ORDER BY last_seen_at DESC', c.get('user').id)).map((d) => deviceDto(d, c.get('deviceId')))))
  .delete('/devices/:id', requireUser, async (c) => {
    // Sessions go with the device, so the removed phone is signed out at once.
    const r = await q(c.env, 'DELETE FROM login_devices WHERE id = ? AND user_id = ?', c.req.param('id')!, c.get('user').id).run();
    if (!r.meta.changes) fail(404, 'not_found', 'That device was already removed.');
    return c.json({ ok: true });
  })
  .post('/heartbeat', requireUser, async (c) => {
    const h = await body(c, S.heartbeat);
    const now = Date.now();
    const set = setClause({
      push_token: h.pushToken, notifications_allowed: h.notificationsAllowed, battery: h.battery,
      local_reminders_until: h.localRemindersUntil, last_seen_at: now,
    });
    await c.env.DB.batch([
      // A push token belongs to one signed-in person at a time.
      ...(h.pushToken ? [q(c.env, 'UPDATE login_devices SET push_token = NULL WHERE push_token = ? AND id <> ?', h.pushToken, c.get('deviceId'))] : []),
      q(c.env, `UPDATE login_devices SET ${set.sql} WHERE id = ?`, ...set.params, c.get('deviceId')),
    ]);
    return c.json({ ok: true });
  });

async function sendCode(c: Ctx, to: string, code: string, isEmail: boolean): Promise<boolean> {
  const env = c.env;
  if (isDev(env)) return true;
  const signal = AbortSignal.timeout(10_000);
  const text = `Your MED ALERT code is ${code}. It works for 10 minutes. We will never ask you for this code.`;
  const r = isEmail
    ? await fetch('https://api.resend.com/emails', {
        method: 'POST', signal, headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject: `${code} is your MED ALERT code`, text }),
      })
    : await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`, {
        method: 'POST', signal, headers: { authorization: `Basic ${btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`)}` },
        body: new URLSearchParams({ To: to, From: env.TWILIO_FROM!, Body: text }),
      });
  if (!r.ok) console.error('code not sent', r.status);
  return r.ok;
}

async function alertNewDevice(c: Ctx, user: any, deviceName: string, deviceId: string, now: number) {
  const others = await all(c.env, 'SELECT id, push_token FROM login_devices WHERE user_id = ? AND id <> ? AND push_token IS NOT NULL', user.id, deviceId);
  const m = {
    userId: user.id, kind: 'security', refId: deviceId, title: 'New sign-in to your account',
    body: `Your account was just used to sign in on ${deviceName}. If this was not you, open Settings and remove that device.`,
  };
  const statements = others.map((d) => queue(c.env, now, { ...m, channel: 'push', target: d.push_token, dedupeKey: `signin:${deviceId}:${now}:${d.id}` }));
  if (user.email) statements.push(queue(c.env, now, { ...m, channel: 'email', target: user.email, dedupeKey: `signin:${deviceId}:${now}:email` }));
  if (statements.length) await c.env.DB.batch(statements);
  await deliver(c.env, now, deviceId);
}
