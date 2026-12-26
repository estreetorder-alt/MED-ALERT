import { validateReading, type DeviceModel, type HealthDevice } from '@medalert/shared';
import { z } from 'zod';
import { body, requireUser, router } from '../app';
import { CLOUDS, cloudReady, isCloud, signInUrl, syncCloud } from '../cloud';
import { randomToken, sha256 } from '../crypto';
import { logEvent } from '../engine';
import { all, fail, first, MIN, q, uid } from '../env';
import { measurementDto, storeReading } from '../readings';
import * as S from '../schemas';
import { deviceSos } from './link';

export const modelDto = (m: any): DeviceModel => ({ ...m, capabilities: JSON.parse(m.capabilities), routes: JSON.parse(m.routes) });
const DEVICE_SELECT = `SELECT d.*, m.category, m.compatibility, m.capabilities, m.routes, a.kind AS cloud FROM health_devices d
  JOIN device_models m ON m.id = d.model_id LEFT JOIN cloud_accounts a ON a.device_id = d.id`;
const deviceDto = (d: any): HealthDevice => ({
  id: d.id, modelId: d.model_id, name: d.name, category: d.category, compatibility: d.compatibility,
  connected: d.connected === null ? null : !!d.connected, battery: d.battery, lastSyncAt: d.last_sync_at, lastError: d.last_error, capabilities: JSON.parse(d.capabilities),
  routes: JSON.parse(d.routes), hardwareId: d.hardware_id, linked: d.link_hash !== null, cloud: d.cloud,
});

