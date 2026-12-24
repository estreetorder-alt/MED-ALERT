import { validateReading, type Measurement, type Reading } from '@medalert/shared';
import { open, seal } from './crypto';
import { logEvent } from './engine';
import { bit, fail, MIN, q, uid, type Env } from './env';

export const measurementDto = async (env: Env, m: any): Promise<Measurement> => ({
  id: m.id, type: m.type, ...(await open<Pick<Reading, 'values' | 'unit' | 'note'>>(env, m.user_id, m.reading_enc)),
  measuredAt: m.measured_at, receivedAt: m.received_at, source: m.source,
});

/** Stores a reading exactly as received. The event id makes a repeated sync a no-op. */
export async function storeReading(env: Env, userId: string, eventId: string, r: Reading, source: string, deviceId: string | null, now: number) {
  const problem = validateReading(r);
  if (problem) fail(400, 'invalid_reading', problem);
  const measuredAt = r.measuredAt !== null && r.measuredAt <= now + 10 * MIN ? r.measuredAt : null;
  const id = uid();
  const isNew = { sql: 'NOT EXISTS (SELECT 1 FROM events WHERE user_id = ? AND id = ?)', params: [userId, eventId] };
  const [inserted] = await env.DB.batch([
    q(env, `INSERT INTO measurements (id, user_id, device_id, source, type, reading_enc, measured_at, device_reported_time, received_at) SELECT ?,?,?,?,?,?,?,?,? WHERE ${isNew.sql}`,
      id, userId, deviceId, source, r.type, await seal(env, userId, { values: r.values, unit: r.unit, ...(r.note ? { note: r.note } : {}) }), measuredAt ?? now, bit(measuredAt !== null), now, ...isNew.params),
    logEvent(env, { userId, id: eventId, type: 'HEALTH_MEASUREMENT_RECEIVED', source: deviceId ? `device:${deviceId}` : 'manual', refId: id, occurredAt: measuredAt ?? now, now }),
    ...(deviceId ? [q(env, 'UPDATE health_devices SET last_sync_at = ?, connected = 1, last_error = NULL WHERE id = ?', now, deviceId)] : []),
  ]);
  return inserted!.meta.changes > 0;
}
