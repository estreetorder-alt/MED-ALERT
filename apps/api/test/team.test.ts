import { afterEach, expect, it, vi } from 'vitest';
import { timesBetween } from '@medalert/shared';
import { b64url, unb64url } from '../src/crypto';
import { converse, message } from '../src/smtp';
import { encrypt, parseSubscription, publicKey } from '../src/webpush';
import { tick } from '../src/engine';
import { withProviders } from '../src/providers';
import { db, env, ev, MIN, person, request, signIn } from './helpers';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const DEVICE = { installId: 'install-1', deviceName: 'Phone', platform: 'web' };
const LIVE = { ENVIRONMENT: 'production', TEST_CODE: '48201937' };
const post = (path: string, body: object, e = {}, token?: string) => request('POST', `/v1${path}`, { body, env: e, token });
const signUp = (email: string, over = {}, e = LIVE) => post('/auth/sign-up', { email, password: 'blue river stone', name: 'Tess Hall', ...DEVICE, ...over }, e);
const call = (token: string) => (method: string, path: string, body?: unknown) => request(method, `/v1${path}`, { token, body });

const web = (over = {}) => JSON.stringify({ endpoint: 'https://web.push.apple.com/abc', keys: { p256dh: b64url(new Uint8Array(65).fill(4)), auth: b64url(new Uint8Array(16)) }, ...over });

it('signs up and in with a password, and slows down guessing', async () => {
  const made = await signUp('Tess@example.com');
  expect(made.status).toBe(201);
  expect(made.json).toMatchObject({ isNew: false, hasPassword: true });
  expect((await signUp('tess@example.com', { password: 'another good one' })).status).toBe(409);
  expect((await signUp('weak@example.com', { password: 'password1' })).status).toBe(400);
  const enter = (password: string, email = 'tess@example.com') => post('/auth/sign-in', { email, password, ...DEVICE }, LIVE);
  expect((await enter('blue river stone')).json.token).toBeTruthy();
  const wrong = await enter('blue river stones');
  expect(wrong.status).toBe(401);
  expect((await enter('x', 'nobody@example.com')).json).toEqual(wrong.json);
  for (let i = 0; i < 8; i++) await enter('guess');
  expect((await enter('blue river stone')).status).toBe(429);
  expect((await db('SELECT password_hash FROM users'))[0]!.password_hash).not.toContain('blue');
});

it('ends a session after 12 hours without "remember me"', async () => {
  await signUp('tess@example.com', { remember: false });
  await signUp('tom@example.com');
  const hours = (await db('SELECT u.email, (s.expires_at - s.created_at) / 3600000 AS h FROM sessions s JOIN users u ON u.id = s.user_id ORDER BY u.email')).map((r) => r.h);
  expect(hours).toEqual([12, 90 * 24]);
});

it('gives the administrator role only to someone with the administrator code', async () => {
  expect((await signUp('boss@example.com')).json.error.code).toBe('use_code');
  expect((await post('/auth/code', { destination: 'tess@example.com' }, LIVE)).status).toBe(400);
  expect((await post('/auth/code', { destination: 'boss@example.com' }, { ...LIVE, TEST_CODE: '1234' })).status).toBe(400);
  expect((await post('/auth/code', { destination: 'boss@example.com' }, LIVE)).json).toEqual({ sent: true, fixedCode: true });
  expect((await post('/auth/verify', { destination: 'boss@example.com', code: '00000000', ...DEVICE }, LIVE)).status).toBe(400);
  const { token } = (await post('/auth/verify', { destination: 'boss@example.com', code: '48201937', ...DEVICE }, LIVE)).json;
  const boss = call(token);
  expect((await boss('GET', '/me')).json.role).toBe('admin');
  // A fresh code sign-in may set a password; after that the old one is needed.
  expect((await boss('PUT', '/auth/password', { password: 'green river stone' })).status).toBe(200);
  expect((await boss('PUT', '/auth/password', { password: 'other river stone' })).status).toBe(400);
  expect((await boss('PUT', '/auth/password', { password: 'other river stone', current: 'green river stone' })).status).toBe(200);
  expect((await post('/auth/sign-in', { email: 'boss@example.com', password: 'other river stone', ...DEVICE }, LIVE)).json.token).toBeTruthy();
});