export const devices = router()
  .get('/models', async (c) => c.json((await all(c.env, 'SELECT * FROM device_models ORDER BY category, manufacturer')).map(modelDto)))
  .use(requireUser)
  .get('/', async (c) => c.json((await all(c.env, `${DEVICE_SELECT} WHERE d.user_id = ? ORDER BY d.created_at`, c.get('user').id)).map(deviceDto)))
  /** Makers' accounts the person can sign in to. */
  .get('/cloud', (c) => c.json(Object.entries(CLOUDS).map(([kind, x]) => ({ kind, name: x.name, available: isCloud(kind) && cloudReady(c.env, kind) }))))
  .post('/cloud/:kind', async (c) => {
    const kind = c.req.param('kind');
    if (!isCloud(kind)) fail(404, 'not_found', 'Unknown service.');
    if (!cloudReady(c.env, kind)) fail(400, 'not_ready', `${CLOUDS[kind].name} is not available yet. MED ALERT staff have to connect it first.`);
    const { modelId } = await body(c, z.object({ modelId: z.string().max(60).optional() }));
    const model = modelId ? await first(c.env, 'SELECT id, routes FROM device_models WHERE id = ?', modelId) : null;
    const state = randomToken();
    await q(c.env, 'INSERT INTO cloud_signins (state_hash, user_id, model_id, kind, expires_at) VALUES (?,?,?,?,?)',
      await sha256(state), c.get('user').id, model && JSON.parse(model.routes).includes(kind) ? model.id : CLOUDS[kind].modelId, kind, Date.now() + 15 * MIN).run();
    return c.json({ url: signInUrl(c.env, kind, state) });
  })
  .post('/', async (c) => {
    const d = await body(c, S.newDevice);
    const model = await first(c.env, 'SELECT compatibility FROM device_models WHERE id = ?', d.modelId);
    if (!model) fail(404, 'not_found', 'That device model is not in our list.');
    if (model.compatibility === 'none') fail(400, 'not_supported', 'That device is not supported yet.');
    const id = uid();
    await q(c.env, `INSERT INTO health_devices (id, user_id, model_id, name, hardware_id, created_at) VALUES (?,?,?,?,?,?) ON CONFLICT (user_id, hardware_id) DO UPDATE SET name = excluded.name`,
      id, c.get('user').id, d.modelId, d.name, d.hardwareId, Date.now()).run();
    const row = await first(c.env, `${DEVICE_SELECT} WHERE d.user_id = ? AND (d.id = ? OR d.hardware_id = ?)`, c.get('user').id, id, d.hardwareId);
    return c.json(deviceDto(row), 201);
  })
  .delete('/:id', async (c) => {
    await q(c.env, 'DELETE FROM health_devices WHERE id = ? AND user_id = ?', c.req.param('id'), c.get('user').id).run();
    return c.json({ ok: true });
  })
  /** Makes the device's private address. An earlier one stops working. */
  .post('/:id/link', async (c) => {
    const token = randomToken(24);
    const r = await q(c.env, 'UPDATE health_devices SET link_hash = ? WHERE id = ? AND user_id = ?', await sha256(token), c.req.param('id'), c.get('user').id).run();
    if (!r.meta.changes) fail(404, 'not_found', 'That device is not on your account.');
    return c.json({ url: `${c.env.PUBLIC_API_URL}/d/${token}` });
  })
  /** Several readings at once, from Health Connect. One that cannot be right does not stop the others. */
  .post('/:id/readings', async (c) => {
    const { readings } = await body(c, S.readings);
    const d = await first(c.env, 'SELECT id, name FROM health_devices WHERE id = ? AND user_id = ?', c.req.param('id'), c.get('user').id);
    if (!d) fail(404, 'not_found', 'That device is not on your account.');
    let stored = 0;
    for (const r of readings) {
      if (validateReading(r.reading)) continue;
      if (await storeReading(c.env, c.get('user').id, r.eventId, r.reading, d.name, d.id, Date.now())) stored++;
    }
    return c.json({ stored });
  })
  .post('/:id/sync', async (c) => {
    const d = await first(c.env, 'SELECT id, last_sync_at FROM health_devices WHERE id = ? AND user_id = ?', c.req.param('id'), c.get('user').id);
    if (!d) fail(404, 'not_found', 'That device is not on your account.');
    const now = Date.now();
    // Makers block apps that ask too often.
    const stored = now - (d.last_sync_at ?? 0) < 2 * MIN ? 0 : await syncCloud(c.env, d.id, now);
    return c.json({ stored });
  })
  .get('/:id/history', async (c) => c.json(await all(c.env,
    `SELECT id, type, occurred_at AS at, status, detail FROM events WHERE user_id = ? AND source = ? ORDER BY received_at DESC LIMIT 50`, c.get('user').id, `device:${c.req.param('id')}`)))
  .post('/:id/events', async (c) => {
    const e = await body(c, S.deviceEvent);
    const now = Date.now();
    const user = c.get('user');
    const d = await first(c.env, 'SELECT * FROM health_devices WHERE id = ? AND user_id = ?', c.req.param('id'), user.id);
    if (!d) fail(404, 'not_found', 'That device is not on your account.');
    const occurredAt = S.clampTime(e.occurredAt, now);
    const source = `device:${d.id}`;
    if (e.type === 'SOS_ACTIVATED' || e.type === 'FALL_DETECTED') {
      const id = await deviceSos(c.env, user, d, { eventId: e.eventId, fall: e.type === 'FALL_DETECTED', occurredAt, location: e.location }, now);
      return c.json({ accepted: true, sosId: id });
    }
    if (e.type === 'HEALTH_MEASUREMENT_RECEIVED') {
      if (!e.reading) fail(400, 'invalid', 'The reading is missing.');
      return c.json({ accepted: await storeReading(c.env, user.id, e.eventId, e.reading, d.name, d.id, now) });
    }
    const connected = e.type === 'DEVICE_CONNECTED' ? 1 : e.type === 'DEVICE_DISCONNECTED' ? 0 : d.connected;
    const [logged] = await c.env.DB.batch([
      logEvent(c.env, { userId: user.id, id: e.eventId, type: e.type, source, refId: d.id, occurredAt, now, detail: e.error ?? d.name, status: e.type === 'DEVICE_SYNC_FAILED' ? 'failed' : 'processed' }),
      q(c.env, 'UPDATE health_devices SET connected = ?, battery = ?, last_error = ? WHERE id = ?',
        connected, e.battery ?? d.battery, e.type === 'DEVICE_SYNC_FAILED' ? e.error ?? 'Sync failed' : e.type === 'DEVICE_CONNECTED' ? null : d.last_error, d.id),
    ]);
    return c.json({ accepted: logged!.meta.changes > 0 });
  });

export const measurements = router()
  .use(requireUser)
  .get('/', async (c) => c.json(await Promise.all(
    (await all(c.env, 'SELECT * FROM measurements WHERE user_id = ? ORDER BY measured_at DESC LIMIT 200', c.get('user').id)).map((m) => measurementDto(c.env, m)))))
  .post('/', async (c) => {
    const { eventId, reading } = await body(c, S.manualReading);
    return c.json({ accepted: await storeReading(c.env, c.get('user').id, eventId, reading, 'Entered by hand', null, Date.now()) }, 201);
  })
  .delete('/:id', async (c) => {
    await q(c.env, 'DELETE FROM measurements WHERE id = ? AND user_id = ?', c.req.param('id'), c.get('user').id).run();
    return c.json({ ok: true });
  });
