import { MAX_CHECKINS, nextOccurrence, partOfDay, type CheckinSchedule } from '@medalert/shared';
import { body, requireUser, router } from '../app';
import { all, bit, DAY, fail, first, q, uid } from '../env';
import { CHECKIN_SELECT, checkinDto, endSos, respondToCheckin, sosDto, startSos, updateSosLocation } from '../engine';
import { deliver } from '../notify';
import * as S from '../schemas';

const scheduleDto = (s: any): CheckinSchedule => ({
  id: s.id, label: s.label, time: s.time, days: s.days, timeZone: s.time_zone, active: !!s.active, reminderCount: s.reminder_count,
  reminderIntervalMin: s.reminder_interval_min, snoozeMin: s.snooze_min, maxSnoozes: s.max_snoozes, contactIntervalMin: s.contact_interval_min, nextRunAt: s.next_run_at,
});

export const checkins = router()
  .use(requireUser)
  .get('/schedules', async (c) => c.json((await all(c.env, 'SELECT * FROM checkin_schedules WHERE user_id = ? AND archived_at IS NULL ORDER BY time', c.get('user').id)).map(scheduleDto)))
  .post('/schedules', async (c) => {
    const s = await body(c, S.schedule);
    const now = Date.now();
    const user = c.get('user').id;
    if ((await first(c.env, 'SELECT COUNT(*) AS n FROM checkin_schedules WHERE user_id = ? AND archived_at IS NULL', user)).n >= MAX_CHECKINS) fail(400, 'too_many', `You can have up to ${MAX_CHECKINS} check-ins a day.`);
    const row = await first(c.env, `INSERT INTO checkin_schedules
        (id, user_id, label, time, days, time_zone, active, reminder_count, reminder_interval_min, snooze_min, max_snoozes, contact_interval_min, next_run_at, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`,
      uid(), user, s.label, s.time, s.days, s.timeZone, bit(s.active), s.reminderCount, s.reminderIntervalMin, s.snoozeMin, s.maxSnoozes, s.contactIntervalMin,
      s.active ? nextOccurrence(s.time, s.days, s.timeZone, now) : null, now);
    return c.json(scheduleDto(row), 201);
  })
  .put('/schedules/:id', async (c) => {
    const s = await body(c, S.schedule);
    const id = c.req.param('id');
    const row = await first(c.env, `UPDATE checkin_schedules SET label=?, time=?, days=?, time_zone=?, active=?, reminder_count=?, reminder_interval_min=?,
        snooze_min=?, max_snoozes=?, contact_interval_min=?, next_run_at=? WHERE id=? AND user_id=? AND archived_at IS NULL RETURNING *`,
      s.label, s.time, s.days, s.timeZone, bit(s.active), s.reminderCount, s.reminderIntervalMin, s.snoozeMin, s.maxSnoozes, s.contactIntervalMin,
      s.active ? nextOccurrence(s.time, s.days, s.timeZone, Date.now()) : null, id, c.get('user').id);
    if (!row) fail(404, 'not_found', 'That check-in was not found.');
    // Turning a check-in off also stops the one in progress; otherwise contacts would still be alerted.
    if (!s.active) await q(c.env, `UPDATE checkins SET status = 'cancelled', next_action_at = NULL WHERE schedule_id = ? AND status = 'pending'`, id).run();
    return c.json(scheduleDto(row));
  })
  /** Set all check-in times at once. Times that stay keep their own settings; times that go keep their history. */
  .put('/plan', async (c) => {
    const p = await body(c, S.plan);
    const now = Date.now();
    const user = c.get('user').id;
    const current = await all(c.env, 'SELECT * FROM checkin_schedules WHERE user_id = ? AND archived_at IS NULL ORDER BY created_at', user);
    const keep = new Map<string, any>();
    for (const s of current) if (p.times.includes(s.time) && !keep.has(s.time)) keep.set(s.time, s);
    const gone = current.filter((s) => keep.get(s.time) !== s);
    await c.env.DB.batch([
      ...p.times.map((time) => {
        const next = nextOccurrence(time, p.days, p.timeZone, now);
        const s = keep.get(time);
        return s
          ? q(c.env, 'UPDATE checkin_schedules SET days = ?, time_zone = ?, active = 1, reminder_interval_min = ?, next_run_at = ? WHERE id = ?',
              p.days, p.timeZone, p.reminderIntervalMin ?? s.reminder_interval_min, next, s.id)
          : q(c.env, `INSERT INTO checkin_schedules (id, user_id, label, time, days, time_zone, reminder_interval_min, next_run_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
              uid(), user, partOfDay(time), time, p.days, p.timeZone, p.reminderIntervalMin ?? 15, next, now);
      }),
      ...gone.flatMap((s) => [
        q(c.env, 'UPDATE checkin_schedules SET archived_at = ?, active = 0, next_run_at = NULL WHERE id = ?', now, s.id),
        q(c.env, `UPDATE checkins SET status = 'cancelled', next_action_at = NULL WHERE schedule_id = ? AND status = 'pending'`, s.id),
      ]),
    ]);
    return c.json((await all(c.env, 'SELECT * FROM checkin_schedules WHERE user_id = ? AND archived_at IS NULL ORDER BY time', user)).map(scheduleDto));
  })
  .delete('/schedules/:id', async (c) => {
    await q(c.env, 'DELETE FROM checkin_schedules WHERE id = ? AND user_id = ?', c.req.param('id'), c.get('user').id).run();
    return c.json({ ok: true });
  })
  .get('/history', async (c) =>
    c.json((await all(c.env, `${CHECKIN_SELECT} WHERE c.user_id = ? ORDER BY c.scheduled_for DESC LIMIT 60`, c.get('user').id)).map(checkinDto)))
  .post('/respond', async (c) => {
    const r = await body(c, S.checkinAnswer);
    const now = Date.now();
    const result = await respondToCheckin(c.env, c.get('user'), c.get('deviceId'), { ...r, occurredAt: S.clampTime(r.occurredAt, now) }, now);
    // One "I'm okay" also answers older questions that are still open, which happens with hourly check-ins.
    if (r.action === 'okay') {
      const older = await all(c.env, `SELECT id FROM checkins WHERE user_id = ? AND status IN ('pending','missed') AND id <> ? AND scheduled_for <= ? AND scheduled_for > ?`,
        c.get('user').id, result.checkin.id, S.clampTime(r.occurredAt, now), now - DAY);
      for (const o of older) {
        await respondToCheckin(c.env, c.get('user'), c.get('deviceId'), { action: 'okay', eventId: `${r.eventId}:${o.id}`, checkinId: o.id, occurredAt: S.clampTime(r.occurredAt, now) }, now);
        c.executionCtx.waitUntil(deliver(c.env, now, o.id));
      }
    }
    if (result.sosId) await deliver(c.env, now, result.sosId);
    else c.executionCtx.waitUntil(deliver(c.env, now, result.checkin.id));
    return c.json(result);
  });

export const sos = router()
  .use(requireUser)
  .post('/', async (c) => {
    const s = await body(c, S.sos);
    const now = Date.now();
    const id = await startSos(c.env, c.get('user'), {
      eventId: s.eventId, trigger: 'manual', source: `phone:${c.get('deviceId')}`, occurredAt: S.clampTime(s.occurredAt, now), location: s.location,
    }, now);
    // Sent before answering, so the screen shows what really happened to each message.
    await deliver(c.env, now, id);
    return c.json(await sosDto(c.env, await first(c.env, 'SELECT * FROM sos_events WHERE id = ?', id), now), 201);
  })
  .get('/', async (c) => {
    const rows = await all(c.env, 'SELECT * FROM sos_events WHERE user_id = ? ORDER BY activated_at DESC LIMIT 30', c.get('user').id);
    return c.json(await Promise.all(rows.map((r) => sosDto(c.env, r, Date.now()))));
  })
  .get('/:id', async (c) => {
    const row = await first(c.env, 'SELECT * FROM sos_events WHERE id = ? AND user_id = ?', c.req.param('id'), c.get('user').id);
    if (!row) fail(404, 'not_found', 'That alert was not found.');
    return c.json(await sosDto(c.env, row, Date.now()));
  })
  .post('/:id/location', async (c) => {
    const l = await body(c, S.location);
    if (!c.get('user').share_location_in_sos) fail(403, 'location_off', 'Location sharing is turned off in Settings.');
    await updateSosLocation(c.env, c.get('user').id, c.req.param('id'), { ...l, at: Math.min(l.at, Date.now()) });
    return c.json({ ok: true });
  })
  .post('/:id/:outcome{cancel|resolve}', async (c) => {
    const now = Date.now();
    const id = c.req.param('id');
    if (!await first(c.env, 'SELECT 1 FROM sos_events WHERE id = ? AND user_id = ?', id, c.get('user').id)) fail(404, 'not_found', 'That alert was not found.');
    await endSos(c.env, id, c.req.param('outcome') === 'cancel' ? 'cancelled' : 'resolved', c.get('user').name, now);
    await deliver(c.env, now, id);
    return c.json(await sosDto(c.env, await first(c.env, 'SELECT * FROM sos_events WHERE id = ?', id), now));
  });
