import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tick } from '../src/engine';
import { db, env, ev, linkFor, MIN, person, request } from './helpers';

const START = Date.parse('2026-12-23T14:00:00Z'); // 09:00 in New York
beforeEach(() => vi.useFakeTimers({ now: START - 60 * MIN * 3, toFake: ['Date'] }));
afterEach(() => vi.useRealTimers());

/** Run the minute-by-minute cron up to a time, as production does. */
let clock = 0;
async function runTo(minutes: number) {
  for (; clock <= minutes; clock++) {
    vi.setSystemTime(START + clock * MIN);
    await tick(env, START + clock * MIN);
  }
}
beforeEach(() => { clock = 0; });

const SCHEDULE = { label: 'Morning', time: '09:00', days: 127, timeZone: 'America/New_York', reminderCount: 3, reminderIntervalMin: 15, snoozeMin: 20, maxSnoozes: 2, contactIntervalMin: 10 };
async function setup() {
  const rose = await person();
  const schedule = (await rose.call('POST', '/checkins/schedules', SCHEDULE)).json;
  const answer = (action: string, extra = {}) => rose.call('POST', '/checkins/respond', { eventId: ev(), action, scheduleId: schedule.id, ...extra });
  const checkin = async () => (await rose.call('GET', '/checkins/history')).json[0];
  const told = async () => (await db(`SELECT c.name, n.kind, n.channel FROM notifications n JOIN alerts a ON a.id = n.alert_id JOIN contacts c ON c.id = a.contact_id ORDER BY n.created_at, n.rowid`)).map((r) => `${r.name}:${r.kind}:${r.channel}`);
  return { rose, schedule, answer, checkin, told };
}