it('lets an administrator give a one-time reset code, but never for staff', async () => {
  const { token } = (await signUp('tess@example.com')).json;
  const boss = await signIn('boss@example.com');
  const id = (await call(token)('GET', '/me')).json.id;
  expect((await call(token)('POST', `/admin/users/${id}/reset-code`)).status).toBe(403);
  const { code } = (await boss.call('POST', `/admin/users/${id}/reset-code`)).json;
  expect(code).toMatch(/^\d{8}$/);
  const inside = (await post('/auth/verify', { destination: 'tess@example.com', code, ...DEVICE, installId: 'install-2' }, LIVE)).json;
  expect((await call(inside.token)('PUT', '/auth/password', { password: 'brand new secret' })).status).toBe(200);
  expect((await call(token)('GET', '/me')).status).toBe(401);
  const me = (await boss.call('GET', '/me')).json.id;
  expect((await boss.call('POST', `/admin/users/${me}/reset-code`)).status).toBe(400);
});

it('changes the daily plan and keeps history', async () => {
  const rose = await person();
  const plan = (times: string[], more = {}) => rose.call('PUT', '/checkins/plan', { times, days: 127, timeZone: 'America/New_York', ...more });
  const first = (await plan(['09:00', '14:00', '20:00'])).json;
  expect(first.map((s: any) => [s.label, s.time])).toEqual([['Morning', '09:00'], ['Afternoon', '14:00'], ['Evening', '20:00']]);
  await db(`INSERT INTO checkins (id, user_id, schedule_id, scheduled_for, status, next_action_at) VALUES ('open', ?, ?, ?, 'pending', 1), ('old', ?, ?, 5, 'confirmed', NULL)`,
    rose.id, first[1].id, Date.now(), rose.id, first[1].id);
  const hourly = (await plan(timesBetween('08:00', '20:00', 1), { reminderIntervalMin: 10 })).json;
  expect(hourly).toHaveLength(13);
  expect(hourly.find((s: any) => s.time === '09:00').id).toBe(first[0].id);
  expect(hourly.every((s: any) => s.reminderIntervalMin === 10 && s.nextRunAt > Date.now())).toBe(true);
  const one = (await plan(['09:00'])).json;
  expect(one).toHaveLength(1);
  const history = (await rose.call('GET', '/checkins/history')).json;
  expect(history.find((h: any) => h.id === 'open').status).toBe('cancelled');
  expect(history.find((h: any) => h.id === 'old').status).toBe('confirmed');
  expect((await plan([])).status).toBe(400);
  expect((await plan(Array.from({ length: 25 }, (_, i) => `10:${10 + i}`))).status).toBe(400);
});

it('answers older open questions together, but never later ones', async () => {
  const rose = await person();
  const [a, b, c] = (await rose.call('PUT', '/checkins/plan', { times: ['09:00', '10:00', '11:00'], days: 127, timeZone: 'America/New_York' })).json;
  const now = Date.now();
  await db(`INSERT INTO checkins (id, user_id, schedule_id, scheduled_for, status, next_action_at) VALUES ('a', ?, ?, ?, 'missed', NULL), ('b', ?, ?, ?, 'pending', ?), ('c', ?, ?, ?, 'pending', ?)`,
    rose.id, a.id, now - 90 * MIN, rose.id, b.id, now - 30 * MIN, now, rose.id, c.id, now - 5 * MIN, now);
  await rose.call('POST', '/checkins/respond', { eventId: ev(), action: 'okay', checkinId: 'b', occurredAt: now - 20 * MIN });
  expect(await db('SELECT id, status FROM checkins ORDER BY id')).toEqual([{ id: 'a', status: 'confirmed_late' }, { id: 'b', status: 'confirmed' }, { id: 'c', status: 'pending' }]);
});

