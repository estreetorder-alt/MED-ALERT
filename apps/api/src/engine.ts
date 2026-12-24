import { nextOccurrence, zonedToUtc, type Checkin, type MissReason, type SosEvent } from '@medalert/shared';
import { randomToken } from './crypto';
import { all, bit, DAY, fail, first, MIN, q, uid, type Env } from './env';
import { channelsAvailable, checkPushReceipts, deliver, linkedPush, pushToUser, queue, type Guard, type Message } from './notify';

/** How early "I'm okay" may answer the next check-in. */
const EARLY = 120 * MIN;
const DOSE_REMINDERS = 3;
const DOSE_INTERVAL = 15 * MIN;
const DOSE_GRACE = 60 * MIN;
const SOS_REPEAT = 5 * MIN;
const SOS_REPEATS = 3;
export const LOCATION_CURRENT = 2 * MIN;

export function logEvent(env: Env, e: {
  userId: string; id?: string; type: string; source: string; refId?: string; occurredAt: number; now: number; detail?: string; status?: string;
}, guard?: Guard) {
  return q(env,
    `INSERT OR IGNORE INTO events (user_id, id, type, source, ref_id, occurred_at, received_at, status, detail)
     SELECT ?,?,?,?,?,?,?,?,? ${guard ? `WHERE ${guard.sql}` : ''}`,
    e.userId, e.id ?? uid(), e.type, e.source, e.refId ?? null, e.occurredAt, e.now, e.status ?? 'processed', e.detail ?? '', ...(guard?.params ?? []));
}

const isOpen = (id: string, status: string): Guard =>
  ({ sql: 'EXISTS (SELECT 1 FROM checkins WHERE id = ? AND status = ?)', params: [id, status] });

/**
 * Each contact hears on every route they have: text, email, and the app if they
 * connected it. More than one route beats one.
 */