describe('daily check-in', () => {
  it('confirms, and does it only once when two devices answer together', async () => {
    const { schedule, answer, checkin, told } = await setup();
    expect(schedule.nextRunAt).toBe(START);
    await runTo(2);
    expect(await checkin()).toMatchObject({ status: 'pending', remindersSent: 1 });
    const results = await Promise.all([answer('okay'), answer('okay'), answer('okay')]);
    expect(results.filter((r) => r.json.accepted)).toHaveLength(1);
    expect(results.every((r) => r.json.checkin.status === 'confirmed')).toBe(true);
    expect(await db(`SELECT * FROM events WHERE type = 'CHECK_IN_CONFIRMED'`)).toHaveLength(1);
    await runTo(120);
    expect(await told()).toEqual([]);
    expect((await db(`SELECT COUNT(*) AS n FROM notifications WHERE kind = 'checkin_reminder'`))[0]!.n).toBe(1);
  });

  it('sends three reminders, then alerts contacts one at a time in order', async () => {
    const { rose, checkin, told } = await setup();
    await runTo(44);
    expect(await checkin()).toMatchObject({ status: 'pending', remindersSent: 3 });
    expect(await told()).toEqual([]);
    await runTo(45);
    expect(await checkin()).toMatchObject({ status: 'missed', missReason: 'no_response' });
    expect(await told()).toEqual(['Anna:missed_checkin:sms', 'Anna:missed_checkin:email']);
    const text = (await db(`SELECT body FROM notifications WHERE kind = 'missed_checkin'`))[0]!.body;
    expect(text).toContain('does not mean there is an emergency');
    await runTo(55);
    expect(await told()).toContain('Ben:missed_checkin:sms');
    await runTo(120);
    expect(await told()).toHaveLength(3);
    expect((await rose.call('GET', '/sos')).json).toEqual([]); // a miss is not an SOS
  });

  it('stops at the first contact who answers', async () => {
    const { rose, told } = await setup();
    await runTo(45);
    expect((await request('POST', `${await linkFor(rose.anna.id)}/acknowledge`)).status).toBe(303);
    await runTo(90);
    expect((await told()).some((t) => t.startsWith('Ben'))).toBe(false);
  });

  it('follows the order the person chose', async () => {
    const { rose, told } = await setup();
    await rose.call('POST', '/me/contacts/order', { ids: [rose.ben.id, rose.anna.id] });
    await runTo(45);
    expect(await told()).toEqual(['Ben:missed_checkin:sms']);
  });

  it('tells contacts when the person answers late', async () => {
    const { answer, told } = await setup();
    await runTo(46);
    expect((await answer('okay')).json.checkin.status).toBe('confirmed_late');
    expect((await told()).slice(2)).toEqual(['Anna:checkin_clear:sms', 'Anna:checkin_clear:email']);
    await runTo(90);
    expect((await told()).some((t) => t.startsWith('Ben'))).toBe(false);
  });

  it('snooze delays, reminds again, still escalates, and is limited', async () => {
    const { answer, checkin, told } = await setup();
    await runTo(31); // third reminder is out
    expect((await answer('snooze')).json).toMatchObject({ accepted: true, checkin: { status: 'pending', snoozeCount: 1 } });
    await runTo(50);
    expect(await checkin()).toMatchObject({ status: 'pending' });
    await runTo(52);
    expect(await checkin()).toMatchObject({ status: 'pending', remindersSent: 3 });
    expect((await answer('snooze')).json.accepted).toBe(true);
    expect((await answer('snooze')).json).toMatchObject({ accepted: false, checkin: { canSnooze: false } });
    await runTo(90);
    expect(await checkin()).toMatchObject({ status: 'missed' });
    expect(await told()).toContain('Anna:missed_checkin:sms');
  });

  it('a repeated snooze request counts once', async () => {
    const { answer } = await setup();
    await runTo(1);
    const eventId = ev();
    await answer('snooze', { eventId });
    expect((await answer('snooze', { eventId })).json.checkin.snoozeCount).toBe(1);
  });

  it('accepts an answer before the server has caught up, and slightly early', async () => {
    const { answer, checkin, told } = await setup();
    vi.setSystemTime(START - 90 * MIN);
    expect((await answer('okay')).json.accepted).toBe(true);
    await runTo(120);
    expect(await checkin()).toMatchObject({ status: 'confirmed' });
    expect(await told()).toEqual([]);
  });

  it('an offline answer from yesterday does not confirm today', async () => {
    const { answer, checkin } = await setup();
    await runTo(46);
    clock = 1440;
    await runTo(1441);
    await answer('okay', { occurredAt: START + 50 * MIN });
    expect(await checkin()).toMatchObject({ status: 'pending', scheduledFor: START + 1440 * MIN });
  });

  it('explains silence when notifications are off or cannot be delivered', async () => {
    const { rose, checkin } = await setup();
    await rose.call('POST', '/auth/heartbeat', { notificationsAllowed: false });
    await runTo(45);
    expect((await checkin()).missReason).toBe('notifications_off');
  });

  it('does not ring twice when the phone sets its own alarms', async () => {
    const { rose } = await setup();
    await rose.call('POST', '/auth/heartbeat', { localRemindersUntil: START + 5 * MIN });
    const pushes = async () => (await db(`SELECT COUNT(*) AS n FROM notifications WHERE kind = 'checkin_reminder' AND channel = 'push'`))[0]!.n;
    await runTo(1);
    expect(await pushes()).toBe(0);
    await runTo(16);
    expect(await pushes()).toBe(1);
  });

  it('device activity never counts as a confirmation', async () => {
    const { rose, checkin } = await setup();
    await runTo(1);
    const d = (await rose.call('POST', '/devices', { modelId: 'ble-hr', name: 'Heart strap' })).json;
    await rose.call('POST', `/devices/${d.id}/events`, { eventId: ev(), type: 'HEALTH_MEASUREMENT_RECEIVED', reading: { type: 'heart_rate', values: { value: 70 }, unit: 'bpm', measuredAt: null } });
    expect(await checkin()).toMatchObject({ status: 'pending' });
    expect((await rose.call('POST', `/devices/${d.id}/events`, { eventId: ev(), type: 'CHECK_IN_CONFIRMED' })).status).toBe(400);
  });

  it('turning a check-in off stops the one in progress', async () => {
    const { rose, schedule, checkin, told } = await setup();
    await runTo(1);
    await rose.call('PUT', `/checkins/schedules/${schedule.id}`, { ...SCHEDULE, active: false });
    await runTo(120);
    expect(await checkin()).toMatchObject({ status: 'cancelled' });
    expect(await told()).toEqual([]);
  });
});