it('connects a contact who has the app, with both sides agreeing', async () => {
  const rose = await person();
  const anna = await signIn('anna@example.com');
  await anna.call('PATCH', '/me', { name: 'Anna Miller' });
  const eve = await signIn('eve@example.com');
  expect((await eve.call('POST', `/me/contacts/${rose.anna.id}/invite`)).status).toBe(404);
  const { code } = (await rose.call('POST', `/me/contacts/${rose.anna.id}/invite`)).json;
  expect((await rose.call('POST', '/me/watching', { code })).status).toBe(400);
  expect((await eve.call('POST', '/me/watching', { code: 'AAAA-AAAA' })).status).toBe(404);
  expect((await anna.call('POST', '/me/watching', { code: code.toLowerCase() })).json).toEqual({ name: 'Rose Miller' });
  expect((await eve.call('POST', '/me/watching', { code })).status).toBe(404);
  expect((await rose.call('GET', '/me/contacts')).json[0].appConnected).toBe(true);

  // Not told by the phone yet: say so instead of claiming it was sent.
  const quiet = await request('POST', '/v1/sos', { token: rose.token, body: { eventId: ev() }, env: { ENVIRONMENT: 'production' } });
  expect(quiet.json.recipients[0]).toMatchObject({ status: 'created', problem: 'They will see it when they open the app' });
  const seen = (await anna.call('GET', '/me/home')).json.alertsForMe;
  expect(seen).toMatchObject([{ name: 'Rose Miller', kind: 'sos', responding: false }]);
  expect((await request('GET', new URL(seen[0].url).pathname)).text).toContain('Rose Miller asked for help');
  await rose.call('POST', `/sos/${quiet.json.id}/cancel`);
  expect((await anna.call('GET', '/me/home')).json.alertsForMe).toEqual([]);

  // With notifications on, even when her own reminders are switched off.
  expect((await anna.call('POST', '/auth/heartbeat', { pushToken: web(), notificationsAllowed: true })).status).toBe(200);
  await anna.call('PATCH', '/me', { pushEnabled: false });
  expect((await rose.call('GET', '/me/home')).json.reachableSosContacts).toBeGreaterThan(0);
  expect((await rose.call('POST', `/me/contacts/${rose.anna.id}/test`)).json.sent).toContain('push');
  const loud = (await rose.call('POST', '/sos', { eventId: ev() })).json;
  expect((await db(`SELECT target FROM notifications WHERE ref_id = ? AND channel = 'push'`, loud.id))[0]!.target).toBe(web());

  const watching = (await anna.call('GET', '/me/watching')).json;
  await eve.call('DELETE', `/me/watching/${watching[0].id}`);
  expect((await anna.call('GET', '/me/watching')).json).toHaveLength(1);
  await anna.call('DELETE', `/me/watching/${watching[0].id}`);
  expect((await rose.call('GET', '/me/contacts')).json[0].appConnected).toBe(false);
});

it('only accepts real push services', async () => {
  expect(parseSubscription(web())).toBeTruthy();
  for (const endpoint of ['https://evil.example.com/x', 'http://web.push.apple.com/x', 'https://web.push.apple.com.evil.com/x', 'https://127.0.0.1/', 'https://web.push.apple.com:8443/x']) {
    expect(parseSubscription(web({ endpoint }))).toBeNull();
  }
  const rose = await person();
  expect((await rose.call('POST', '/auth/heartbeat', { pushToken: web({ endpoint: 'https://evil.example.com/x' }) })).status).toBe(400);
});

