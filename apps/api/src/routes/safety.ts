import { nextOccurrence, type CheckinSchedule } from '@medalert/shared';
import { body, requireUser, router } from '../app';
import { all, bit, fail, first, q, uid } from '../env';
import { CHECKIN_SELECT, checkinDto, endSos, respondToCheckin, sosDto, startSos, updateSosLocation } from '../engine';
import { deliver } from '../notify';
import * as S from '../schemas';

const scheduleDto = (s: any): CheckinSchedule => ({
  id: s.id, label: s.label, time: s.time, days: s.days, timeZone: s.time_zone, active: !!s.active, reminderCount: s.reminder_count,
  reminderIntervalMin: s.reminder_interval_min, snoozeMin: s.snooze_min, maxSnoozes: s.max_snoozes, contactIntervalMin: s.contact_interval_min, nextRunAt: s.next_run_at,
});

export const checkins = router()
  .use(requireUser)
  .get('/schedules', async (c) => c.json((await all(c.env, 'SELECT * FROM checkin_schedules WHERE user_id = ? ORDER BY time', c.get('user').id)).map(scheduleDto)))
  .post('/schedules', async (c) => {
    const s = await body(c, S.schedule);
    const now = Date.now();
    const user = c.get('user').id;
    if ((await first(c.env, 'SELECT COUNT(*) AS n FROM checkin_schedules WHERE user_id = ?', user)).n >= 8) fail(400, 'too_many', 'You can have up to 8 check-ins.');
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
        snooze_min=?, max_snoozes=?, contact_interval_min=?, next_run_at=? WHERE id=? AND user_id=? RETURNING *`,
      s.label, s.time, s.days, s.timeZone, bit(s.active), s.reminderCount, s.reminderIntervalMin, s.snoozeMin, s.maxSnoozes, s.contactIntervalMin,
      s.active ? nextOccurrence(s.time, s.days, s.timeZone, Date.now()) : null, id, c.get('user').id);
    if (!row) fail(404, 'not_found', 'That check-in was not found.');
    // Turning a check-in off also stops the one in progress; otherwise contacts would still be alerted.
    if (!s.active) await q(c.env, `UPDATE checkins SET status = 'cancelled', next_action_at = NULL WHERE schedule_id = ? AND status = 'pending'`, id).run();
    return c.json(scheduleDto(row));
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
