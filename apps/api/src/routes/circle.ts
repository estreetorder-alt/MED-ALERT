import type { CirclePerson } from '@medalert/shared';
import { z } from 'zod';
import { body, requireUser, router } from '../app';
import { all, bit, DAY, fail, first, q, type Env } from '../env';
import * as S from '../schemas';

/** Positions are rounded to 0.1 degree, about 11 km, before they are stored. */
const cell = (n: number) => Math.round(n * 10);

async function people(env: Env, me: string, rows: any[]): Promise<CirclePerson[]> {
  const links = await all(env, 'SELECT * FROM circle_links WHERE requester_id = ? OR addressee_id = ?', me, me);
  return rows.flatMap((u) => {
    const l = links.find((x) => x.requester_id === u.id || x.addressee_id === u.id);
    if (l?.status === 'blocked') return [];
    const state = !l ? 'none' : l.status === 'accepted' ? 'connected' : l.requester_id === me ? 'outgoing' : 'incoming';
    return [{ id: u.id, username: u.username, name: u.name, state, ...(u.distance ? { distance: u.distance } : {}) }];
  });
}

export const circle = router()
  .use(requireUser)
  .get('/', async (c) => {
    const id = c.get('user').id;
    const settings = await first(c.env, 'SELECT discoverable FROM circle_settings WHERE user_id = ?', id);
    const rows = await all(c.env,
      `SELECT u.id, u.username, u.name FROM circle_links l JOIN users u ON u.id = CASE WHEN l.requester_id = ? THEN l.addressee_id ELSE l.requester_id END
        WHERE (l.requester_id = ? OR l.addressee_id = ?) AND l.status <> 'blocked' ORDER BY u.name`, id, id, id);
    return c.json({ discoverable: !!settings?.discoverable, people: await people(c.env, id, rows) });
  })
  .put('/discovery', async (c) => {
    const d = await body(c, S.discovery);
    if (d.discoverable && !c.get('user').username) fail(400, 'username_needed', 'Choose a username in Settings first.');
    if (d.discoverable && (d.lat === undefined || d.lng === undefined)) fail(400, 'location_needed', 'Allow location to be found by people nearby.');
    // Turning it off erases the stored area.
    await q(c.env, `INSERT INTO circle_settings (user_id, discoverable, cell_lat, cell_lng, cell_at) VALUES (?,?,?,?,?)
                    ON CONFLICT (user_id) DO UPDATE SET discoverable = excluded.discoverable, cell_lat = excluded.cell_lat, cell_lng = excluded.cell_lng, cell_at = excluded.cell_at`,
      c.get('user').id, bit(d.discoverable), d.discoverable ? cell(d.lat!) : null, d.discoverable ? cell(d.lng!) : null, d.discoverable ? Date.now() : null).run();
    return c.json({ ok: true });
  })
  .get('/nearby', async (c) => {
    const id = c.get('user').id;
    const mine = await first(c.env, 'SELECT * FROM circle_settings WHERE user_id = ? AND discoverable = 1', id);
    if (!mine) fail(403, 'discovery_off', 'Turn on nearby discovery to see people who have done the same.');
    const rows = await all(c.env,
      `SELECT u.id, u.username, u.name, CASE WHEN s.cell_lat = ? AND s.cell_lng = ? THEN 'In your area' ELSE 'In a neighboring area' END AS distance
         FROM circle_settings s JOIN users u ON u.id = s.user_id
        WHERE s.discoverable = 1 AND s.cell_lat BETWEEN ? AND ? AND s.cell_lng BETWEEN ? AND ? AND s.cell_at > ? AND u.id <> ? AND u.status = 'active' LIMIT 50`,
      mine.cell_lat, mine.cell_lng, mine.cell_lat - 1, mine.cell_lat + 1, mine.cell_lng - 1, mine.cell_lng + 1, Date.now() - 30 * DAY, id);
    return c.json(await people(c.env, id, rows));
  })
  .get('/search', async (c) => {
    // Exact match only, so usernames cannot be harvested.
    const name = (c.req.query('username') ?? '').trim().toLowerCase().replace(/^@/, '');
    const rows = await all(c.env, `SELECT id, username, name FROM users WHERE username = ? AND id <> ? AND status = 'active'`, name, c.get('user').id);
    return c.json(await people(c.env, c.get('user').id, rows));
  })
  .post('/:id/:action{connect|accept|remove|block}', async (c) => {
    await body(c, z.object({}));
    const [me, other, action] = [c.get('user').id, c.req.param('id'), c.req.param('action')];
    if (other === me || !await first(c.env, 'SELECT 1 FROM users WHERE id = ?', other)) fail(404, 'not_found', 'That person was not found.');
    if (action === 'connect') {
      const pending = await first(c.env, `SELECT COUNT(*) AS n FROM circle_links WHERE requester_id = ? AND status = 'pending'`, me);
      if (pending.n >= 20) fail(429, 'slow_down', 'You have many requests waiting. Try again once some are answered.');
      await q(c.env, `INSERT OR IGNORE INTO circle_links (requester_id, addressee_id, status, created_at)
                      SELECT ?,?,'pending',? WHERE NOT EXISTS (SELECT 1 FROM circle_links WHERE requester_id = ? AND addressee_id = ?)`, me, other, Date.now(), other, me).run();
    } else if (action === 'accept') {
      const r = await q(c.env, `UPDATE circle_links SET status = 'accepted' WHERE requester_id = ? AND addressee_id = ? AND status = 'pending'`, other, me).run();
      if (!r.meta.changes) fail(404, 'not_found', 'There is no request to accept.');
    } else {
      // Someone who was blocked cannot clear the block by "removing" the link.
      await c.env.DB.batch([
        q(c.env, `DELETE FROM circle_links WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ? AND status <> 'blocked')`, me, other, other, me),
        ...(action === 'block' ? [q(c.env, `INSERT OR IGNORE INTO circle_links VALUES (?,?,'blocked',?)`, me, other, Date.now())] : []),
      ]);
    }
    return c.json({ ok: true });
  });