describe('SOS', () => {
  it('"I need help" on a check-in opens an SOS at once', async () => {
    const { answer, told } = await setup();
    await runTo(1);
    const r = (await answer('help')).json;
    expect(r.checkin.status).toBe('help_requested');
    expect(r.sosId).toBeTruthy();
    expect(await told()).toEqual(['Anna:sos:sms', 'Anna:sos:email', 'Ben:sos:sms']);
  });

  it('alerts every contact immediately and runs through to resolved', async () => {
    const rose = await person();
    const now = Date.now();
    const s = (await rose.call('POST', '/sos', { eventId: ev(), location: { lat: 40.7, lng: -74, accuracy: 12, at: now } })).json;
    expect(s).toMatchObject({ status: 'sent', trigger: 'manual', location: { current: true } });
    expect(s.recipients.map((r: any) => r.contactName)).toEqual(['Anna', 'Ben']);
    const link = await linkFor(rose.anna.id);
    const status = async () => (await rose.call('GET', `/sos/${s.id}`)).json.status;

    expect((await request('GET', link)).text).toContain('Rose Miller asked for help');
    expect(await status()).toBe('sent'); // opening by a link scanner is not a view
    await request('POST', `${link}/viewed`);
    expect(await status()).toBe('viewed');
    await request('POST', `${link}/acknowledge`);
    expect(await status()).toBe('acknowledged');
    await request('POST', `${link}/responding`);
    expect(await status()).toBe('responding');
    expect((await request('GET', await linkFor(rose.ben.id))).text).toContain('Anna said they are responding');
    await rose.call('POST', `/sos/${s.id}/resolve`);
    expect(await status()).toBe('resolved');
    expect((await request('GET', link)).text).not.toContain('google.com/maps');
  });

  it('joins a second press to the open SOS and ignores a repeated request', async () => {
    const rose = await person();
    const eventId = ev();
    const [a, b, d] = await Promise.all([rose.call('POST', '/sos', { eventId }), rose.call('POST', '/sos', { eventId }), rose.call('POST', '/sos', { eventId: ev() })]);
    expect(new Set([a!.json.id, b!.json.id, d!.json.id]).size).toBe(1);
    expect(await db(`SELECT * FROM notifications WHERE kind = 'sos'`)).toHaveLength(3);
    await rose.call('POST', `/sos/${a!.json.id}/resolve`);
    expect((await rose.call('POST', '/sos', { eventId })).json).toMatchObject({ id: a!.json.id, status: 'resolved' });
    expect((await rose.call('POST', '/sos', { eventId: ev() })).json.id).not.toBe(a!.json.id);
  });

  it('cancelling tells the contacts it was an accident', async () => {
    const rose = await person();
    const s = (await rose.call('POST', '/sos', { eventId: ev() })).json;
    expect((await rose.call('POST', `/sos/${s.id}/cancel`)).json.status).toBe('cancelled');
    const closing = await db(`SELECT body FROM notifications WHERE kind = 'sos_closed'`);
    expect(closing).toHaveLength(3);
    expect(closing[0]!.body).toContain('by accident');
  });

  it('labels an old location as last known and respects the privacy switch', async () => {
    const rose = await person();
    const s = (await rose.call('POST', '/sos', { eventId: ev(), location: { lat: 40.7, lng: -74, accuracy: null, at: Date.now() } })).json;
    vi.setSystemTime(Date.now() + 10 * MIN);
    expect((await rose.call('GET', `/sos/${s.id}`)).json.location.current).toBe(false);
    const html = (await request('GET', await linkFor(rose.anna.id))).text;
    expect(html).toContain('Last known location');
    expect(html).toContain('10 minutes ago');
    await rose.call('PATCH', '/me', { shareLocationInSos: false });
    expect((await request('GET', await linkFor(rose.anna.id))).text).not.toContain('maps');
    expect((await rose.call('POST', `/sos/${s.id}/location`, { lat: 1, lng: 1, accuracy: 1, at: Date.now() })).status).toBe(403);
  });

  it('repeats to silent contacts until somebody is responding', async () => {
    const rose = await person();
    const t0 = Date.now();
    await rose.call('POST', '/sos', { eventId: ev() });
    await request('POST', `${await linkFor(rose.anna.id)}/acknowledge`);
    const count = async () => (await db(`SELECT COUNT(*) AS n FROM notifications WHERE kind = 'sos'`))[0]!.n;
    await tick(env, t0 + 6 * MIN);
    expect(await count()).toBe(4); // Ben again, not Anna
    await request('POST', `${await linkFor(rose.anna.id)}/responding`);
    await tick(env, t0 + 12 * MIN);
    await tick(env, t0 + 20 * MIN);
    expect(await count()).toBe(4);
  });

  it('shows medical information only to chosen contacts, and records it', async () => {
    const rose = await person();
    await rose.call('PUT', '/me/medical', { fullName: 'Rose', dateOfBirth: '', bloodGroup: '', allergies: 'Penicillin', conditions: '', doctorName: '', doctorPhone: '', emergencyInstructions: '<b>x</b>' });
    const s = (await rose.call('POST', '/sos', { eventId: ev() })).json;
    const [anna, ben] = [await linkFor(rose.anna.id), await linkFor(rose.ben.id)];
    expect((await request('GET', anna)).text).not.toContain('Penicillin');
    const shown = await request('POST', `${anna}/medical`);
    expect(shown.text).toContain('Penicillin');
    expect(shown.text).not.toContain('<b>x</b>');
    expect((await request('POST', `${ben}/medical`)).status).toBe(404);
    expect((await rose.call('GET', '/me/medical/access')).json).toMatchObject([{ viewer: 'Anna' }]);
    await rose.call('POST', `/sos/${s.id}/resolve`);
    expect((await request('POST', `${anna}/medical`)).status).toBe(404);
  });

  it('is honest when messaging is not set up', async () => {
    const rose = await person();
    const r = await request('POST', '/v1/sos', { token: rose.token, body: { eventId: ev() }, env: { ENVIRONMENT: 'production' } });
    expect(r.json.status).toBe('created');
    expect(r.json.recipients[0]).toMatchObject({ status: 'failed', problem: 'Messaging is not set up' });
  });

  it('retries a failed text and records carrier delivery only from a signed callback', async () => {
    const rose = await person();
    const live = { ENVIRONMENT: 'production', TWILIO_ACCOUNT_SID: 'AC1', TWILIO_AUTH_TOKEN: 'secret', TWILIO_FROM: '+12125550000' };
    let up = false;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (u) =>
      String(u).includes('twilio') ? (up ? Response.json({ sid: 'SM1' }, { status: 201 }) : new Response('busy', { status: 503 })) : Response.json({ data: {} }));
    const t0 = Date.now();
    await rose.call('DELETE', `/me/contacts/${rose.ben.id}`);
    const s = (await request('POST', '/v1/sos', { token: rose.token, body: { eventId: ev() }, env: live })).json;
    expect(s.status).toBe('created');
    up = true;
    await tick({ ...env, ...live }, t0 + 2 * MIN);
    expect((await rose.call('GET', `/sos/${s.id}`)).json.status).toBe('sent');
    fetchMock.mockRestore();
    const form = 'MessageSid=SM1&MessageStatus=delivered';
    expect((await request('POST', '/hooks/twilio', { body: form, env: live, headers: { 'x-twilio-signature': 'bad' } })).status).toBe(403);
    const { hmac } = await import('../src/crypto');
    const sig = await hmac('secret', 'https://api.test/hooks/twilioMessageSidSM1MessageStatusdelivered', 'SHA-1');
    expect((await request('POST', '/hooks/twilio', { body: form, env: live, headers: { 'x-twilio-signature': sig } })).status).toBe(204);
    expect((await rose.call('GET', `/sos/${s.id}`)).json.status).toBe('delivered');
  });
});

