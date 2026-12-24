import { HOME_ACTIVITY, type HomeActivity, type Reading } from '@medalert/shared';
import { router } from '../app';
import { sha256 } from '../crypto';
import { logEvent, startSos, type LocationInput } from '../engine';
import { DAY, fail, first, MIN, q, uid, type Env } from '../env';
import { deliver, pushToUser, queue } from '../notify';
import { storeReading } from '../readings';
import * as S from '../schemas';
import { livePosition } from './sharing';

/**
 * A private address for one device. Home hubs, pendant services, a Traccar
 * server, Apple Shortcuts and the phone's own button service post to it. It can
 * raise an SOS, record activity and add readings. It can never read anything or
 * answer a check-in.
 */
type Kind = 'sos' | 'fall' | 'battery' | 'connected' | 'disconnected' | 'reading' | HomeActivity;
const WORDS: Record<string, Kind> = {
  sos: 'sos', help: 'sos', emergency: 'sos', panic: 'sos', button: 'sos', press: 'sos', fall: 'fall', fall_detected: 'fall', falldown: 'fall',
  motion: 'motion', movement: 'motion', occupancy: 'motion', open: 'door_open', door_open: 'door_open', opened: 'door_open', closed: 'door_closed', door_closed: 'door_closed',
  bed_in: 'bed_in', bed_out: 'bed_out', battery: 'battery', low_battery: 'battery', connected: 'connected', online: 'connected', disconnected: 'disconnected', offline: 'disconnected', reading: 'reading',
};
interface Report { kind: Kind | null; id?: string; location?: LocationInput; battery?: number; reading?: Reading }
const num = (v: unknown) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? undefined : Number(v));
const percent = (v: unknown) => { const n = num(v); return n === undefined || n < 0 || n > 100 ? undefined : Math.round(n); };
const place = (lat: unknown, lng: unknown, accuracy: unknown, at: number, now: number): LocationInput | undefined => {
  const r = S.location.safeParse({ lat: num(lat), lng: num(lng), accuracy: num(accuracy) || null, at: Math.min(at || now, now) });
  // Trackers without a fix report 0, 0.
  return r.success && (r.data.lat !== 0 || r.data.lng !== 0) ? r.data : undefined;
};

