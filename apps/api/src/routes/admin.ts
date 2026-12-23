import { z } from 'zod';
import { body, requireUser, router, type Ctx } from '../app';
import { all, DAY, fail, first, q, setClause, uid } from '../env';
import { channelsAvailable } from '../notify';
import { modelDto } from './devices';

/**
 * Staff API. There is deliberately no route that returns medical profiles,
 * medicine names, readings, SOS positions or message text, for any role.
 */
const audit = (c: Ctx, action: string, target = '', detail = '') =>
  q(c.env, 'INSERT INTO audit_log (id, actor_id, action, target, detail, at) VALUES (?,?,?,?,?,?)', uid(), c.get('user').id, action, target, detail, Date.now());
const adminOnly = (c: Ctx) => { if (c.get('user').role !== 'admin') fail(403, 'forbidden', 'Only administrators can do this.'); };
const USER_COLS = 'u.id, u.name, u.email, u.phone, u.username, u.role, u.status, u.time_zone, u.created_at';

export const admin = router()
  .use(requireUser)
  .use(async (c, next) => {
    if (!['support', 'admin'].includes(c.get('user').role)) fail(403, 'forbidden', 'This area is for staff.');
    await next();
  })
  .get('/overview', async (c) => {
    const now = Date.now();
    const since = now - 14 * DAY;
    const one = async (sql: string, ...p: number[]) => (await first(c.env, sql, ...p)).n as number;
    const [users, active, openSos, openMissed, failed24, support, checkins, doses, sosDays, channels, integrations] = await Promise.all([
      one('SELECT COUNT(*) AS n FROM users'),
      one('SELECT COUNT(DISTINCT user_id) AS n FROM login_devices WHERE last_seen_at > ?', now - 7 * DAY),
      one('SELECT COUNT(*) AS n FROM sos_events WHERE ended_at IS NULL'),
      one(`SELECT COUNT(*) AS n FROM checkins WHERE status = 'missed' AND scheduled_for > ?`, now - DAY),
      one(`SELECT COUNT(*) AS n FROM notifications WHERE status IN ('failed','not_configured') AND created_at > ?`, now - DAY),
      one(`SELECT COUNT(*) AS n FROM support_requests WHERE status <> 'resolved'`),
      all(c.env, `SELECT date(scheduled_for/1000,'unixepoch') AS day, status, COUNT(*) AS n FROM checkins WHERE scheduled_for > ? GROUP BY day, status`, since),
      all(c.env, `SELECT status, COUNT(*) AS n FROM doses WHERE scheduled_for > ? GROUP BY status`, since),
      all(c.env, `SELECT trigger_type, COALESCE(outcome,'open') AS outcome, COUNT(*) AS n FROM sos_events WHERE activated_at > ? GROUP BY trigger_type, outcome`, since),
      all(c.env, 'SELECT channel, status, COUNT(*) AS n FROM notifications WHERE created_at > ? GROUP BY channel, status', since),
      all(c.env, `SELECT m.id, m.manufacturer, m.model, COUNT(DISTINCT d.id) AS devices, SUM(d.last_error IS NOT NULL) AS with_errors FROM health_devices d JOIN device_models m ON m.id = d.model_id GROUP BY m.id`),
    ]);
    return c.json({ users, activeWeek: active, openSos, openMissed, failed24, support, checkins, doses, sos: sosDays, channels, integrations, messaging: channelsAvailable(c.env), environment: c.env.ENVIRONMENT });
  })
  .get('/users', async (c) => {
    const term = `%${(c.req.query('q') ?? '').trim().replace(/[%_\\]/g, '\\$&')}%`;
    await audit(c, 'user_search', '', c.req.query('q') ?? '').run();
    return c.json(await all(c.env,
      `SELECT ${USER_COLS}, (SELECT MAX(last_seen_at) FROM login_devices WHERE user_id = u.id) AS last_seen_at FROM users u
        WHERE u.name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\' OR u.phone LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\' ORDER BY u.created_at DESC LIMIT 100`, term, term, term, term));
  })
  .get('/users/:id', async (c) => {
    const id = c.req.param('id');
    const user = await first(c.env, `SELECT ${USER_COLS} FROM users u WHERE u.id = ?`, id);
    if (!user) fail(404, 'not_found', 'User not found.');
    await audit(c, 'user_view', id).run();
    const [devices, checkins, contacts] = await Promise.all([
      all(c.env, 'SELECT name, platform, last_seen_at, notifications_allowed, push_token IS NOT NULL AS has_push FROM login_devices WHERE user_id = ?', id),
      all(c.env, 'SELECT scheduled_for, status, miss_reason FROM checkins WHERE user_id = ? ORDER BY scheduled_for DESC LIMIT 20', id),
      first(c.env, 'SELECT COUNT(*) AS n FROM contacts WHERE user_id = ?', id),
    ]);
    return c.json({ user, devices, checkins, contacts: contacts.n });
  })
  .post('/users/:id/status', async (c) => {
    adminOnly(c);
    const r = await body(c, z.object({ status: z.enum(['active', 'suspended']), reason: z.string().trim().min(5, 'explain why').max(500) }));
    const id = c.req.param('id');
    if (id === c.get('user').id) fail(400, 'self', 'You cannot suspend yourself.');
    await c.env.DB.batch([
      q(c.env, 'UPDATE users SET status = ? WHERE id = ?', r.status, id),
      ...(r.status === 'suspended' ? [q(c.env, 'DELETE FROM sessions WHERE user_id = ?', id)] : []),
      audit(c, `user_${r.status}`, id, r.reason),
    ]);
    return c.json({ ok: true });
  })
  .post('/users/:id/role', async (c) => {
    adminOnly(c);
    const r = await body(c, z.object({ role: z.enum(['user', 'support', 'admin']) }));
    if (c.req.param('id') === c.get('user').id) fail(400, 'self', 'You cannot change your own role.');
    await c.env.DB.batch([q(c.env, 'UPDATE users SET role = ? WHERE id = ?', r.role, c.req.param('id')), audit(c, 'role_change', c.req.param('id'), r.role)]);
    return c.json({ ok: true });
  })
  .get('/sos', async (c) => c.json(await all(c.env,
    `SELECT s.id, u.name, s.user_id, s.trigger_type, s.activated_at, s.ended_at, s.outcome, s.ended_by, s.location_at IS NOT NULL AS has_location,
            COUNT(a.id) AS contacts, SUM(a.viewed_at IS NOT NULL) AS viewed, SUM(a.acknowledged_at IS NOT NULL) AS acknowledged, SUM(a.responding_at IS NOT NULL) AS responding
       FROM sos_events s JOIN users u ON u.id = s.user_id LEFT JOIN alerts a ON a.ref_id = s.id GROUP BY s.id ORDER BY s.ended_at IS NOT NULL, s.activated_at DESC LIMIT 100`)))
  .get('/checkins', async (c) => c.json(await all(c.env,
    `SELECT c.id, u.name, c.user_id, s.label, c.scheduled_for, c.status, c.reminders_sent, c.snooze_count, c.miss_reason, c.resolved_at
       FROM checkins c JOIN users u ON u.id = c.user_id JOIN checkin_schedules s ON s.id = c.schedule_id ${c.req.query('missed') ? 'WHERE c.miss_reason IS NOT NULL' : ''} ORDER BY c.scheduled_for DESC LIMIT 100`)))
  .get('/notifications', async (c) => c.json(await all(c.env,
    `SELECT n.id, u.name, n.channel, n.kind, n.critical, n.status, n.attempts, n.error, n.created_at, n.sent_at, n.delivered_at
       FROM notifications n JOIN users u ON u.id = n.user_id ${c.req.query('failed') ? `WHERE n.status IN ('failed','not_configured')` : ''} ORDER BY n.created_at DESC LIMIT 100`)))
  .get('/models', async (c) => c.json((await all(c.env, 'SELECT * FROM device_models ORDER BY category, manufacturer')).map(modelDto)))
  .patch('/models/:id', async (c) => {
    adminOnly(c);
    const m = await body(c, z.object({ compatibility: z.enum(['full', 'partial', 'experimental', 'none']), limitations: z.string().max(500), testing: z.string().max(200) }).partial());
    const set = setClause(m);
    await c.env.DB.batch([q(c.env, `UPDATE device_models SET ${set.sql} WHERE id = ?`, ...set.params, c.req.param('id')), audit(c, 'model_update', c.req.param('id'), JSON.stringify(m))]);
    return c.json({ ok: true });
  })
  .get('/support', async (c) => c.json(await all(c.env, `SELECT id, name, email, message, status, created_at FROM support_requests ORDER BY status = 'resolved', created_at DESC LIMIT 100`)))
  .patch('/support/:id', async (c) => {
    const r = await body(c, z.object({ status: z.enum(['open', 'in_progress', 'resolved']) }));
    await c.env.DB.batch([q(c.env, 'UPDATE support_requests SET status = ?, updated_at = ? WHERE id = ?', r.status, Date.now(), c.req.param('id')), audit(c, 'support_update', c.req.param('id'), r.status)]);
    return c.json({ ok: true });
  })
  .get('/audit', async (c) => {
    adminOnly(c);
    return c.json(await all(c.env, 'SELECT a.id, u.name AS actor, u.email, a.action, a.target, a.detail, a.at FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.at DESC LIMIT 200'));
  });
