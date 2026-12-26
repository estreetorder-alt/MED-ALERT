import type { Contact, Home, MedicalProfile, User, WatchedPerson } from '@medalert/shared';
import { body, requireUser, router } from '../app';
import { b64Large, open, seal, sha256 } from '../crypto';
import { all, bit, DAY, fail, first, MIN, q, setClause, uid, type Env } from '../env';
import { CHECKIN_SELECT, checkinDto, contactMessages, nextDoseAt, sosDto } from '../engine';
import { nextOccurrence } from '@medalert/shared';
import { channelsAvailable, deliver, queue } from '../notify';
import * as S from '../schemas';
import { doseDto, medicationDto, type MedicationDetails } from './medications';
import { measurementDto } from '../readings';
import { limitAttempts } from './auth';
import { readPhoto } from './photos';
import { latestBattery, livePosition } from './sharing';

export const userDto = (u: any): User => ({
  id: u.id, email: u.email, phone: u.phone, username: u.username, name: u.name, timeZone: u.time_zone, role: u.role,
  pushEnabled: !!u.push_enabled, emailEnabled: !!u.email_enabled, shareLocationInSos: !!u.share_location_in_sos, showMedicationNames: !!u.show_medication_names,
  hasPassword: !!u.password_hash, photoId: u.photo_id ?? null,
});
const WITH_PHOTO = `SELECT u.*, (SELECT id FROM photos WHERE user_id = u.id AND kind = 'profile') AS photo_id FROM users u WHERE u.id = ?`;
const contactDto = (c: any): Contact => ({
  id: c.id, name: c.name, relationship: c.relationship, phone: c.phone, email: c.email, priority: c.priority,
  notifySos: !!c.notify_sos, notifyCheckins: !!c.notify_checkins, shareLocation: !!c.share_location, shareMedical: !!c.share_medical,
  appConnected: !!c.linked_user_id, shareBattery: !!c.share_battery, liveUntil: c.linked_user_id && c.live_until > Date.now() ? c.live_until : null,
});
const EMPTY_PROFILE: MedicalProfile = { fullName: '', dateOfBirth: '', bloodGroup: '', allergies: '', conditions: '', doctorName: '', doctorPhone: '', emergencyInstructions: '' };
export async function loadProfile(env: Env, userId: string): Promise<MedicalProfile> {
  const row = await first(env, 'SELECT data_enc FROM medical_profiles WHERE user_id = ?', userId);
  return row ? open(env, userId, row.data_enc) : EMPTY_PROFILE;
}