it('encrypts browser reminders exactly as in the RFC 8291 example', async () => {
  const pub = unb64url('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = {
    publicKey: await crypto.subtle.importKey('raw', pub, curve, true, []),
    privateKey: await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33)), d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, curve, false, ['deriveBits']),
  } as CryptoKeyPair;
  const s = { endpoint: '', keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' } };
  const out = await encrypt(s, 'When I grow up, I want to be a watermelon', unb64url('DGv6ra1nlYgDCS1FRnbzlw'), pair);
  expect(b64url(out)).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

it('sends a signed browser reminder and forgets a browser that is gone', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const VAPID_KEY = JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey));
  expect((await request('GET', '/v1/push-key', { env: { VAPID_KEY } })).json.key).toBe(publicKey(VAPID_KEY));
  const real = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const p256dh = b64url(new Uint8Array(await crypto.subtle.exportKey('raw', real.publicKey) as ArrayBuffer));
  const rose = await person();
  await rose.call('POST', '/auth/heartbeat', { pushToken: web({ keys: { p256dh, auth: b64url(new Uint8Array(16)) } }), notificationsAllowed: true });
  const [s] = (await rose.call('PUT', '/checkins/plan', { times: ['09:00'], days: 127, timeZone: 'America/New_York' })).json;
  const sent: Request[] = [];
  let status = 201;
  vi.stubGlobal('fetch', async (url: string, init: any) => { sent.push(new Request(url, init)); return new Response(null, { status }); });
  const live = { ...env, ENVIRONMENT: 'production', VAPID_KEY };
  await tick(live, s.nextRunAt);
  expect(sent[0]!.url).toBe('https://web.push.apple.com/abc');
  const [, jwt] = /^vapid t=([^,]+), k=/.exec(sent[0]!.headers.get('authorization')!)!;
  const [h, c, sig] = jwt!.split('.');
  expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pair.publicKey, unb64url(sig!), new TextEncoder().encode(`${h}.${c}`))).toBe(true);
  expect(JSON.parse(new TextDecoder().decode(unb64url(c!))).aud).toBe('https://web.push.apple.com');
  status = 410;
  await tick(live, s.nextRunAt + 15 * MIN);
  expect((await db('SELECT push_token FROM login_devices WHERE user_id = ?', rose.id))[0]!.push_token).toBeNull();
});

/** A stand-in mail server that answers each line. */
function mailServer(answers: Record<string, string>) {
  const lines: string[] = [];
  let push!: (s: string) => void;
  const readable = new ReadableStream<Uint8Array>({ start(c) { push = (s) => c.enqueue(new TextEncoder().encode(s)); push('220 hi\r\n'); } });
  let data = false;
  const writable = new WritableStream<Uint8Array>({ write(chunk) {
    const text = new TextDecoder().decode(chunk);
    lines.push(text.trimEnd());
    const word = data ? 'BODY' : text.split(/[ :\r]/)[0]!;
    data = word === 'DATA';
    push(answers[word] ?? '250 ok\r\n');
  } });
  return { pipe: { readable, writable }, lines };
}
const MAIL = { id: '1', from: 'me@gmail.com', to: 'anna@example.com', subject: 'SOS: Zoë needs help '.repeat(4).trim(), text: 'Naïve\r\n.\r\nline' };

