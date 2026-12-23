import { validateReading, type DeviceModel, type HealthDevice, type Measurement, type Reading } from '@medalert/shared';
import { body, requireUser, router } from '../app';
import { open, seal } from '../crypto';
import { logEvent, startSos } from '../engine';
import { all, bit, fail, first, MIN, q, uid, type Env } from '../env';
import { deliver } from '../notify';
import * as S from '../schemas';

export const modelDto = (m: any): DeviceModel => ({ ...m, capabilities: JSON.parse(m.capabilities) });
const DEVICE_SELECT = 'SELECT d.*, m.category, m.compatibility, m.capabilities FROM health_devices d JOIN device_models m ON m.id = d.model_id';
const deviceDto = (d: any): HealthDevice => ({
  id: d.id, modelId: d.model_id, name: d.name, category: d.category, compatibility: d.compatibility,
  connected: d.connected === null ? null : !!d.connected, battery: d.battery, lastSyncAt: d.last_sync_at, lastError: d.last_error, capabilities: JSON.parse(d.capabilities),
});
export const measurementDto = async (env: Env, m: any): Promise<Measurement> => ({
  id: m.id, type: m.type, ...(await open<Pick<Reading, 'values' | 'unit'>>(env, m.user_id, m.reading_enc)),
  measuredAt: m.measured_at, receivedAt: m.received_at, source: m.source,
});

/** Stores a reading exactly as received. The event id makes a repeated sync a no-op. */
async function storeReading(env: Env, userId: string, eventId: string, r: Reading, source: string, deviceId: string | null, now: number) {
  const problem = validateReading(r);
  if (problem) fail(400, 'invalid_reading', problem);
  const measuredAt = r.measuredAt !== null && r.measuredAt <= now + 10 * MIN ? r.measuredAt : null;
  const id = uid();
  const isNew = { sql: 'NOT EXISTS (SELECT 1 FROM events WHERE user_id = ? AND id = ?)', params: [userId, eventId] };
  const [inserted] = await env.DB.batch([
    q(env, `INSERT INTO measurements (id, user_id, device_id, source, type, reading_enc, measured_at, device_reported_time, received_at) SELECT ?,?,?,?,?,?,?,?,? WHERE ${isNew.sql}`,
      id, userId, deviceId, source, r.type, await seal(env, userId, { values: r.values, unit: r.unit }), measuredAt ?? now, bit(measuredAt !== null), now, ...isNew.params),
    logEvent(env, { userId, id: eventId, type: 'HEALTH_MEASUREMENT_RECEIVED', source: deviceId ? `device:${deviceId}` : 'manual', refId: id, occurredAt: measuredAt ?? now, now }),
    ...(deviceId ? [q(env, 'UPDATE health_devices SET last_sync_at = ?, connected = 1, last_error = NULL WHERE id = ?', now, deviceId)] : []),
  ]);
  return inserted!.meta.changes > 0;
}

export const devices = router()
  .get('/models', async (c) => c.json((await all(c.env, 'SELECT * FROM device_models ORDER BY category, manufacturer')).map(modelDto)))
  .use(requireUser)
  .get('/', async (c) => c.json((await all(c.env, `${DEVICE_SELECT} WHERE d.user_id = ? ORDER BY d.created_at`, c.get('user').id)).map(deviceDto)))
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
      const id = await startSos(c.env, user, { eventId: e.eventId, trigger: e.type === 'FALL_DETECTED' ? 'fall' : 'accessory', source, deviceId: d.id, occurredAt, location: e.location }, now);
      await deliver(c.env, now, id);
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
