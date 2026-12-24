import { LIVE_ALWAYS } from '@medalert/shared';
import { body, requireUser, router } from '../app';
import { open, seal } from '../crypto';
import { updateSosLocation, type LocationInput } from '../engine';
import { all, first, MIN, q, type Env } from '../env';
import { deliver, linkedPush, queue } from '../notify';
import * as S from '../schemas';

/** Contacts hear about a battery at or below this, once, until it has been charged again. */
export const BATTERY_LOW = 15;
const BATTERY_OK = 30;

export async function livePosition(env: Env, userId: string): Promise<LocationInput | null> {
  const row = await first(env, 'SELECT data_enc FROM positions WHERE user_id = ?', userId);
  return row ? open<LocationInput>(env, userId, row.data_enc) : null;
}
export async function latestBattery(env: Env, userId: string) {
  const d = await first(env, 'SELECT battery, charging, battery_at FROM login_devices WHERE user_id = ? AND battery IS NOT NULL AND battery_at IS NOT NULL ORDER BY battery_at DESC LIMIT 1', userId);
  return d ? { level: d.battery as number, charging: !!d.charging, at: d.battery_at as number } : null;
}

/** Keep the phone's battery level and tell the chosen contacts once when it runs low. */
export async function recordBattery(env: Env, user: any, deviceId: string, b: { battery: number; charging: boolean }, now: number) {
  const before = await first(env, 'SELECT battery_low_at FROM login_devices WHERE id = ?', deviceId);
  const low = b.battery <= BATTERY_LOW && !b.charging && !before?.battery_low_at;
  await q(env, `UPDATE login_devices SET battery = ?, charging = ?, battery_at = ?, battery_low_at = ${low ? '?' : b.battery >= BATTERY_OK ? 'NULL' : 'battery_low_at'} WHERE id = ?`,
    b.battery, b.charging ? 1 : 0, now, ...(low ? [now] : []), deviceId).run();
  if (!low) return;
  const people = await all(env, 'SELECT linked_user_id FROM contacts WHERE user_id = ? AND share_battery = 1 AND linked_user_id IS NOT NULL', user.id);
  const ref = `battery:${deviceId}:${now}`;
  const messages = (await Promise.all(people.map((p) => linkedPush(env, p.linked_user_id, {
    userId: user.id, kind: 'battery_low', refId: ref, dedupeKey: ref,
    title: `${user.name}'s phone battery is at ${b.battery}%`, body: 'If it runs out they cannot answer a check-in or send an SOS. You may want to remind them to charge it.',
  })))).flat();
  if (!messages.length) return;
  await env.DB.batch(messages.map((m) => queue(env, now, m)));
  await deliver(env, now, ref);
}

const forgetUnseen = (env: Env, userId: string, now: number) =>
  q(env, 'DELETE FROM positions WHERE user_id = ? AND NOT EXISTS (SELECT 1 FROM contacts WHERE user_id = ? AND linked_user_id IS NOT NULL AND live_until > ?)', userId, userId, now);

export const sharing = router()
  .use(requireUser)
  /** Replaces who can see me. Contacts who are not listed stop seeing me straight away. */
  .put('/', async (c) => {
    const s = await body(c, S.sharing);
    const user = c.get('user');
    const now = Date.now();
    const until = s.minutes === null ? LIVE_ALWAYS : now + s.minutes * MIN;
    const people = await all(c.env, 'SELECT id, linked_user_id, live_until FROM contacts WHERE user_id = ?', user.id);
    // Someone without the app has nowhere to see it.
    const chosen = people.filter((p) => p.linked_user_id && s.contactIds.includes(p.id));
    const ref = `live:${user.id}:${now}`;
    const messages = (await Promise.all(chosen.filter((p) => !(p.live_until > now)).map((p) => linkedPush(c.env, p.linked_user_id, {
      userId: user.id, kind: 'live_location', refId: ref, dedupeKey: ref,
      title: `${user.name} is sharing their location with you`, body: 'Open MED ALERT, then People I Look After.',
    })))).flat();
    await c.env.DB.batch([
      ...people.map((p) => q(c.env, 'UPDATE contacts SET live_until = ? WHERE id = ?', chosen.includes(p) ? until : null, p.id)),
      forgetUnseen(c.env, user.id, now),
      ...messages.map((m) => queue(c.env, now, m)),
    ]);
    if (messages.length) c.executionCtx.waitUntil(deliver(c.env, now, ref));
    return c.json({ sharing: chosen.length });
  })
  /** The phone sends this while it is sharing or an SOS is open, and stops when told `wanted: false`. */
  .post('/position', async (c) => {
    const p = await body(c, S.position);
    const user = c.get('user');
    const now = Date.now();
    const fix: LocationInput = { lat: p.lat, lng: p.lng, accuracy: p.accuracy, at: Math.min(p.at, now) };
    const [live, sos] = await Promise.all([
      first(c.env, 'SELECT 1 FROM contacts WHERE user_id = ? AND linked_user_id IS NOT NULL AND live_until > ? LIMIT 1', user.id, now),
      first(c.env, 'SELECT id FROM sos_events WHERE user_id = ? AND ended_at IS NULL', user.id),
    ]);
    const toSos = sos && user.share_location_in_sos;
    if (live) {
      // A late answer from an earlier moment never replaces a newer position.
      await q(c.env, `INSERT INTO positions (user_id, data_enc, at) VALUES (?,?,?) ON CONFLICT (user_id) DO UPDATE SET data_enc = excluded.data_enc, at = excluded.at WHERE excluded.at >= positions.at`,
        user.id, await seal(c.env, user.id, fix), fix.at).run();
    }
    if (toSos) await updateSosLocation(c.env, user.id, sos.id, fix);
    if (p.battery !== undefined) await recordBattery(c.env, user, c.get('deviceId'), { battery: p.battery, charging: !!p.charging }, now);
    return c.json({ wanted: !!(live || toSos) });
  });