export const me = router()
  .use(requireUser)
  .get('/', (c) => c.json(userDto(c.get('user'))))
  .patch('/', async (c) => {
    const p = await body(c, S.profile);
    const user = c.get('user');
    const now = Date.now();
    if (p.username && await first(c.env, 'SELECT 1 FROM users WHERE username = ? AND id <> ?', p.username, user.id)) fail(409, 'username_taken', 'That username is taken.');
    const set = setClause({
      name: p.name, username: p.username, time_zone: p.timeZone, push_enabled: p.pushEnabled, email_enabled: p.emailEnabled,
      share_location_in_sos: p.shareLocationInSos, show_medication_names: p.showMedicationNames,
    });
    const work = [q(c.env, `UPDATE users SET ${set.sql} WHERE id = ?`, ...set.params, user.id)];
    if (p.timeZone && p.timeZone !== user.time_zone) {
      const tz = p.timeZone;
      for (const s of await all(c.env, 'SELECT * FROM checkin_schedules WHERE user_id = ?', user.id)) {
        work.push(q(c.env, 'UPDATE checkin_schedules SET time_zone = ?, next_run_at = ? WHERE id = ?', tz, s.active ? nextOccurrence(s.time, s.days, tz, now) : null, s.id));
      }
      for (const t of await all(c.env, 'SELECT t.time, m.* FROM medication_times t JOIN medications m ON m.id = t.medication_id WHERE t.user_id = ?', user.id)) {
        work.push(q(c.env, 'UPDATE medication_times SET next_run_at = ? WHERE medication_id = ? AND time = ?', t.active ? nextDoseAt({ ...t, time_zone: tz }, t.time, now) : null, t.id, t.time));
      }
      work.push(q(c.env, 'UPDATE medications SET time_zone = ? WHERE user_id = ?', tz, user.id));
    }
    await c.env.DB.batch(work);
    return c.json(userDto(await first(c.env, WITH_PHOTO, user.id)));
  })
  .delete('/', async (c) => {
    if (c.req.query('confirm') !== 'DELETE') fail(400, 'confirm', 'Type DELETE to confirm.');
    // Every table that holds personal data cascades from users.
    await q(c.env, 'DELETE FROM users WHERE id = ?', c.get('user').id).run();
    return c.json({ ok: true });
  })

  .get('/home', async (c) => {
    const user = c.get('user');
    const now = Date.now();
    const id = user.id;
    const [next, open_, last, doses, nextDose, sos, contacts, devices, activity, alerts, phones, live] = (await c.env.DB.batch([
      q(c.env, 'SELECT id, label, next_run_at FROM checkin_schedules WHERE user_id = ? AND next_run_at IS NOT NULL ORDER BY next_run_at LIMIT 1', id),
      q(c.env, `${CHECKIN_SELECT} WHERE c.user_id = ? AND c.status IN ('pending','missed') AND c.scheduled_for > ? ORDER BY c.scheduled_for`, id, now - DAY),
      q(c.env, `SELECT MAX(resolved_at) AS at FROM checkins WHERE user_id = ? AND status IN ('confirmed','confirmed_late')`, id),
      q(c.env, `SELECT * FROM doses WHERE user_id = ? AND status = 'pending' ORDER BY scheduled_for`, id),
      q(c.env, 'SELECT t.next_run_at, m.details_enc FROM medication_times t JOIN medications m ON m.id = t.medication_id WHERE t.user_id = ? AND t.next_run_at IS NOT NULL ORDER BY t.next_run_at LIMIT 1', id),
      q(c.env, 'SELECT * FROM sos_events WHERE user_id = ? AND ended_at IS NULL', id),
      q(c.env, `SELECT phone, email, EXISTS (SELECT 1 FROM login_devices d WHERE d.user_id = linked_user_id AND d.push_token IS NOT NULL) AS app FROM contacts WHERE user_id = ? AND notify_sos = 1`, id),
      q(c.env, 'SELECT COUNT(*) AS total, SUM(connected = 1) AS connected FROM health_devices WHERE user_id = ?', id),
      q(c.env, `SELECT id, type, occurred_at AS at, detail FROM events WHERE user_id = ? AND type <> 'HOME_ACTIVITY' AND NOT (type = 'HEALTH_MEASUREMENT_RECEIVED' AND source <> 'manual') ORDER BY received_at DESC LIMIT 6`, id),
      q(c.env, `SELECT a.id, a.kind, a.token, a.created_at, a.responding_at, u.name FROM alerts a JOIN contacts k ON k.id = a.contact_id JOIN users u ON u.id = a.user_id
                 LEFT JOIN sos_events s ON s.id = a.ref_id LEFT JOIN checkins ch ON ch.id = a.ref_id
                WHERE k.linked_user_id = ? AND a.created_at > ? AND ((a.kind = 'sos' AND s.ended_at IS NULL) OR (a.kind <> 'sos' AND ch.status = 'missed')) ORDER BY a.created_at DESC`, id, now - DAY),
      q(c.env, `SELECT notifications_allowed FROM login_devices WHERE id = ? AND platform <> 'web'`, c.get('deviceId')),
      q(c.env, 'SELECT name, live_until FROM contacts WHERE user_id = ? AND linked_user_id IS NOT NULL AND live_until > ? ORDER BY priority', id, now),
    ])).map((r) => r.results as any[]) as [any[], any[], any[], any[], any[], any[], any[], any[], any[], any[], any[], any[]];
    const can = channelsAvailable(c.env);
    const reachable = contacts.filter((x) => x.app || (x.phone && can.sms) || (x.email && can.email)).length;
    const notices: string[] = [];
    if (!contacts.length) notices.push('Add an emergency contact so someone is told if you need help.');
    else if (!reachable) notices.push('We cannot reach your emergency contacts yet. Open a contact and connect their app. In an emergency, call 911.');
    if (phones[0]?.notifications_allowed === 0) notices.push('Notifications are off on this phone. Turn them on to get reminders.');
    return c.json<Home>({
      user: userDto(user), now,
      nextCheckin: next[0] ? { scheduleId: next[0].id, label: next[0].label, at: next[0].next_run_at } : null,
      openCheckins: open_.map(checkinDto), lastConfirmedAt: last[0]?.at ?? null,
      dueDoses: await Promise.all(doses.map((d) => doseDto(c.env, d))),
      nextDose: nextDose[0] ? { name: (await open<MedicationDetails>(c.env, id, nextDose[0].details_enc)).name, at: nextDose[0].next_run_at } : null,
      activeSos: sos[0] ? await sosDto(c.env, sos[0], now) : null,
      sosContacts: contacts.length, reachableSosContacts: reachable,
      devices: { total: devices[0].total, connected: devices[0].connected ?? 0 }, activity, notices,
      alertsForMe: alerts.map((a) => ({ id: a.id, name: a.name, kind: a.kind === 'sos' ? 'sos' : 'missed_checkin', at: a.created_at, responding: !!a.responding_at, url: `${c.env.PUBLIC_API_URL}/r/${a.token}` })),
      sharing: live.length ? { names: live.map((l) => l.name), until: Math.max(...live.map((l) => l.live_until)) } : null,
    });
  })

  .get('/contacts', async (c) => c.json((await all(c.env, 'SELECT * FROM contacts WHERE user_id = ? ORDER BY priority', c.get('user').id)).map(contactDto)))
  .post('/contacts', async (c) => {
    const k = await body(c, S.contact);
    const uidv = c.get('user').id;
    const count = (await first(c.env, 'SELECT COUNT(*) AS n, MAX(priority) AS p FROM contacts WHERE user_id = ?', uidv))!;
    if (count.n >= 10) fail(400, 'too_many', 'You can have up to 10 emergency contacts.');
    const id = uid();
    await q(c.env, `INSERT INTO contacts (id, user_id, name, relationship, phone, email, priority, notify_sos, notify_checkins, share_location, share_medical, share_battery, created_at)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, uidv, k.name, k.relationship, k.phone, k.email, (count.p ?? 0) + 1, bit(k.notifySos), bit(k.notifyCheckins), bit(k.shareLocation), bit(k.shareMedical), bit(k.shareBattery), Date.now()).run();
    return c.json(contactDto(await first(c.env, 'SELECT * FROM contacts WHERE id = ?', id)), 201);
  })
  .put('/contacts/:id', async (c) => {
    const k = await body(c, S.contact);
    const r = await first(c.env, `UPDATE contacts SET name=?, relationship=?, phone=?, email=?, notify_sos=?, notify_checkins=?, share_location=?, share_medical=?, share_battery=? WHERE id=? AND user_id=? RETURNING *`,
      k.name, k.relationship, k.phone, k.email, bit(k.notifySos), bit(k.notifyCheckins), bit(k.shareLocation), bit(k.shareMedical), bit(k.shareBattery), c.req.param('id'), c.get('user').id);
    if (!r) fail(404, 'not_found', 'That contact was not found.');
    return c.json(contactDto(r));
  })
  .post('/contacts/order', async (c) => {
    const { ids } = await body(c, S.order);
    if (ids.length) await c.env.DB.batch(ids.map((id, i) => q(c.env, 'UPDATE contacts SET priority = ? WHERE id = ? AND user_id = ?', i + 1, id, c.get('user').id)));
    return c.json({ ok: true });
  })
  /** A one-time code the contact enters in their own app. Nobody is connected without agreeing. */
  .post('/contacts/:id/invite', async (c) => {
    const id = c.req.param('id');
    if (!await first(c.env, 'SELECT 1 FROM contacts WHERE id = ? AND user_id = ?', id, c.get('user').id)) fail(404, 'not_found', 'That contact was not found.');
    const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes
    const code = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => letters[b % letters.length]).join('');
    const expiresAt = Date.now() + 7 * DAY;
    await q(c.env, 'INSERT INTO contact_invites (code_hash, contact_id, expires_at) VALUES (?,?,?) ON CONFLICT (contact_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at',
      await sha256(code), id, expiresAt).run();
    return c.json({ code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt });
  })
  .delete('/contacts/:id/link', async (c) => {
    await q(c.env, 'UPDATE contacts SET linked_user_id = NULL, live_until = NULL WHERE id = ? AND user_id = ?', c.req.param('id'), c.get('user').id).run();
    return c.json({ ok: true });
  })
  /** So people can find out that alerts arrive before they need them. */
  .post('/contacts/:id/test', async (c) => {
    const user = c.get('user');
    const now = Date.now();
    const k = await first(c.env, 'SELECT * FROM contacts WHERE id = ? AND user_id = ?', c.req.param('id'), user.id);
    if (!k) fail(404, 'not_found', 'That contact was not found.');
    const ref = `test:${k.id}:${Math.floor(now / MIN)}`;
    const messages = await contactMessages(c.env, k, {
      userId: user.id, kind: 'test', refId: ref, dedupeKey: ref,
      title: `Test alert from ${user.name}`, body: `${user.name} is testing MED ALERT. Everything is fine. A real alert will arrive the same way.`,
    });
    if (messages.length) await c.env.DB.batch(messages.map((m) => queue(c.env, now, m)));
    await deliver(c.env, now, ref);
    const sent = await all(c.env, 'SELECT channel, status FROM notifications WHERE ref_id = ?', ref);
    return c.json({ sent: [...new Set(sent.filter((n) => ['sent', 'delivered', 'simulated'].includes(n.status)).map((n) => n.channel))] });
  })

  /** People who chose me as their emergency contact. */
  .get('/watching', async (c) => {
    const now = Date.now();
    const rows = await all(c.env, `SELECT k.id, k.user_id, u.name, u.phone, k.notify_sos, k.notify_checkins, k.share_battery, k.live_until,
        (SELECT id FROM photos WHERE user_id = u.id AND kind = 'profile') AS photo_id
        FROM contacts k JOIN users u ON u.id = k.user_id WHERE k.linked_user_id = ? ORDER BY u.name`, c.get('user').id);
    return c.json<WatchedPerson[]>(await Promise.all(rows.map(async (k) => ({
      id: k.id, name: k.name, phone: k.phone, photoId: k.photo_id, sos: !!k.notify_sos, checkins: !!k.notify_checkins,
      liveUntil: k.live_until > now ? k.live_until : null,
      location: k.live_until > now ? await livePosition(c.env, k.user_id) : null,
      battery: k.share_battery ? await latestBattery(c.env, k.user_id) : null,
    }))));
  })
  .post('/watching', async (c) => {
    const { code } = await body(c, S.join);
    const now = Date.now();
    const me = c.get('user').id;
    await limitAttempts(c, `join:${me}`, now, 10, 60);
    const hash = await sha256(code);
    const invite = await first(c.env, 'SELECT i.contact_id, k.user_id, u.name FROM contact_invites i JOIN contacts k ON k.id = i.contact_id JOIN users u ON u.id = k.user_id WHERE i.code_hash = ? AND i.expires_at > ?', hash, now);
    if (!invite) fail(404, 'not_found', 'That code is not right or has expired. Ask for a new one.');
    if (invite.user_id === me) fail(400, 'yourself', 'This is your own code. Give it to your contact to enter in their app.');
    const used = await q(c.env, 'DELETE FROM contact_invites WHERE code_hash = ?', hash).run();
    if (!used.meta.changes) fail(404, 'not_found', 'That code was already used.');
    await q(c.env, 'UPDATE contacts SET linked_user_id = ?, live_until = NULL WHERE id = ?', me, invite.contact_id).run();
    return c.json({ name: invite.name });
  })
  .delete('/watching/:id', async (c) => {
    await q(c.env, 'UPDATE contacts SET linked_user_id = NULL, live_until = NULL WHERE id = ? AND linked_user_id = ?', c.req.param('id'), c.get('user').id).run();
    return c.json({ ok: true });
  })
  .delete('/contacts/:id', async (c) => {
    await q(c.env, 'DELETE FROM contacts WHERE id = ? AND user_id = ?', c.req.param('id'), c.get('user').id).run();
    return c.json({ ok: true });
  })

  .get('/medical', async (c) => c.json(await loadProfile(c.env, c.get('user').id)))
  .put('/medical', async (c) => {
    const p = await body(c, S.medicalProfile);
    const id = c.get('user').id;
    await q(c.env, `INSERT INTO medical_profiles (user_id, data_enc, updated_at) VALUES (?,?,?)
                    ON CONFLICT (user_id) DO UPDATE SET data_enc = excluded.data_enc, updated_at = excluded.updated_at`, id, await seal(c.env, id, p), Date.now()).run();
    return c.json(p);
  })
  .get('/medical/access', async (c) => c.json(await all(c.env, 'SELECT id, viewer, reason, at FROM medical_access_log WHERE user_id = ? ORDER BY at DESC LIMIT 100', c.get('user').id)))

  .get('/export', async (c) => {
    const id = c.get('user').id;
    const rows = (table: string, cols = '*') => all(c.env, `SELECT ${cols} FROM ${table} WHERE user_id = ?`, id);
    const meds = await all(c.env, 'SELECT * FROM medications WHERE user_id = ?', id);
    return c.json({
      exportedAt: new Date().toISOString(),
      profile: userDto(c.get('user')), medicalProfile: await loadProfile(c.env, id),
      contacts: (await rows('contacts')).map(contactDto),
      checkinSchedules: await rows('checkin_schedules'), checkins: await rows('checkins'), sosEvents: await rows('sos_events'),
      alerts: await rows('alerts', 'contact_name, kind, ref_id, created_at, viewed_at, acknowledged_at, responding_at'),
      medications: await Promise.all(meds.map((m) => medicationDto(c.env, m))),
      doses: await Promise.all((await rows('doses')).map((d) => doseDto(c.env, d))),
      measurements: await Promise.all((await rows('measurements')).map((m) => measurementDto(c.env, m))),
      healthDevices: await rows('health_devices', 'id, model_id, name, hardware_id, connected, battery, last_sync_at, created_at'), events: await rows('events'), medicalAccess: await rows('medical_access_log'),
      signedInDevices: await rows('login_devices', 'name, platform, battery, battery_at, created_at, last_seen_at'),
      livePosition: await livePosition(c.env, id),
      photos: await Promise.all((await rows('photos', 'id, kind, ref_id, created_at')).map(async (p) => ({ ...p, jpeg: b64Large((await readPhoto(c.env, p.id, 'user_id = ?', id))!) }))),
    }, 200, { 'content-disposition': 'attachment; filename="medalert-export.json"' });
  });