describe('medication', () => {
  const MED = { name: 'Lisinopril', dose: '10', unit: 'mg', times: ['09:00'], days: 127, timeZone: 'America/New_York', startDate: '2026-12-01', endDate: '2026-12-23' };
  it('reminds without naming the medicine, records one dose, and stops at the end date', async () => {
    const rose = await person();
    const m = (await rose.call('POST', '/medications', MED)).json;
    await runTo(1);
    const n = (await db(`SELECT title, body FROM notifications WHERE kind = 'medication_reminder'`))[0]!;
    expect(n.title + n.body).not.toContain('Lisinopril');
    const taken = () => rose.call('POST', '/medications/respond', { eventId: ev(), action: 'taken', medicationId: m.id, time: '09:00' });
    const both = await Promise.all([taken(), taken()]);
    expect(both.filter((r) => r.json.accepted)).toHaveLength(1);
    expect((await rose.call('GET', '/medications/history')).json).toMatchObject([{ name: 'Lisinopril', status: 'taken' }]);
    expect((await db('SELECT next_run_at FROM medication_times'))[0]!.next_run_at).toBeNull();
  });
  it('is missed, never assumed taken, when nobody answers', async () => {
    const rose = await person();
    await rose.call('POST', '/medications', { ...MED, allowSkip: false });
    await runTo(89);
    const [d] = (await rose.call('GET', '/medications/history')).json;
    expect(d.status).toBe('pending');
    expect((await rose.call('POST', '/medications/respond', { eventId: ev(), action: 'skip', doseId: d.id })).status).toBe(400);
    await runTo(91);
    expect((await rose.call('GET', '/medications/history')).json[0].status).toBe('missed');
    expect((await rose.call('POST', '/medications/respond', { eventId: ev(), action: 'taken', doseId: d.id })).json.dose.status).toBe('taken');
  });
  it('"remind me later" keeps it pending', async () => {
    const rose = await person();
    await rose.call('POST', '/medications', MED);
    await runTo(1);
    const [d] = (await rose.call('GET', '/medications/history')).json;
    expect((await rose.call('POST', '/medications/respond', { eventId: ev(), action: 'later', doseId: d.id })).json).toMatchObject({ accepted: true, dose: { status: 'pending' } });
    await runTo(17);
    expect((await db(`SELECT COUNT(*) AS n FROM notifications WHERE kind = 'medication_reminder'`))[0]!.n).toBe(2);
  });
});