it('speaks SMTP, and knows a temporary failure from a final one', async () => {
  const ok = mailServer({ EHLO: '250-smtp\r\n250-AUTH PLAIN\r\n250 OK\r\n', AUTH: '235 yes\r\n', DATA: '354 go\r\n' });
  await converse(ok.pipe, { user: 'me@gmail.com', password: 'secret' }, MAIL);
  expect(ok.lines.map((l) => l.split(/[ :]/)[0])).toEqual(['EHLO', 'AUTH', 'MAIL', 'RCPT', 'DATA', 'From', 'QUIT']);
  expect(atob(ok.lines[1]!.split(' ')[2]!)).toBe('\0me@gmail.com\0secret');
  const text = message(MAIL, new Date(0));
  expect(text.split('\r\n').every((l) => l.length <= 78)).toBe(true);
  const subject = /Subject: ((?:.|\r\n )+)/.exec(text)![1]!;
  expect([...subject.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map((m) => new TextDecoder().decode(Uint8Array.from(atob(m[1]!), (c) => c.charCodeAt(0)))).join('')).toBe(MAIL.subject);
  const bad = mailServer({ AUTH: '535-5.7.8 no\r\n535 bad\r\n' });
  await expect(converse(bad.pipe, { user: 'x', password: 'y' }, MAIL)).rejects.toMatchObject({ code: 535, retry: false });
  const busy = mailServer({ AUTH: '235 yes\r\n', RCPT: '450 later\r\n' });
  await expect(converse(busy.pipe, { user: 'x', password: 'y' }, MAIL)).rejects.toMatchObject({ code: 450, retry: true });
});

it('connects Twilio, lists its numbers, and sends from the chosen one', async () => {
  const SID = `AC${'a'.repeat(32)}`;
  const TOKEN = 'b'.repeat(32);
  const boss = await signIn('boss@example.com');
  const tess = (await signUp('tess@example.com')).json.token;
  const calls: { url: string; body: string }[] = [];
  let accept = true;
  vi.stubGlobal('fetch', async (url: string, init: any) => {
    calls.push({ url, body: String(init.body ?? '') });
    if (!accept) return new Response('{}', { status: 401 });
    if (url.endsWith(`${SID}.json`)) return Response.json({ type: 'Trial' });
    if (url.includes('IncomingPhoneNumbers')) return Response.json({ incoming_phone_numbers: [
      { phone_number: '+12025550101', friendly_name: 'Main', capabilities: { sms: true } }, { phone_number: '+12025550102', friendly_name: '+12025550102', capabilities: { sms: true } }, { phone_number: '+12025550103', friendly_name: 'Voice', capabilities: { sms: false } }] });
    return Response.json({ sid: 'SM1' });
  });
  const connect = { fields: { accountSid: SID, authToken: TOKEN } };
  expect((await call(tess)('POST', '/admin/providers/twilio', connect)).status).toBe(403);
  await db(`UPDATE users SET role = 'support' WHERE email = 'tess@example.com'`);
  expect((await call(tess)('GET', '/admin/providers')).status).toBe(403);
  expect((await boss.call('POST', '/admin/providers/constructor', connect)).status).toBe(404);
  expect((await boss.call('POST', '/admin/providers/twilio', { fields: { accountSid: '../x', authToken: TOKEN } })).status).toBe(400);
  accept = false;
  expect((await boss.call('POST', '/admin/providers/twilio', connect)).json.error.code).toBe('bad_key');
  accept = true;
  const found = (await boss.call('POST', '/admin/providers/twilio', connect)).json;
  expect(found.senders.map((s: any) => [s.value, s.usable])).toEqual([['+12025550101', true], ['+12025550102', true], ['+12025550103', false]]);
  expect(found.note).toContain('trial');
  expect((await withProviders(env)).TWILIO_FROM).toBeUndefined();
  expect((await boss.call('POST', '/admin/providers/twilio/sender', { sender: '+12025550103' })).status).toBe(400);
  expect((await boss.call('POST', '/admin/providers/twilio/sender', { sender: '+12025550102' })).status).toBe(200);
  expect((await boss.call('POST', '/admin/providers/twilio/test', { to: '(212) 555-0101' })).status).toBe(200);
  expect(Object.fromEntries(new URLSearchParams(calls.at(-1)!.body))).toMatchObject({ To: '+12125550101', From: '+12025550102' });

  const list = await boss.call('GET', '/admin/providers');
  expect(list.text).not.toContain(TOKEN);
  expect(list.json.find((p: any) => p.kind === 'twilio').connected).toMatchObject({ hint: 'bbbb', sender: '+12025550102', active: true });
  expect(JSON.stringify(await db('SELECT * FROM providers'))).not.toContain(TOKEN);
  expect((await request('GET', '/v1/health', { env: { ENVIRONMENT: 'production' } })).json.channels.sms).toBe(true);

  // A session that is not fresh must give the password again.
  await db('UPDATE sessions SET created_at = created_at - 3600000');
  expect((await boss.call('POST', '/admin/providers/twilio/disconnect', {})).status).toBe(400);
  expect((await boss.call('POST', '/admin/providers/twilio', connect)).status).toBe(400);
});
