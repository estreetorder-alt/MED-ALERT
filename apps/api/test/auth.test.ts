import { expect, it } from 'vitest';
import { db, env, ev, person, request, signIn } from './helpers';

it('rejects wrong, reused and guessed codes', async () => {
  const destination = 'a@example.com';
  const { devCode } = (await request('POST', '/v1/auth/code', { body: { destination } })).json;
  const verify = (code: string) => request('POST', '/v1/auth/verify', { body: { destination, code, installId: 'install-1', deviceName: 'x', platform: 'web' } });
  const wrong = devCode === '000000' ? '000001' : '000000';
  expect((await verify(wrong)).status).toBe(400);
  expect((await verify(devCode)).json.token).toBeTruthy();
  expect((await verify(devCode)).status).toBe(400);
  expect((await request('POST', '/v1/auth/code', { body: { destination } })).status).toBe(429);

  const second = (await request('POST', '/v1/auth/code', { body: { destination: 'b@example.com' } })).json.devCode;
  const guess = (code: string) => request('POST', '/v1/auth/verify', { body: { destination: 'b@example.com', code, installId: 'install-1', deviceName: 'x', platform: 'web' } });
  await Promise.all(Array.from({ length: 12 }, () => guess(second === '000000' ? '000001' : '000000')));
  expect((await guess(second)).status).toBe(400);
});

it('never returns the code outside development, and says so when a channel is missing', async () => {
  const r = await request('POST', '/v1/auth/code', { body: { destination: 'a@example.com' }, env: { ENVIRONMENT: 'production' } });
  expect(r.status).toBe(400);
  expect(r.text).not.toMatch(/\d{6}/);
});

it('allows five devices, then asks which one to remove', async () => {
  const phones = [];
  for (let i = 0; i < 5; i++) phones.push(await signIn('a@example.com', `install-${i}`));
  const sixth = await signIn('a@example.com', 'install-6');
  expect(sixth.deviceLimit).toBe(true);
  expect(sixth.devices).toHaveLength(5);
  const victim = (await db(`SELECT id FROM login_devices WHERE install_id = 'install-0'`))[0]!.id;
  const again = await request('POST', '/v1/auth/verify', { body: { destination: 'a@example.com', code: sixth.code, installId: 'install-6', deviceName: 'New', platform: 'ios', replaceDeviceId: victim } });
  expect(again.json.token).toBeTruthy();
  expect((await phones[0]!.call('GET', '/me')).status).toBe(401);
  expect((await phones[1]!.call('GET', '/auth/devices')).json).toHaveLength(5);
});

it('revoking a device signs it out immediately', async () => {
  const a = await signIn('a@example.com', 'install-a');
  const b = await signIn('a@example.com', 'install-b');
  const other = (await b.call('GET', '/auth/devices')).json.find((d: any) => !d.current);
  expect((await b.call('DELETE', `/auth/devices/${other.id}`)).status).toBe(200);
  expect((await a.call('GET', '/me')).status).toBe(401);
});

it('keeps accounts apart', async () => {
  const rose = await person();
  const eve = await signIn('eve@example.com');
  expect((await eve.call('PUT', `/me/contacts/${rose.anna.id}`, { name: 'X', phone: '2125550199' })).status).toBe(404);
  await eve.call('DELETE', `/me/contacts/${rose.anna.id}`);
  expect((await rose.call('GET', '/me/contacts')).json).toHaveLength(2);
  const s = (await rose.call('POST', '/sos', { eventId: ev() })).json;
  expect((await eve.call('GET', `/sos/${s.id}`)).status).toBe(404);
  expect((await eve.call('POST', `/sos/${s.id}/cancel`)).status).toBe(404);
});