describe('devices, readings and circle', () => {
  it('stores a synced reading once, with its unit, and rejects a missing unit', async () => {
    const rose = await person();
    const d = (await rose.call('POST', '/devices', { modelId: 'ble-bp', name: 'Arm cuff', hardwareId: 'AA:BB' })).json;
    const e = { eventId: ev(), type: 'HEALTH_MEASUREMENT_RECEIVED', reading: { type: 'blood_pressure', values: { systolic: 121, diastolic: 79 }, unit: 'mmHg', measuredAt: Date.now() - MIN } };
    expect((await rose.call('POST', `/devices/${d.id}/events`, e)).json.accepted).toBe(true);
    expect((await rose.call('POST', `/devices/${d.id}/events`, e)).json.accepted).toBe(false);
    expect((await rose.call('GET', '/measurements')).json).toMatchObject([{ values: { systolic: 121, diastolic: 79 }, unit: 'mmHg', source: 'Arm cuff' }]);
    expect((await rose.call('POST', `/devices/${d.id}/events`, { ...e, eventId: ev(), reading: { ...e.reading, unit: '' } })).status).toBe(400);
    expect((await rose.call('POST', '/devices', { modelId: 'unknown', name: 'Ring' })).status).toBe(404);
  });
  it('a fall event starts an SOS labelled as a fall', async () => {
    const rose = await person();
    const d = (await rose.call('POST', '/devices', { modelId: 'apple-watch', name: 'Watch' })).json;
    const r = (await rose.call('POST', `/devices/${d.id}/events`, { eventId: ev(), type: 'FALL_DETECTED' })).json;
    expect((await rose.call('GET', `/sos/${r.sosId}`)).json.trigger).toBe('fall');
    expect((await request('GET', await linkFor(rose.anna.id))).text).toContain('possible fall');
  });
  it('nearby is opt-in, approximate, blockable, and never touches contacts', async () => {
    const a = await person('a@example.com');
    const b = await person('b@example.com');
    await a.call('PATCH', '/me', { username: 'rose' });
    await b.call('PATCH', '/me', { username: 'bill' });
    expect((await a.call('GET', '/circle/nearby')).status).toBe(403);
    await a.call('PUT', '/circle/discovery', { discoverable: true, lat: 40.71234, lng: -74.00567 });
    expect((await a.call('GET', '/circle/nearby')).json).toEqual([]);
    await b.call('PUT', '/circle/discovery', { discoverable: true, lat: 40.7199, lng: -74.01 });
    const near = await a.call('GET', '/circle/nearby');
    expect(near.json).toMatchObject([{ username: 'bill', distance: 'In your area' }]);
    expect(near.text).not.toMatch(/40\.|lat|email|phone/);
    expect((await db('SELECT cell_lat FROM circle_settings LIMIT 1'))[0]!.cell_lat).toBe(407);
    await a.call('POST', `/circle/${b.id}/connect`, {});
    expect((await a.call('POST', `/circle/${b.id}/accept`, {})).status).toBe(404); // cannot accept your own request
    await b.call('POST', `/circle/${a.id}/accept`, {});
    expect((await a.call('GET', '/circle')).json.people).toMatchObject([{ state: 'connected' }]);
    expect((await a.call('GET', '/me/contacts')).json).toHaveLength(2);
    await b.call('POST', `/circle/${a.id}/block`, {});
    await a.call('POST', `/circle/${b.id}/remove`, {});
    await a.call('POST', `/circle/${b.id}/connect`, {});
    expect((await b.call('GET', '/circle')).json.people).toEqual([]);
    expect((await a.call('GET', '/circle/search?username=bill')).json).toEqual([]);
    await b.call('PUT', '/circle/discovery', { discoverable: false });
    expect((await db('SELECT cell_lat FROM circle_settings WHERE discoverable = 0'))[0]!.cell_lat).toBeNull();
  });
});

it('home answers with everything the first screen needs', async () => {
  const { rose } = await setup();
  await runTo(1);
  const h = (await rose.call('GET', '/me/home')).json;
  expect(h).toMatchObject({ sosContacts: 2, reachableSosContacts: 2, openCheckins: [{ status: 'pending', canSnooze: true }], notices: [] });
  expect(h.nextCheckin.at).toBe(START + 1440 * MIN);
});

it('changing time zone moves the check-in to the same wall-clock time', async () => {
  const { rose } = await setup();
  await rose.call('PATCH', '/me', { timeZone: 'America/Los_Angeles' });
  expect((await rose.call('GET', '/checkins/schedules')).json[0].nextRunAt).toBe(START + 180 * MIN);
});
