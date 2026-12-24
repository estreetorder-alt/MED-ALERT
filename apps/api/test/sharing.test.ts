import { afterEach, expect, it, vi } from 'vitest';
import { LIVE_ALWAYS } from '@medalert/shared';
import { tick } from '../src/engine';
import { withProviders } from '../src/providers';
import { db, env, ev, linkFor, MIN, person, request, signIn } from './helpers';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

/** Rose with Anna, who connected her app. Ben has no app. */
async function pair() {
  const rose = await person();
  const anna = await signIn('anna@example.com');
  await anna.call('POST', '/auth/heartbeat', { pushToken: `fcm:${'a'.repeat(40)}`, notificationsAllowed: true });
  await anna.call('POST', '/me/watching', { code: (await rose.call('POST', `/me/contacts/${rose.anna.id}/invite`)).json.code });
  const seen = async () => (await anna.call('GET', '/me/watching')).json[0];
  return { rose, app: anna, seen };
}
const at = (lat: number, over = {}) => ({ lat, lng: -73.9, accuracy: 12, at: Date.now(), ...over });
const jpeg = btoa(String.fromCharCode(0xff, 0xd8, 0xff, ...Array.from({ length: 200 }, (_, i) => i % 250)));

it('shows a live location only to the chosen contact, only while sharing', async () => {
  const { rose, seen } = await pair();
  expect((await rose.call('POST', '/sharing/position', at(40.1))).json).toEqual({ wanted: false });
  expect(await db('SELECT * FROM positions')).toEqual([]);
  // Ben has no app, so choosing him shares nothing.
  expect((await rose.call('PUT', '/sharing', { contactIds: [rose.anna.id, rose.ben.id], minutes: 60 })).json).toEqual({ sharing: 1 });
  expect((await rose.call('GET', '/me/home')).json.sharing.names).toEqual(['Anna']);
  expect((await rose.call('POST', '/sharing/position', at(40.2))).json).toEqual({ wanted: true });
  await rose.call('POST', '/sharing/position', at(39, { at: Date.now() - 5 * MIN }));
  expect(await seen()).toMatchObject({ name: 'Rose Miller', location: { lat: 40.2 }, battery: null });
  expect((await db('SELECT data_enc FROM positions'))[0].data_enc).not.toContain('40.2');
  expect((await db(`SELECT title FROM notifications WHERE kind = 'live_location'`)).map((n) => n.title)).toEqual(['Rose Miller is sharing their location with you']);

  await tick(env, Date.now() + 61 * MIN);
  expect(await db('SELECT * FROM positions')).toEqual([]);

  await rose.call('PUT', '/sharing', { contactIds: [rose.anna.id], minutes: null });
  await rose.call('POST', '/sharing/position', at(40.3));
  expect(await seen()).toMatchObject({ liveUntil: LIVE_ALWAYS, location: { lat: 40.3 } });
  await rose.call('PUT', '/sharing', { contactIds: [], minutes: null });
  expect(await seen()).toMatchObject({ liveUntil: null, location: null });
  expect(await db('SELECT * FROM positions')).toEqual([]);
  expect((await rose.call('GET', '/me/home')).json.sharing).toBeNull();
});

it('stops live sharing when the apps are disconnected, and never shares with a stranger', async () => {
  const { rose, app } = await pair();
  await rose.call('PUT', '/sharing', { contactIds: [rose.anna.id], minutes: null });
  await rose.call('POST', '/sharing/position', at(40.2));
  const eve = await signIn('eve@example.com');
  expect((await eve.call('PUT', '/sharing', { contactIds: [rose.anna.id], minutes: 60 })).json).toEqual({ sharing: 0 });
  expect((await eve.call('GET', '/me/watching')).json).toEqual([]);
  await app.call('DELETE', `/me/watching/${rose.anna.id}`);
  expect((await rose.call('POST', '/sharing/position', at(40.3))).json).toEqual({ wanted: false });
});

it('keeps the SOS location current from the background, unless location is off', async () => {
  const { rose } = await pair();
  const { id } = (await rose.call('POST', '/sos', { eventId: ev() })).json;
  expect((await rose.call('POST', '/sharing/position', at(41.5))).json).toEqual({ wanted: true });
  expect((await rose.call('GET', `/sos/${id}`)).json.location.lat).toBe(41.5);
  expect(await db('SELECT * FROM positions')).toEqual([]);
  await rose.call('PATCH', '/me', { shareLocationInSos: false });
  expect((await rose.call('POST', '/sharing/position', at(42))).json).toEqual({ wanted: false });
  expect((await rose.call('GET', `/sos/${id}`)).json.location.lat).toBe(41.5);
});

it('shares the battery level when allowed and warns once when it is low', async () => {
  const { rose, seen } = await pair();
  const beat = (battery: number, charging = false) => rose.call('POST', '/auth/heartbeat', { battery, charging });
  const warnings = async () => (await db(`SELECT title FROM notifications WHERE kind = 'battery_low'`)).length;
  await beat(10);
  expect(await warnings()).toBe(0);
  await beat(80);
  await rose.call('PUT', `/me/contacts/${rose.anna.id}`, { ...rose.anna, shareBattery: true });
  expect((await seen()).battery).toMatchObject({ level: 80, charging: false });
  await beat(12, true);
  expect(await warnings()).toBe(0);
  await beat(12); await beat(9); await beat(20); await beat(14);
  expect(await warnings()).toBe(1);
  await beat(90); await beat(11);
  expect(await warnings()).toBe(2);
});