/** The event messages of Traccar, the free server that understands most GPS pendants. */
function fromTraccar(m: any, now: number): Report {
  const p = m.position ?? {};
  const alarms = String(m.event.attributes?.alarm ?? (m.event.type === 'alarm' ? p.attributes?.alarm : '') ?? '').split(',');
  const kind: Kind | null = alarms.includes('sos') ? 'sos' : alarms.includes('fallDown') ? 'fall' : alarms.some((a) => a === 'lowBattery' || a === 'lowPower') ? 'battery'
    : m.event.type === 'deviceOnline' ? 'connected' : m.event.type === 'deviceOffline' ? 'disconnected' : m.event.type === 'deviceMoving' ? 'motion' : null;
  return { kind, id: m.event.id ? `traccar-${m.event.id}` : undefined, battery: percent(p.attributes?.batteryLevel), location: place(p.latitude, p.longitude, p.accuracy, Date.parse(p.fixTime), now) };
}
function fromPlain(m: any, now: number): Report {
  const word = String(m.event ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const kind = Object.hasOwn(WORDS, word) ? WORDS[word]! : null;
  const values: Record<string, number | undefined> = m.systolic !== undefined ? { systolic: num(m.systolic), diastolic: num(m.diastolic) } : { value: num(m.value) };
  const measured = num(m.at) ?? Date.parse(m.at);
  return {
    kind, id: m.id === undefined ? undefined : String(m.id), battery: percent(m.battery), location: place(m.lat, m.lng, m.accuracy, num(m.location_at) ?? now, now),
    reading: kind === 'reading' ? { type: m.type, values: values as Record<string, number>, unit: String(m.unit ?? ''), measuredAt: Number.isFinite(measured) ? Math.round(measured) : null } : undefined,
  };
}

/** Starts the SOS and tells the person's own phones, so a press by accident can be cancelled. */
export async function deviceSos(env: Env, user: any, device: any, s: { eventId: string; fall: boolean; occurredAt: number; location?: LocationInput }, now: number) {
  const id = await startSos(env, user, {
    eventId: s.eventId, trigger: s.fall ? 'fall' : 'accessory', source: `device:${device.id}`, deviceId: device.id, occurredAt: s.occurredAt,
    // The position carries its own time, so an older one is shown as older.
    location: s.location ?? await livePosition(env, user.id) ?? undefined,
  }, now);
  const own = await pushToUser(env, user.id, {
    kind: 'sos_started', critical: true, refId: id, dedupeKey: `started:${id}`, title: s.fall ? `${device.name} reported a fall` : `SOS sent from ${device.name}`,
    body: 'We are telling your emergency contacts. If this was an accident, open the app and cancel.',
  }, { now });
  if (own.length) await env.DB.batch(own.map((m) => queue(env, now, m)));
  await deliver(env, now, id);
  return id;
}

export const link = router()
  // Apps that preview links fetch them, so opening one never does anything.
  .get('/:token', (c) => c.text('This is a private MED ALERT device link. A device or home hub has to send to it with POST. Opening it does nothing.'))
  .post('/:token', async (c) => {
    const now = Date.now();
    const d = await first(c.env, 'SELECT * FROM health_devices WHERE link_hash = ?', await sha256(c.req.param('token')));
    if (!d) fail(404, 'not_found', 'This link is not in use. Make a new one in the app.');
    const user = await first(c.env, 'SELECT * FROM users WHERE id = ?', d.user_id);
    if (user.status !== 'active') fail(403, 'suspended', 'This account is suspended.');

    const text = (await c.req.text()).slice(0, 50_000);
    let sent: any = {};
    try { sent = JSON.parse(text); } catch { sent = Object.fromEntries(new URLSearchParams(text)); }
    if (!sent || typeof sent !== 'object') sent = {};
    const r = sent.event && typeof sent.event === 'object' ? fromTraccar(sent, now) : fromPlain({ ...sent, ...c.req.query() }, now);
    // A service that sends everything it sees must not be told to try again.
    if (!r.kind) return c.json({ ok: true, ignored: true, hint: `Set event to one of: ${[...new Set(Object.values(WORDS))].join(', ')}` });

    const eventId = `link-${d.id}-${(r.id ?? uid()).replace(/[^\w.-]/g, '-')}`.slice(0, 100);
    const source = `device:${d.id}`;
    if (r.battery !== undefined) await q(c.env, 'UPDATE health_devices SET battery = ? WHERE id = ?', r.battery, d.id).run();
    if (r.kind === 'sos' || r.kind === 'fall') {
      const sosId = await deviceSos(c.env, user, d, { eventId, fall: r.kind === 'fall', occurredAt: now, location: r.location }, now);
      await q(c.env, 'UPDATE health_devices SET last_sync_at = ?, connected = 1, last_error = NULL WHERE id = ?', now, d.id).run();
      return c.json({ ok: true, sosId });
    }
    if ((await first(c.env, 'SELECT COUNT(*) AS n FROM events WHERE user_id = ? AND source = ? AND received_at > ?', user.id, source, now - 60 * MIN)).n >= 120) fail(429, 'slow_down', 'This device is sending too much.');
    if (r.kind === 'reading') {
      if (!Object.values(r.reading!.values).every((v) => v !== undefined)) fail(400, 'invalid', 'Send the number as value, or systolic and diastolic for blood pressure.');
      return c.json({ ok: true, accepted: await storeReading(c.env, user.id, eventId, r.reading!, d.name, d.id, now) });
    }
    const activity = r.kind in HOME_ACTIVITY ? r.kind as HomeActivity : null;
    const online = r.kind === 'disconnected' ? 0 : 1;
    const low = r.kind === 'battery' && (r.battery === undefined || r.battery <= 20);
    const statements = [q(c.env, 'UPDATE health_devices SET last_sync_at = ?, connected = ?, last_error = NULL WHERE id = ?', now, online, d.id)];
    // Movement repeats all day. One line per five minutes is enough.
    if (activity) statements.push(logEvent(c.env, { userId: user.id, id: r.id ? eventId : `${activity}-${d.id}-${Math.floor(now / (activity === 'motion' ? 5 * MIN : 5000))}`, type: 'HOME_ACTIVITY', source, refId: d.id, occurredAt: now, now, detail: `${HOME_ACTIVITY[activity]}, ${d.name}` }));
    else if (r.kind !== 'battery' && d.connected !== online) statements.push(logEvent(c.env, { userId: user.id, id: eventId, type: online ? 'DEVICE_CONNECTED' : 'DEVICE_DISCONNECTED', source, refId: d.id, occurredAt: now, now, detail: d.name }));
    if (low) {
      const key = `low-${d.id}-${Math.floor(now / DAY)}`;
      statements.push(logEvent(c.env, { userId: user.id, id: key, type: 'DEVICE_BATTERY_LOW', source, refId: d.id, occurredAt: now, now, detail: d.name }),
        ...(await pushToUser(c.env, user.id, { kind: 'device_battery', dedupeKey: key, title: `${d.name}: battery low`, body: 'Change or charge it soon. It cannot call for help when it is empty.' }, { now })).map((m) => queue(c.env, now, m)));
    }
    await c.env.DB.batch(statements);
    return c.json({ ok: true });
  });