it('exports everything and deletes everything', async () => {
  const rose = await person();
  await rose.call('PUT', '/me/medical', { fullName: 'Rose Miller', dateOfBirth: '1944-02-03', bloodGroup: 'A+', allergies: 'Penicillin', conditions: '', doctorName: '', doctorPhone: '', emergencyInstructions: '' });
  await rose.call('POST', '/sos', { eventId: ev() });
  expect((await rose.call('GET', '/me/export')).json.medicalProfile.allergies).toBe('Penicillin');
  const stored = (await db('SELECT data_enc FROM medical_profiles'))[0]!.data_enc;
  expect(stored).toMatch(/^v1\./);
  expect((await rose.call('DELETE', '/me')).status).toBe(400);
  expect((await rose.call('DELETE', '/me?confirm=DELETE')).status).toBe(200);
  for (const { name } of await db(`SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) p ON p.name = 'user_id' WHERE m.type = 'table'`)) {
    expect((await db(`SELECT COUNT(*) AS n FROM ${name}`))[0]!.n, name).toBe(0);
  }
});

it('staff see operations but never medical data, and ordinary users see nothing', async () => {
  const rose = await person();
  await rose.call('PUT', '/me/medical', { fullName: 'Rose', dateOfBirth: '', bloodGroup: '', allergies: 'Penicillin', conditions: 'Asthma', doctorName: '', doctorPhone: '', emergencyInstructions: '' });
  await rose.call('POST', '/medications', { name: 'Secretol', dose: '1', unit: 'tablet', times: ['09:00'], days: 127, timeZone: 'America/New_York', startDate: '2026-01-01' });
  await rose.call('POST', '/sos', { eventId: ev(), location: { lat: 40.71234, lng: -74.0, accuracy: 10, at: Date.now() } });
  expect((await rose.call('GET', '/admin/overview')).status).toBe(403);
  const boss = await signIn('boss@example.com');
  for (const p of ['/overview', '/users?q=rose', `/users/${rose.id}`, '/sos', '/checkins', '/notifications', '/audit', '/support', '/models']) {
    const r = await boss.call('GET', `/admin${p}`);
    expect(r.status, p).toBe(200);
    expect(r.text, p).not.toMatch(/Penicillin|Asthma|Secretol|40\.71/);
  }
  expect((await boss.call('GET', '/admin/audit')).json.some((a: any) => a.action === 'user_view' && a.target === rose.id)).toBe(true);
  expect((await boss.call('POST', `/admin/users/${rose.id}/status`, { status: 'suspended', reason: 'test case' })).status).toBe(200);
  expect((await rose.call('GET', '/me')).status).toBe(401);
});

it('answers CORS only for known sites', async () => {
  const ask = (origin: string) => request('OPTIONS', '/v1/me', { headers: { origin, 'access-control-request-method': 'GET' } });
  expect((await ask('https://app.test')).headers.get('access-control-allow-origin')).toBe('https://app.test');
  expect((await ask('https://evil.test')).headers.get('access-control-allow-origin')).toBeNull();
  expect(env.ENVIRONMENT).toBe('development');
});

it('lets only invited testers use the shared code, and stops guessing', async () => {
  const live = { ENVIRONMENT: 'production', TEST_CODE: '48201937', TEST_EMAILS: 'Tess@example.com, tom@example.com' };
  const ask = (destination: string, over = {}) => request('POST', '/v1/auth/code', { body: { destination }, env: { ...live, ...over } });
  const verify = (destination: string, code: string) => request('POST', '/v1/auth/verify', { body: { destination, code, installId: 'install-1', deviceName: 'x', platform: 'web' }, env: live });

  expect((await ask('stranger@example.com')).status).toBe(403);
  expect((await verify('stranger@example.com', '48201937')).status).toBe(400);
  expect((await ask('tess@example.com', { TEST_CODE: '1234' })).status).toBe(400);

  const asked = await ask('tess@example.com');
  expect(asked.json).toEqual({ sent: true, useTestCode: true });
  const { token } = (await verify('tess@example.com', '48201937')).json;
  const me = await request('GET', '/v1/me', { token, env: live });
  expect(me.json.role).toBe('user');
  expect((await request('GET', '/v1/me/home', { token, env: live })).text).toContain('This is a test version');

  await ask('boss@example.com');
  const boss = (await verify('boss@example.com', '48201937')).json.token;
  expect((await request('GET', '/v1/me', { token: boss, env: live })).json.role).toBe('admin');

  await ask('tom@example.com');
  for (let i = 0; i < 8; i++) await verify('tom@example.com', '00000000');
  expect((await verify('tom@example.com', '48201937')).status).toBe(400);
});