it('keeps photos private and encrypted, and shows SOS photos to contacts while it is open', async () => {
  const { rose, app, seen } = await pair();
  expect((await rose.call('POST', '/photos', { kind: 'profile', jpeg: btoa('x'.repeat(200)) })).status).toBe(400);
  const first = (await rose.call('POST', '/photos', { kind: 'profile', jpeg })).json.id;
  const face = (await rose.call('POST', '/photos', { kind: 'profile', jpeg })).json.id;
  expect((await rose.call('GET', `/photos/${first}`)).status).toBe(404);
  expect((await rose.call('GET', '/me')).json.photoId).toBe(face);
  expect((await seen()).photoId).toBe(face);
  expect((await app.call('GET', `/photos/${face}`)).headers.get('content-type')).toBe('image/jpeg');
  expect((await (await signIn('eve@example.com')).call('GET', `/photos/${face}`)).status).toBe(404);

  const med = (await rose.call('POST', '/medications', { name: 'Aspirin', dose: '1', unit: 'tablet', instructions: '', times: ['09:00'], days: 127, timeZone: 'America/New_York', startDate: '2026-01-01', endDate: null })).json;
  const pill = (await rose.call('POST', '/photos', { kind: 'medication', refId: med.id, jpeg })).json.id;
  expect((await rose.call('GET', '/medications')).json[0].photoId).toBe(pill);
  expect((await app.call('GET', `/photos/${pill}`)).status).toBe(404);
  expect((await app.call('POST', '/photos', { kind: 'medication', refId: med.id, jpeg })).status).toBe(404);

  const { id } = (await rose.call('POST', '/sos', { eventId: ev() })).json;
  const shot = (await rose.call('POST', '/photos', { kind: 'sos', refId: id, jpeg })).json.id;
  expect((await rose.call('GET', `/sos/${id}`)).json.photos).toEqual([shot]);
  const link = await linkFor(rose.ben.id);
  const page = (await request('GET', link)).text;
  expect(page).toContain(`/photo/${shot}`);
  expect(page).toContain('http-equiv="refresh"');
  expect((await request('GET', `${link}/photo/${shot}`)).status).toBe(200);
  expect((await request('GET', `${link}/photo/${face}`)).status).toBe(200);
  expect((await request('GET', `${link}/photo/${pill}`)).status).toBe(404);
  const saved = (await rose.call('GET', '/me/export')).json.photos;
  expect(saved).toHaveLength(3);
  expect(saved[0].jpeg).toBe(jpeg);
  await rose.call('POST', `/sos/${id}/resolve`);
  expect((await request('GET', `${link}/photo/${shot}`)).status).toBe(404);
  expect((await rose.call('POST', '/photos', { kind: 'sos', refId: id, jpeg })).status).toBe(404);
  await rose.call('DELETE', `/medications/${med.id}`);
  await rose.call('DELETE', '/me?confirm=DELETE');
  expect(await db('SELECT * FROM photos')).toEqual([]);
});

it('sends to the Android app through a connected Firebase account', async () => {
  const { rose } = await pair();
  const boss = await signIn('boss@example.com');
  const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('pkcs8', keys.privateKey) as ArrayBuffer)))}\n-----END PRIVATE KEY-----\n`;
  const account = JSON.stringify({ type: 'service_account', project_id: 'med-alert-test', client_email: 'push@med-alert-test.iam.gserviceaccount.com', private_key: pem }, null, 2);
  const sent: any[] = [];
  vi.stubGlobal('fetch', async (url: string, init: any) => {
    if (url.includes('oauth2')) {
      const [h, p, s] = init.body.get('assertion').split('.');
      const raw = Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', keys.publicKey, raw, new TextEncoder().encode(`${h}.${p}`))).toBe(true);
      return Response.json({ access_token: 'tok', expires_in: 3600 });
    }
    sent.push({ url, ...JSON.parse(init.body).message });
    return Response.json({ name: 'ok' });
  });
  expect((await boss.call('POST', '/admin/providers/firebase', { fields: { account: '{"type":"other"}' } })).status).toBe(400);
  const made = await boss.call('POST', '/admin/providers/firebase', { fields: { account } });
  expect(made.status).toBe(200);
  expect(made.text).not.toContain('PRIVATE');
  const list = await boss.call('GET', '/admin/providers');
  expect(list.text).not.toContain('PRIVATE');
  expect(list.json.find((p: any) => p.kind === 'firebase').connected).toMatchObject({ hint: 'med-alert-test', active: true });

  const live = { ...await withProviders(env), ENVIRONMENT: 'production' };
  await request('POST', '/v1/sos', { token: rose.token, body: { eventId: ev() }, env: live });
  const mine = sent.find((m) => m.data.title.startsWith('SOS'));
  expect(mine).toMatchObject({ url: 'https://fcm.googleapis.com/v1/projects/med-alert-test/messages:send', token: 'a'.repeat(40), android: { priority: 'HIGH' }, data: { channelId: 'urgent' } });
});