export async function contactMessages(
  env: Env, c: { phone: string | null; email: string | null; linked_user_id: string | null },
  m: Omit<Message, 'channel' | 'target'>, url?: string,
): Promise<Message[]> {
  const can = channelsAvailable(env);
  const app = c.linked_user_id ? await linkedPush(env, c.linked_user_id, { ...m, data: { url } }) : [];
  const out: Message[] = [];
  if (c.phone && (can.sms || (!c.email && !app.length))) out.push({ ...m, channel: 'sms', target: c.phone, dedupeKey: `${m.dedupeKey}:sms` });
  if (c.email && (can.email || (!out.length && !app.length))) out.push({ ...m, channel: 'email', target: c.email, dedupeKey: `${m.dedupeKey}:email` });
  return [...app, ...out];
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'They';
const link = (env: Env, token: string) => `${env.PUBLIC_API_URL}/r/${token}`;

// ---------------------------------------------------------------- check-ins

export const checkinDto = (r: any): Checkin => ({
  id: r.id, scheduleId: r.schedule_id, label: r.label, scheduledFor: r.scheduled_for, status: r.status,
  remindersSent: r.reminders_sent, snoozeCount: r.snooze_count,
  canSnooze: r.status === 'pending' && r.snooze_count < r.max_snoozes,
  nextActionAt: r.next_action_at, resolvedAt: r.resolved_at, missReason: r.miss_reason,
});
export const CHECKIN_SELECT =
  'SELECT c.*, s.label, s.max_snoozes, s.snooze_min FROM checkins c JOIN checkin_schedules s ON s.id = c.schedule_id';

/** Turn a due schedule into a check-in and move the schedule on. Safe to repeat. */
async function materializeCheckin(env: Env, s: any, now: number) {
  const next = nextOccurrence(s.time, s.days, s.time_zone, Math.max(now, s.next_run_at));
  await env.DB.batch([
    q(env, 'UPDATE checkin_schedules SET next_run_at = ? WHERE id = ? AND next_run_at = ?', next, s.id, s.next_run_at),
    q(env, `INSERT OR IGNORE INTO checkins (id, user_id, schedule_id, scheduled_for, next_action_at) VALUES (?,?,?,?,?)`,
      uid(), s.user_id, s.id, s.next_run_at, Math.max(now, s.next_run_at)),
  ]);
}

/** Best explanation for silence. It is shown as a possibility, never as a fact. */
async function missReason(env: Env, checkin: any, now: number): Promise<MissReason> {
  const devices = await all(env, `SELECT * FROM login_devices WHERE user_id = ? AND (platform <> 'web' OR push_token IS NOT NULL) ORDER BY last_seen_at DESC`, checkin.user_id);
  if (devices.length && devices.every((d) => d.notifications_allowed === 0)) return 'notifications_off';
  const sent = await all(env, 'SELECT status FROM notifications WHERE ref_id = ?', checkin.id);
  if (sent.length && sent.every((n) => n.status === 'failed' || n.status === 'not_configured')) return 'delivery_failed';
  const latest = devices[0];
  if (latest && latest.battery !== null && latest.battery <= 5 && latest.last_seen_at < checkin.scheduled_for) return 'battery_empty';
  if (latest && now - latest.last_seen_at > 2 * DAY) return 'phone_offline';
  return 'no_response';
}

const REASON_TEXT: Record<MissReason, string> = {
  no_response: 'We do not know why.',
  delivery_failed: 'Our reminders may not have reached their phone.',
  notifications_off: 'Notifications are turned off on their phone, so they may not have seen the reminder.',
  phone_offline: 'Their phone has not connected to us for more than two days.',
  battery_empty: 'Their phone battery was nearly empty when it last connected.',
};

async function advanceCheckin(env: Env, c: any, now: number) {
  if (c.status === 'pending' && c.reminders_sent < c.reminder_count) {
    const n = c.reminders_sent + 1;
    const final = n === c.reminder_count;
    const guard: Guard = { sql: `EXISTS (SELECT 1 FROM checkins WHERE id = ? AND status = 'pending' AND reminders_sent = ?)`, params: [c.id, n] };
    const base = {
      kind: 'checkin_reminder', critical: final, refId: c.id, dedupeKey: `checkin:${c.id}:${c.snooze_count}:${n}`,
      title: final ? 'Last reminder: are you okay?' : 'Time to check in',
      body: final ? 'Please answer now, or we will let your emergency contacts know.' : `${c.label}: let us know you are okay.`,
      data: { category: 'checkin', scheduleId: c.schedule_id, checkinId: c.id },
    };
    const messages = await pushToUser(env, c.user_id, base, { skipIfLocal: n === 1 && c.snooze_count === 0, now });
    if (final && c.user_email && c.email_enabled) messages.push({ ...base, userId: c.user_id, channel: 'email', target: c.user_email, dedupeKey: `${base.dedupeKey}:email` });
    await env.DB.batch([
      q(env, `UPDATE checkins SET reminders_sent = ?, next_action_at = ? WHERE id = ? AND status = 'pending' AND next_action_at = ?`,
        n, now + c.reminder_interval_min * MIN, c.id, c.next_action_at),
      ...messages.map((m) => queue(env, now, m, guard)),
    ]);
    return;
  }

  if (c.status === 'pending') {
    const reason = await missReason(env, c, now);
    const push = await pushToUser(env, c.user_id, {
      kind: 'checkin_missed', critical: true, refId: c.id, dedupeKey: `missed:${c.id}`,
      title: 'You missed a check-in', body: 'We are letting your contacts know. If you are okay, tap to tell them.',
      data: { category: 'checkin', scheduleId: c.schedule_id, checkinId: c.id },
    }, { now });
    await env.DB.batch([
      q(env, `UPDATE checkins SET status = 'missed', miss_reason = ?, next_action_at = ? WHERE id = ? AND status = 'pending' AND next_action_at = ?`,
        reason, now, c.id, c.next_action_at),
      logEvent(env, { userId: c.user_id, id: `missed:${c.id}`, type: 'CHECK_IN_MISSED', source: 'server', refId: c.id, occurredAt: now, now, detail: c.label }, isOpen(c.id, 'missed')),
      ...push.map((m) => queue(env, now, m, isOpen(c.id, 'missed'))),
    ]);
    return;
  }

  // Missed: alert contacts one at a time, in order, until someone answers.
  const answered = await first(env, 'SELECT 1 FROM alerts WHERE ref_id = ? AND acknowledged_at IS NOT NULL', c.id);
  const waiting = answered ? [] : await all(env,
    `SELECT * FROM contacts WHERE user_id = ? AND notify_checkins = 1 AND id NOT IN (SELECT contact_id FROM alerts WHERE ref_id = ? AND contact_id IS NOT NULL)
      ORDER BY priority LIMIT 2`, c.user_id, c.id);
  const contact = waiting[0];
  const statements = [
    q(env, `UPDATE checkins SET next_action_at = ? WHERE id = ? AND status = 'missed' AND next_action_at = ?`,
      waiting.length > 1 ? now + c.contact_interval_min * MIN : null, c.id, c.next_action_at),
  ];
  if (contact) {
    const token = randomToken(18);
    const alertId = uid();
    const guard = isOpen(c.id, 'missed');
    statements.push(
      q(env, `INSERT OR IGNORE INTO alerts (id, user_id, contact_id, contact_name, kind, ref_id, token, created_at)
              SELECT ?,?,?,?,'missed_checkin',?,?,? WHERE ${guard.sql}`,
        alertId, c.user_id, contact.id, contact.name, c.id, token, now, ...guard.params),
      ...(await contactMessages(env, contact, {
        userId: c.user_id, alertId, kind: 'missed_checkin', critical: true, refId: c.id, dedupeKey: `alert:${c.id}:${contact.id}`,
        title: `${c.user_name} missed a safety check-in`,
        body: `${c.user_name} did not answer a scheduled safety check-in. This does not mean there is an emergency. ${REASON_TEXT[c.miss_reason as MissReason]} Please try to reach ${firstName(c.user_name)}: ${link(env, token)}`,
      }, link(env, token))).map((m) => queue(env, now, m, { sql: 'EXISTS (SELECT 1 FROM alerts WHERE id = ?)', params: [alertId] })),
    );
  }
  await env.DB.batch(statements);
}

/** Tell everyone who was alerted how it ended. */
async function closingMessages(env: Env, refId: string, m: { userId: string; kind: string; title: string; body: string }, guard: Guard, now: number) {
  const people = await all(env,
    `SELECT a.id AS alert_id, a.token, c.phone, c.email, c.linked_user_id FROM alerts a JOIN contacts c ON c.id = a.contact_id WHERE a.ref_id = ?`, refId);
  const messages = await Promise.all(people.map((p) =>
    contactMessages(env, p, { ...m, critical: true, refId, alertId: p.alert_id, dedupeKey: `${m.kind}:${p.alert_id}` }, link(env, p.token))));
  return messages.flat().map((x) => queue(env, now, x, guard));
}

export interface CheckinResponse {
  eventId: string; action: 'okay' | 'snooze' | 'help'; checkinId?: string; scheduleId?: string; occurredAt: number;
  location?: LocationInput;
}

/** First valid answer wins; every later answer gets the stored result back. */
export async function respondToCheckin(env: Env, user: any, deviceId: string, r: CheckinResponse, now: number) {
  let row: any;
  if (r.checkinId) {
    row = await first(env, `${CHECKIN_SELECT} WHERE c.id = ? AND c.user_id = ?`, r.checkinId, user.id);
  } else {
    // A phone alarm knows its schedule but not the server's check-in, and may ring first.
    const s = await first(env, 'SELECT * FROM checkin_schedules WHERE id = ? AND user_id = ?', r.scheduleId!, user.id);
    if (!s) fail(404, 'not_found', 'That check-in no longer exists.');
    if (s.next_run_at !== null && s.next_run_at <= r.occurredAt + EARLY) await materializeCheckin(env, s, now);
    row = await first(env, `${CHECKIN_SELECT} WHERE c.schedule_id = ? AND c.scheduled_for <= ? ORDER BY c.scheduled_for DESC LIMIT 1`, s.id, r.occurredAt + EARLY);
  }
  if (!row) fail(404, 'not_found', 'There is no check-in to answer right now.');

  const source = `phone:${deviceId}`;
  let changed: D1Result;
  if (r.action === 'snooze') {
    const until = now + row.snooze_min * MIN;
    [changed] = await env.DB.batch([
      q(env, `UPDATE checkins SET snooze_count = snooze_count + 1, reminders_sent = MIN(reminders_sent, ? - 1), next_action_at = ?
               WHERE id = ? AND status = 'pending' AND snooze_count < ? AND NOT EXISTS (SELECT 1 FROM events WHERE user_id = ? AND id = ?)`,
        (await first(env, 'SELECT reminder_count FROM checkin_schedules WHERE id = ?', row.schedule_id)).reminder_count,
        until, row.id, row.max_snoozes, user.id, r.eventId),
      logEvent(env, { userId: user.id, id: r.eventId, type: 'CHECK_IN_SNOOZED', source, refId: row.id, occurredAt: r.occurredAt, now, detail: row.label },
        { sql: 'EXISTS (SELECT 1 FROM checkins WHERE id = ? AND next_action_at = ?)', params: [row.id, until] }),
    ]) as [D1Result, D1Result];
  } else {
    const late = row.status === 'missed';
    const status = r.action === 'help' ? 'help_requested' : late ? 'confirmed_late' : 'confirmed';
    const mine: Guard = { sql: 'EXISTS (SELECT 1 FROM checkins WHERE id = ? AND status = ? AND resolved_device_id = ? AND resolved_at = ?)', params: [row.id, status, deviceId, r.occurredAt] };
    const closing = late && r.action === 'okay'
      ? await closingMessages(env, row.id, {
          userId: user.id, kind: 'checkin_clear', title: `${user.name} is okay`,
          body: `${user.name} has now answered the missed check-in and says they are okay. No action is needed.`,
        }, mine, now)
      : [];
    [changed] = await env.DB.batch([
      // The status read above is part of the condition, so a miss recorded in between is retried below.
      q(env, `UPDATE checkins SET status = ?, resolved_at = ?, resolved_device_id = ?, next_action_at = NULL WHERE id = ? AND status = ?`,
        status, r.occurredAt, deviceId, row.id, late ? 'missed' : 'pending'),
      ...(r.action === 'okay'
        ? [logEvent(env, { userId: user.id, id: `confirmed:${row.id}`, type: 'CHECK_IN_CONFIRMED', source, refId: row.id, occurredAt: r.occurredAt, now, detail: row.label }, mine)]
        : []),
      ...closing,
    ]) as [D1Result, ...D1Result[]];
    if (!changed.meta.changes && row.status === 'pending') {
      const current = await first(env, 'SELECT status FROM checkins WHERE id = ?', row.id);
      if (current?.status === 'missed') return respondToCheckin(env, user, deviceId, { ...r, checkinId: row.id }, now);
    }
  }
  // Asking for help always works, even if the check-in was already answered.
  const sosId = r.action === 'help'
    ? await startSos(env, user, { eventId: r.eventId, trigger: 'checkin_help', source, occurredAt: r.occurredAt, location: r.location }, now)
    : null;
  const fresh = await first(env, `${CHECKIN_SELECT} WHERE c.id = ?`, row.id);
  return { accepted: changed.meta.changes > 0, checkin: checkinDto(fresh), sosId };
}

// ---------------------------------------------------------------------- SOS

export interface LocationInput { lat: number; lng: number; accuracy: number | null; at: number }

export async function startSos(env: Env, user: any, s: {
  eventId: string; trigger: SosEvent['trigger']; source: string; deviceId?: string; occurredAt: number; location?: LocationInput;
}, now: number): Promise<string> {
  const id = uid();
  const loc = user.share_location_in_sos ? s.location : undefined;
  const contacts = await all(env, 'SELECT * FROM contacts WHERE user_id = ? AND notify_sos = 1 ORDER BY priority', user.id);
  const created: Guard = { sql: 'EXISTS (SELECT 1 FROM sos_events WHERE id = ?)', params: [id] };
  const statements = [
    q(env, `INSERT OR IGNORE INTO sos_events (id, user_id, trigger_type, source_device_id, activated_at, lat, lng, accuracy, location_at, next_action_at)
            SELECT ?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM events WHERE user_id = ? AND id = ? AND type = 'SOS_ACTIVATED')`,
      id, user.id, s.trigger, s.deviceId ?? null, s.occurredAt, loc?.lat ?? null, loc?.lng ?? null, loc?.accuracy ?? null, loc?.at ?? null,
      now + SOS_REPEAT, user.id, s.eventId),
    logEvent(env, { userId: user.id, id: s.eventId, type: 'SOS_ACTIVATED', source: s.source, refId: id, occurredAt: s.occurredAt, now }, created),
  ];
  for (const c of contacts) {
    const alertId = uid();
    const token = randomToken(18);
    statements.push(
      q(env, `INSERT OR IGNORE INTO alerts (id, user_id, contact_id, contact_name, kind, ref_id, token, created_at) SELECT ?,?,?,?,'sos',?,?,? WHERE ${created.sql}`,
        alertId, user.id, c.id, c.name, id, token, now, id),
      ...(await contactMessages(env, c, {
        userId: user.id, alertId, kind: 'sos', critical: true, refId: id, dedupeKey: `sos:${id}:${c.id}:0`,
        title: `SOS: ${user.name} needs help`,
        body: `SOS: ${user.name} asked for help. Call them now, and call 911 if you cannot reach them or they are in danger. Details and reply: ${link(env, token)}`,
      }, link(env, token))).map((m) => queue(env, now, m, created)),
    );
  }
  const [inserted] = await env.DB.batch(statements);
  if (inserted!.meta.changes) return id;
  // Repeat of the same request, or an SOS is already open. Either way return the existing one.
  const existing = await first(env, `SELECT ref_id AS id FROM events WHERE user_id = ? AND id = ? AND type = 'SOS_ACTIVATED'`, user.id, s.eventId)
    ?? await first(env, 'SELECT id FROM sos_events WHERE user_id = ? AND ended_at IS NULL', user.id);
  if (!existing) return startSos(env, user, s, now); // the open one ended between the two statements
  if (loc) await updateSosLocation(env, user.id, existing.id, loc);
  return existing.id;
}

export const updateSosLocation = (env: Env, userId: string, id: string, l: LocationInput) =>
  q(env, `UPDATE sos_events SET lat = ?, lng = ?, accuracy = ?, location_at = ?
           WHERE id = ? AND user_id = ? AND ended_at IS NULL AND (location_at IS NULL OR location_at < ?)`,
    l.lat, l.lng, l.accuracy, l.at, id, userId, l.at).run();

export async function endSos(env: Env, sosId: string, outcome: 'resolved' | 'cancelled', by: string, now: number) {
  const s = await first(env, 'SELECT s.*, u.name FROM sos_events s JOIN users u ON u.id = s.user_id WHERE s.id = ?', sosId);
  if (!s) fail(404, 'not_found', 'That alert was not found.');
  const guard: Guard = { sql: 'EXISTS (SELECT 1 FROM sos_events WHERE id = ? AND ended_at = ? AND outcome = ?)', params: [sosId, now, outcome] };
  const closing = await closingMessages(env, sosId, {
    userId: s.user_id, kind: 'sos_closed',
    title: outcome === 'cancelled' ? `${s.name} cancelled the SOS` : `The SOS for ${s.name} is resolved`,
    body: outcome === 'cancelled'
      ? `${s.name} cancelled the SOS and says it was sent by accident. You may still want to call to be sure.`
      : `The SOS for ${s.name} was marked resolved by ${by}.`,
  }, guard, now);
  await env.DB.batch([
    q(env, 'UPDATE sos_events SET ended_at = ?, outcome = ?, ended_by = ?, next_action_at = NULL WHERE id = ? AND ended_at IS NULL', now, outcome, by, sosId),
    // Alerts still waiting to go out are pointless once it is over.
    q(env, `UPDATE notifications SET status = 'failed', error = 'SOS ended before sending', next_attempt_at = NULL
             WHERE ref_id = ? AND kind = 'sos' AND status = 'queued' AND attempts = 0 AND ${guard.sql}`, sosId, ...guard.params),
    logEvent(env, { userId: s.user_id, id: `ended:${sosId}`, type: outcome === 'cancelled' ? 'SOS_CANCELLED' : 'SOS_RESOLVED', source: by, refId: sosId, occurredAt: now, now }, guard),
    ...closing,
  ]);
}

async function repeatSos(env: Env, s: any, now: number) {
  const responding = await first(env, 'SELECT 1 FROM alerts WHERE ref_id = ? AND responding_at IS NOT NULL', s.id);
  const people = responding ? [] : await all(env,
    `SELECT a.id AS alert_id, a.token, c.* FROM alerts a JOIN contacts c ON c.id = a.contact_id WHERE a.ref_id = ? AND a.acknowledged_at IS NULL`, s.id);
  const n = s.repeats + 1;
  const guard: Guard = { sql: 'EXISTS (SELECT 1 FROM sos_events WHERE id = ? AND ended_at IS NULL AND repeats = ?)', params: [s.id, n] };
  const messages = await Promise.all(people.map((p) => contactMessages(env, p, {
    userId: s.user_id, alertId: p.alert_id, kind: 'sos', critical: true, refId: s.id, dedupeKey: `sos:${s.id}:${p.id}:${n}`,
    title: `Still waiting: ${s.user_name} needs help`,
    body: `Nobody is on the way yet. ${s.user_name} asked for help and the SOS is still open. Details and reply: ${link(env, p.token)}`,
  }, link(env, p.token))));
  await env.DB.batch([
    q(env, 'UPDATE sos_events SET repeats = ?, next_action_at = ? WHERE id = ? AND ended_at IS NULL AND next_action_at = ?',
      n, !responding && n < SOS_REPEATS ? now + SOS_REPEAT : null, s.id, s.next_action_at),
    ...messages.flat().map((m) => queue(env, now, m, guard)),
  ]);
}

const RANK = ['failed', 'created', 'sent', 'delivered', 'viewed', 'acknowledged', 'responding'] as const;

export async function sosDto(env: Env, s: any, now: number): Promise<SosEvent> {
  const alerts = await all(env, 'SELECT a.*, c.linked_user_id FROM alerts a LEFT JOIN contacts c ON c.id = a.contact_id WHERE a.ref_id = ? ORDER BY a.created_at, a.rowid', s.id);
  const sent = await all(env, `SELECT alert_id, status, error, sent_at FROM notifications WHERE ref_id = ? AND kind = 'sos'`, s.id);
  const recipients = alerts.map((a) => {
    const mine = sent.filter((n) => n.alert_id === a.id);
    const has = (...st: string[]) => mine.some((n) => st.includes(n.status));
    const status = a.responding_at ? 'responding' : a.acknowledged_at ? 'acknowledged' : a.viewed_at ? 'viewed'
      : has('delivered') ? 'delivered' : has('sent', 'simulated') ? 'sent' : has('queued') || a.linked_user_id ? 'created' : 'failed';
    return {
      contactName: a.contact_name, status, sentAt: mine.reduce<number | null>((t, n) => t ?? n.sent_at, null),
      viewedAt: a.viewed_at, acknowledgedAt: a.acknowledged_at, respondingAt: a.responding_at,
      problem: has('simulated') ? 'Test mode: no real message was sent'
        : status === 'created' && a.linked_user_id && !has('queued') ? 'They will see it when they open the app'
        : status === 'failed' ? (has('not_configured') ? 'Messaging is not set up' : 'Message could not be sent') : null,
    } satisfies SosEvent['recipients'][number];
  });
  const best = recipients.reduce((m, r) => Math.max(m, RANK.indexOf(r.status)), 1);
  return {
    id: s.id, trigger: s.trigger_type, status: s.outcome ?? (RANK[best] as SosEvent['status']),
    activatedAt: s.activated_at, endedAt: s.ended_at, endedBy: s.ended_by,
    location: s.lat === null ? null : {
      lat: s.lat, lng: s.lng, accuracy: s.accuracy, at: s.location_at, current: !s.ended_at && now - s.location_at <= LOCATION_CURRENT,
    },
    recipients,
    photos: (await all(env, `SELECT id FROM photos WHERE user_id = ? AND kind = 'sos' AND ref_id = ? ORDER BY created_at`, s.user_id, s.id)).map((p) => p.id),
  };
}

// -------------------------------------------------------------- medications

/** Next dose time that falls inside the medication's start and end dates. */
export function nextDoseAt(m: { days: number; time_zone: string; start_date: string; end_date: string | null }, time: string, after: number): number | null {
  const [y, mo, d] = m.start_date.split('-').map(Number) as [number, number, number];
  const next = nextOccurrence(time, m.days, m.time_zone, Math.max(after, zonedToUtc(y, mo, d, 0, 0, m.time_zone) - 1));
  if (next === null || !m.end_date) return next;
  const [ey, em, ed] = m.end_date.split('-').map(Number) as [number, number, number];
  return next < zonedToUtc(ey, em, ed + 1, 0, 0, m.time_zone) ? next : null;
}

async function materializeDose(env: Env, t: any, now: number) {
  await env.DB.batch([
    q(env, 'UPDATE medication_times SET next_run_at = ? WHERE medication_id = ? AND time = ? AND next_run_at = ?',
      nextDoseAt(t, t.time, Math.max(now, t.next_run_at)), t.medication_id, t.time, t.next_run_at),
    q(env, `INSERT OR IGNORE INTO doses (id, user_id, medication_id, scheduled_for, details_enc, allow_skip, next_action_at) VALUES (?,?,?,?,?,?,?)`,
      uid(), t.user_id, t.medication_id, t.next_run_at, t.details_enc, t.allow_skip, Math.max(now, t.next_run_at)),
  ]);
}
const TIMES_SELECT = 'SELECT t.time, t.next_run_at, m.*, m.id AS medication_id FROM medication_times t JOIN medications m ON m.id = t.medication_id';

async function advanceDose(env: Env, d: any, now: number) {
  if (d.reminders_sent >= DOSE_REMINDERS) {
    await env.DB.batch([
      q(env, `UPDATE doses SET status = 'missed', next_action_at = NULL WHERE id = ? AND status = 'pending' AND next_action_at = ?`, d.id, d.next_action_at),
      logEvent(env, { userId: d.user_id, id: `missed:${d.id}`, type: 'MEDICATION_MISSED', source: 'server', refId: d.id, occurredAt: now, now },
        { sql: `EXISTS (SELECT 1 FROM doses WHERE id = ? AND status = 'missed')`, params: [d.id] }),
    ]);
    return;
  }
  const n = d.reminders_sent + 1;
  // No medicine name: this can appear on a locked screen.
  const messages = await pushToUser(env, d.user_id, {
    kind: 'medication_reminder', refId: d.id, dedupeKey: `dose:${d.id}:${d.next_action_at}`,
    title: n === 1 ? 'Time for your medication' : 'Reminder: medication not confirmed yet', body: 'Open MED ALERT to see what to take.',
    data: { category: d.allow_skip ? 'medication' : 'medication_noskip', medicationId: d.medication_id, doseId: d.id },
  }, { skipIfLocal: n === 1, now });
  await env.DB.batch([
    q(env, `UPDATE doses SET reminders_sent = ?, next_action_at = ? WHERE id = ? AND status = 'pending' AND next_action_at = ?`,
      n, now + (n === DOSE_REMINDERS ? DOSE_GRACE : DOSE_INTERVAL), d.id, d.next_action_at),
    ...messages.map((m) => queue(env, now, m, { sql: `EXISTS (SELECT 1 FROM doses WHERE id = ? AND status = 'pending' AND reminders_sent = ?)`, params: [d.id, n] })),
  ]);
}

export async function respondToDose(env: Env, userId: string, deviceId: string, r: {
  eventId: string; action: 'taken' | 'later' | 'skip'; doseId?: string; medicationId?: string; time?: string; occurredAt: number;
}, now: number) {
  let dose: any;
  if (r.doseId) {
    dose = await first(env, 'SELECT * FROM doses WHERE id = ? AND user_id = ?', r.doseId, userId);
  } else {
    const t = await first(env, `${TIMES_SELECT} WHERE t.medication_id = ? AND t.time = ? AND t.user_id = ?`, r.medicationId!, r.time!, userId);
    // Only the cron's own lag is allowed for here. A dose cannot be confirmed hours early by accident.
    if (t?.next_run_at && t.next_run_at <= r.occurredAt + 5 * MIN) await materializeDose(env, t, now);
    dose = await first(env, `SELECT * FROM doses WHERE medication_id = ? AND user_id = ? AND scheduled_for <= ? AND scheduled_for > ? ORDER BY scheduled_for DESC LIMIT 1`,
      r.medicationId!, userId, r.occurredAt + 5 * MIN, r.occurredAt - DAY);
  }
  if (!dose) fail(404, 'not_found', 'There is no dose to answer right now.');
  if (r.action === 'skip' && !dose.allow_skip) fail(400, 'skip_not_allowed', 'This medication is set so doses cannot be skipped.');
  const source = `phone:${deviceId}`;
  const type = { taken: 'MEDICATION_CONFIRMED', later: 'MEDICATION_SNOOZED', skip: 'MEDICATION_SKIPPED' }[r.action];
  // A final answer has one id per dose, so two devices can never log it twice.
  const event = (guard: Guard) => logEvent(env, { userId, id: r.action === 'later' ? r.eventId : `answered:${dose.id}`, type, source, refId: dose.id, occurredAt: r.occurredAt, now }, guard);
  const [changed] = r.action === 'later'
    ? await env.DB.batch([
        q(env, `UPDATE doses SET next_action_at = ?, reminders_sent = MIN(reminders_sent, ?) WHERE id = ? AND status = 'pending'
                 AND NOT EXISTS (SELECT 1 FROM events WHERE user_id = ? AND id = ?)`,
          now + DOSE_INTERVAL, DOSE_REMINDERS - 1, dose.id, userId, r.eventId),
        event({ sql: `EXISTS (SELECT 1 FROM doses WHERE id = ? AND status = 'pending')`, params: [dose.id] }),
      ])
    : await env.DB.batch([
        q(env, `UPDATE doses SET status = ?, resolved_at = ?, resolved_device_id = ?, next_action_at = NULL WHERE id = ? AND status IN ('pending','missed')`,
          r.action === 'taken' ? 'taken' : 'skipped', r.occurredAt, deviceId, dose.id),
        event({ sql: 'EXISTS (SELECT 1 FROM doses WHERE id = ? AND resolved_at = ? AND resolved_device_id = ?)', params: [dose.id, r.occurredAt, deviceId] }),
      ]);
  return { accepted: changed!.meta.changes > 0, doseId: dose.id as string };
}

// --------------------------------------------------------------------- cron

/** Run one task per row; one bad row must never stop the others. */
async function each<T>(rows: T[], work: (row: T) => Promise<unknown>) {
  for (const r of await Promise.allSettled(rows.map(work))) if (r.status === 'rejected') console.error('tick', r.reason);
}

export async function tick(env: Env, now: number) {
  const batch = Number(env.TICK_BATCH ?? 20);
  await each(await all(env,
    `SELECT s.* FROM checkin_schedules s JOIN users u ON u.id = s.user_id WHERE s.next_run_at <= ? AND u.status = 'active' ORDER BY s.next_run_at LIMIT ?`, now, batch),
    (s) => materializeCheckin(env, s, now));
  await each(await all(env, `${TIMES_SELECT} JOIN users u ON u.id = m.user_id WHERE t.next_run_at <= ? AND u.status = 'active' ORDER BY t.next_run_at LIMIT ?`, now, batch),
    (t) => materializeDose(env, t, now));

  await each(await all(env,
    `SELECT s.*, u.name AS user_name FROM sos_events s JOIN users u ON u.id = s.user_id WHERE s.next_action_at <= ? LIMIT ?`, now, batch),
    (s) => repeatSos(env, s, now));
  // Two passes: a check-in that has just been missed alerts its first contact in the same minute.
  for (let pass = 0; pass < 2; pass++) {
    await each(await all(env,
      `SELECT c.*, s.label, s.reminder_count, s.reminder_interval_min, s.contact_interval_min, u.name AS user_name, u.email AS user_email, u.email_enabled
         FROM checkins c JOIN checkin_schedules s ON s.id = c.schedule_id JOIN users u ON u.id = c.user_id
        WHERE c.next_action_at <= ? ORDER BY c.next_action_at LIMIT ?`, now, batch),
      (c) => advanceCheckin(env, c, now));
  }
  await each(await all(env, 'SELECT * FROM doses WHERE next_action_at <= ? ORDER BY next_action_at LIMIT ?', now, batch), (d) => advanceDose(env, d, now));

  // A position is forgotten as soon as the last person's time to see it is over.
  await q(env, 'DELETE FROM positions WHERE user_id NOT IN (SELECT user_id FROM contacts WHERE linked_user_id IS NOT NULL AND live_until > ?)', now).run();
  await deliver(env, now);
  await checkPushReceipts(env, now).catch((e) => console.error('receipts', e));

  if (Math.floor(now / MIN) % 1440 === 9 * 60) {
    await env.DB.batch([
      q(env, 'DELETE FROM otp_codes WHERE created_at < ?', now - DAY),
      q(env, 'DELETE FROM password_attempts WHERE at < ?', now - DAY),
      q(env, 'DELETE FROM contact_invites WHERE expires_at < ?', now),
      q(env, 'DELETE FROM sessions WHERE expires_at < ?', now),
      q(env, 'DELETE FROM notifications WHERE created_at < ? AND next_attempt_at IS NULL', now - 90 * DAY),
      // Exact SOS positions are not kept longer than needed.
      q(env, 'UPDATE sos_events SET lat = NULL, lng = NULL, accuracy = NULL, location_at = NULL WHERE ended_at < ?', now - 30 * DAY),
      q(env, `DELETE FROM photos WHERE kind = 'sos' AND ref_id IN (SELECT id FROM sos_events WHERE ended_at < ?)`, now - 30 * DAY),
    ]);
  }
}
