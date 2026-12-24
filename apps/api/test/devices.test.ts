import { afterEach, describe, expect, it, vi } from 'vitest';
import { syncCloud, syncDue } from '../src/cloud';
import { db, env, ev, MIN, person, request, signIn } from './helpers';

afterEach(() => { vi.unstubAllGlobals(); });
type Person = Awaited<ReturnType<typeof person>>;
const linked = async (p: Person, modelId = 'pendant', name = 'Pendant') => {
  const d = (await p.call('POST', '/devices', { modelId, name })).json;
  const { url } = (await p.call('POST', `/devices/${d.id}/link`)).json;
  const path = new URL(url).pathname;
  return { id: d.id as string, path, send: (body: unknown, query = '') => request('POST', path + query, { body }) };
};

it('offers a way to connect every device in the list', async () => {
  const models = (await request('GET', '/v1/devices/models')).json;
  expect(models.length).toBeGreaterThan(16);
  for (const m of models) {
    expect(m.routes.length, m.id).toBeGreaterThan(0);
    // Until somebody has tried the real thing.
    expect(m.compatibility, m.id).toBe('experimental');
  }
});

it('takes several readings at once and leaves out what cannot be right', async () => {
  const rose = await person();
  const d = (await rose.call('POST', '/devices', { modelId: 'galaxy-ring', name: 'Ring' })).json;
  const at = Date.now() - MIN;
  const readings = [60, 9000, 62].map((value, i) => ({ eventId: `hc-reading-${i}`, reading: { type: 'heart_rate', values: { value }, unit: 'bpm', measuredAt: at } }));
  expect((await rose.call('POST', `/devices/${d.id}/readings`, { readings })).json.stored).toBe(2);
  expect((await rose.call('POST', `/devices/${d.id}/readings`, { readings })).json.stored).toBe(0);
  expect((await (await signIn('eve@example.com')).call('POST', `/devices/${d.id}/readings`, { readings })).status).toBe(404);
});

describe('private device link', () => {
  it('a press starts one SOS, tells contacts and the person, and a repeat joins it', async () => {
    const rose = await person();
    const b = await linked(rose, 'ble-button', 'Red button');
    const first = (await b.send({ event: 'sos', id: 'press-1', battery: 80, lat: 40.7, lng: -74, accuracy: 12 })).json;
    expect((await b.send({ event: 'sos', id: 'press-1' })).json.sosId).toBe(first.sosId);
    expect((await b.send({ event: 'sos' })).json.sosId).toBe(first.sosId);
    const sos = (await rose.call('GET', `/sos/${first.sosId}`)).json;
    expect(sos).toMatchObject({ trigger: 'accessory', location: { lat: 40.7, lng: -74 } });
    expect(sos.recipients).toHaveLength(2);
    const own = await db(`SELECT title, body FROM notifications WHERE kind = 'sos_started'`);
    expect(own).toHaveLength(1);
    expect(own[0]!.title).toBe('SOS sent from Red button');
    expect((await rose.call('GET', '/devices')).json[0]).toMatchObject({ connected: true, battery: 80, linked: true });
    // A late retry of a press that was already cancelled must not alarm everybody again.
    await rose.call('POST', `/sos/${first.sosId}/cancel`);
    await b.send({ event: 'sos', id: 'press-1' });
    expect(await db('SELECT id FROM sos_events WHERE ended_at IS NULL')).toHaveLength(0);
  });
  it('opening the link does nothing, and an old or unknown link is refused', async () => {
    const rose = await person();
    const b = await linked(rose);
    expect((await request('GET', `${b.path}?event=sos`)).status).toBe(200);
    expect(await db('SELECT id FROM sos_events')).toHaveLength(0);
    const { url } = (await rose.call('POST', `/devices/${b.id}/link`)).json;
    expect((await b.send({ event: 'sos' })).status).toBe(404);
    expect((await request('POST', new URL(url).pathname, { body: 'event=help' })).json.sosId).toBeTruthy();
    expect(JSON.stringify(await db('SELECT * FROM health_devices'))).not.toContain(url.split('/').at(-1));
    const eve = await signIn('eve@example.com');
    expect((await eve.call('POST', `/devices/${b.id}/link`)).status).toBe(404);
  });
  it('understands Traccar pendants', async () => {
    const rose = await person();
    const b = await linked(rose);
    const now = Date.now();
    const position = { latitude: 24.86, longitude: 67.01, accuracy: 0, fixTime: new Date(now - 5 * MIN).toISOString(), attributes: { batteryLevel: 15 } };
    expect((await b.send({ event: { id: 1, type: 'geofenceEnter', attributes: {} }, position })).json.ignored).toBe(true);
    const { sosId } = (await b.send({ event: { id: 2, type: 'alarm', attributes: { alarm: 'sos' } }, position })).json;
    expect((await rose.call('GET', `/sos/${sosId}`)).json.location).toMatchObject({ lat: 24.86, current: false, accuracy: null });
    await rose.call('POST', `/sos/${sosId}/resolve`);
    const fall = (await b.send({ event: { id: 3, type: 'alarm', attributes: { alarm: 'fallDown,lowBattery' } }, position: { latitude: 0, longitude: 0 } })).json;
    expect((await rose.call('GET', `/sos/${fall.sosId}`)).json).toMatchObject({ trigger: 'fall', location: null });
  });
  it('records movement and doors quietly and never answers a check-in', async () => {
    const rose = await person();
    const b = await linked(rose, 'home-sensors', 'Hall');
    for (let i = 0; i < 3; i++) expect((await b.send({}, '?event=motion')).json.ok).toBe(true);
    await b.send({ event: 'Door Open' });
    expect((await b.send({ event: 'constructor' })).json.ignored).toBe(true);
    const history = (await rose.call('GET', `/devices/${b.id}/history`)).json;
    expect(history.map((h: any) => h.detail).sort()).toEqual(['Door opened, Hall', 'Movement, Hall']);
    expect((await rose.call('GET', '/me/home')).json.activity.filter((a: any) => a.type === 'HOME_ACTIVITY')).toHaveLength(0);
    expect(await db(`SELECT id FROM events WHERE type = 'CHECK_IN_CONFIRMED'`)).toHaveLength(0);
    expect(await db('SELECT id FROM sos_events')).toHaveLength(0);
  });
  it('takes readings with a unit, warns once about a low battery, and slows a flood but never an SOS', async () => {
    const rose = await person();
    const b = await linked(rose, 'apple-watch', 'Watch');
    expect((await b.send({ event: 'reading', type: 'heart_rate', value: '72', unit: 'bpm' })).json.accepted).toBe(true);
    expect((await b.send({ event: 'reading', type: 'blood_pressure', systolic: 120, diastolic: 80, unit: 'mmHg' })).json.accepted).toBe(true);
    expect((await b.send({ event: 'reading', type: 'heart_rate', unit: 'bpm' })).status).toBe(400);
    expect((await b.send({ event: 'reading', type: 'toString', value: 1, unit: 'bpm' })).status).toBe(400);
    for (let i = 0; i < 2; i++) await b.send({ event: 'battery', battery: 9 });
    expect(await db(`SELECT id FROM notifications WHERE kind = 'device_battery'`)).toHaveLength(1);
    await env.DB.batch(Array.from({ length: 120 }, (_, i) => env.DB.prepare(`INSERT INTO events (user_id, id, type, source, occurred_at, received_at) VALUES (?,?,'HOME_ACTIVITY',?,?,?)`).bind(rose.id, `flood-${i}`, `device:${b.id}`, 1, Date.now())));
    expect((await b.send({ event: 'reading', type: 'heart_rate', value: 70, unit: 'bpm' })).status).toBe(429);
    expect((await b.send({ event: 'fall' })).json.sosId).toBeTruthy();
  });
});

describe('maker accounts', () => {
  const KEYS = { OURA_CLIENT_ID: 'oura-id', OURA_CLIENT_SECRET: 'oura-secret', GOOGLE_HEALTH_CLIENT_ID: 'g-id', GOOGLE_HEALTH_CLIENT_SECRET: 'g-secret', WITHINGS_CLIENT_ID: 'w-id', WITHINGS_CLIENT_SECRET: 'w-secret' };
  const E = { ...env, ...KEYS } as typeof env;
  type Call = { url: string; form: Record<string, string>; auth: string | null; body: string };
  /** Stands in for the makers. `answer` returns the JSON for one request, or a Response. */
  const makers = (answer: (c: Call) => unknown) => {
    const calls: Call[] = [];
    vi.stubGlobal('fetch', async (url: string, init: any = {}) => {
      const body = String(init.body ?? '');
      const c = { url: String(url), form: Object.fromEntries(new URLSearchParams(body)), auth: new Headers(init.headers).get('authorization'), body };
      calls.push(c);
      const r = answer(c);
      return r instanceof Response ? r : Response.json(r);
    });
    return calls;
  };
  /** Goes through the whole sign-in and returns the device that comes out of it. */
  const connect = async (p: Person, kind: string, modelId?: string) => {
    const { url } = (await request('POST', `/v1/devices/cloud/${kind}`, { body: { modelId }, token: p.token, env: KEYS })).json;
    const at = new URL(url);
    const back = `/connect/${kind}?code=abc&state=${at.searchParams.get('state')}`;
    const page = await request('GET', back, { env: KEYS });
    const confirm = /name="confirm" value="([^"]+)"/.exec(page.text)?.[1];
    const before = (await p.call('GET', '/devices')).json.length;
    const done = await request('POST', `/connect/${kind}`, { body: `confirm=${confirm}`, env: KEYS });
    return { at, back, page, before, done, confirm, device: (await p.call('GET', '/devices')).json.at(-1) };
  };
  const token = { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600 };

  it('Oura: names the account, connects only after the button, and stores each reading once', async () => {
    const rose = await person();
    const now = Date.now();
    const calls = makers((c) => c.url.includes('/oauth/token') ? token
      : c.url.includes('/heartrate') ? { data: [{ bpm: 61, source: 'rest', timestamp: new Date(now - 40 * MIN).toISOString() }, { bpm: 64, source: 'awake', timestamp: new Date(now - 5 * MIN).toISOString() }], next_token: null }
      : { data: [{ day: '2026-12-24', spo2_percentage: { average: 97.27 } }, { day: '2026-12-23', spo2_percentage: null }] });
    const r = await connect(rose, 'oura');
    expect(r.at.origin + r.at.pathname).toBe('https://cloud.ouraring.com/oauth/authorize');
    expect(r.at.searchParams.get('redirect_uri')).toBe('https://api.test/connect/oura');
    expect(r.page.text).toContain('Rose Miller');
    expect(r.page.text).not.toContain('rose@example.com');
    expect(r.before).toBe(0);
    expect(r.done.status).toBe(200);
    expect(calls[0]!.form).toMatchObject({ grant_type: 'authorization_code', code: 'abc', client_secret: 'oura-secret' });
    expect(calls[1]!.auth).toBe('Bearer access-1');
    expect(r.device).toMatchObject({ modelId: 'oura', cloud: 'oura', connected: true, lastError: null });
    const readings = async () => (await rose.call('GET', '/measurements')).json;
    expect((await readings()).map((m: any) => [m.type, m.values.value]).sort()).toEqual([['heart_rate', 61], ['heart_rate', 64], ['oxygen_saturation', 97.3]]);
    // Links work once, and nothing is stored twice.
    expect((await request('GET', r.back, { env: KEYS })).status).toBe(404);
    expect((await request('POST', '/connect/oura', { body: `confirm=${r.confirm}`, env: KEYS })).status).toBe(404);
    await syncDue(E, now + 16 * MIN);
    expect(await readings()).toHaveLength(3);
    expect(JSON.stringify(await db('SELECT * FROM cloud_accounts'))).not.toContain('access-1');
  });

  it('replaces used tokens, and asks to sign in again when the maker refuses them', async () => {
    const rose = await person();
    let refuse = false;
    const calls = makers((c) => c.url.includes('/oauth/token')
      ? (refuse ? Response.json({ error: 'invalid_grant' }, { status: 400 }) : { ...token, refresh_token: `refresh-${c.form.grant_type === 'refresh_token' ? 2 : 1}`, expires_in: 60 }) : { data: [] });
    const { device } = await connect(rose, 'oura');
    const last = () => calls.filter((c) => c.url.includes('/oauth/token')).at(-1)!.form.refresh_token;
    expect(last()).toBe('refresh-1');
    await syncDue(E, Date.now() + 16 * MIN);
    expect(last()).toBe('refresh-2');
    refuse = true;
    await syncDue(E, Date.now() + 40 * MIN);
    expect((await rose.call('GET', '/devices')).json[0]).toMatchObject({ connected: false, lastError: 'Please connect Oura again' });
    const n = calls.length;
    expect(await syncCloud(E, device.id, Date.now() + 60 * MIN)).toBe(0);
    expect(calls).toHaveLength(n);
    refuse = false;
    expect((await connect(rose, 'oura')).device).toMatchObject({ id: device.id, lastError: null });
  });

  it('Google Health: reads each type, keeps the ECG result as the device gave it, and allows a refused type', async () => {
    const rose = await person();
    const t = new Date(Date.now() - 30 * MIN).toISOString();
    const at = { physicalTime: t };
    const calls = makers((c) => c.url.includes('/token') ? token
      : c.url.includes('heart-rate/dataPoints:rollUp') ? { rollupDataPoints: [{ startTime: t, endTime: t, heartRate: { beatsPerMinuteAvg: 71.6 } }] }
      : c.url.includes('/oxygen-saturation/') ? { dataPoints: [{ oxygenSaturation: { percentage: 96.44, sampleTime: at } }] }
      : c.url.includes('/weight/') ? { dataPoints: [{ weight: { weightGrams: 70250, sampleTime: at } }] }
      : c.url.includes('/electrocardiogram/') ? { dataPoints: [{ electrocardiogram: { interval: { startTime: t }, resultClassification: 'NORMAL_SINUS_RHYTHM', beatsPerMinuteAvg: '70' } }, { electrocardiogram: { interval: { startTime: t }, resultClassification: 'NOT_ANALYZED' } }] }
      : c.url.includes('/blood-glucose/') ? Response.json({ error: { code: 403 } }, { status: 403 }) : {});
    const { at: url, device } = await connect(rose, 'google_health', 'ecg');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(device).toMatchObject({ modelId: 'ecg', lastError: null });
    const readings = (await rose.call('GET', '/measurements')).json;
    expect(Object.fromEntries(readings.map((m: any) => [m.type, [m.values.value, m.unit]]))).toEqual({ heart_rate: [72, 'bpm'], oxygen_saturation: [96.4, '%'], weight: [70.25, 'kg'], ecg: [70, 'bpm'] });
    expect(readings.find((m: any) => m.type === 'ecg').note).toBe('Result from the device: Normal sinus rhythm');
    const filter = new URL(calls.find((c) => c.url.includes('/oxygen-saturation/'))!.url).searchParams.get('filter');
    expect(filter).toMatch(/^oxygen_saturation\.sample_time\.physical_time >= "20/);
  });

  it('reports a problem when Google refuses everything', async () => {
    const rose = await person();
    makers((c) => c.url.includes('/token') ? token : Response.json({ error: { code: 403 } }, { status: 403 }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await connect(rose, 'google_health')).device.lastError).toContain('did not answer');
  });

  it('Withings: scales values, joins blood pressure, and reads its own error codes', async () => {
    const rose = await person();
    const date = Math.floor(Date.now() / 1000) - 600;
    let status = 0;
    makers((c) => c.form.action === 'requesttoken' ? { status: 0, body: { ...token, userid: '1' } }
      : c.form.action === 'getmeas' ? { status, body: { measuregrps: [
          { grpid: 7, date, measures: [{ type: 10, value: 128, unit: 0 }, { type: 9, value: 82, unit: 0 }, { type: 11, value: 66, unit: 0 }] },
          { grpid: 8, date, measures: [{ type: 1, value: 72345, unit: -3 }] }] } }
      : { status: 0, body: { series: [{ heart_rate: 64, timestamp: date, ecg: { signalid: 5, afib: 0 } }] } });
    await connect(rose, 'withings');
    const readings = (await rose.call('GET', '/measurements')).json;
    expect(readings.find((m: any) => m.type === 'blood_pressure').values).toEqual({ systolic: 128, diastolic: 82 });
    expect(readings.find((m: any) => m.type === 'weight').values.value).toBe(72.345);
    expect(readings).toHaveLength(4);
    status = 401;
    await syncDue(E, Date.now() + 16 * MIN);
    expect((await rose.call('GET', '/devices')).json[0].lastError).toBe('Please connect Withings again');
  });

  it('stays off until staff connect the maker, and several makers work side by side', async () => {
    const rose = await person();
    expect((await rose.call('GET', '/devices/cloud')).json.map((c: any) => c.available)).toEqual([false, false, false]);
    expect((await rose.call('POST', '/devices/cloud/oura', {})).status).toBe(400);
    const boss = await signIn('boss@example.com');
    let error = 'invalid_client';
    makers(() => Response.json({ error }, { status: 400 }));
    const fields = { clientId: 'client-12345', clientSecret: 'secret-12345' };
    expect((await boss.call('POST', '/admin/providers/oura', { fields })).json.error.code).toBe('bad_key');
    error = 'invalid_grant';
    expect((await boss.call('POST', '/admin/providers/oura', { fields })).status).toBe(200);
    expect((await boss.call('POST', '/admin/providers/withings', { fields })).status).toBe(200);
    const list = await boss.call('GET', '/admin/providers');
    expect(list.text).not.toContain('secret-12345');
    expect(list.json.filter((p: any) => p.channel === 'devices').map((p: any) => [p.kind, !!p.connected?.active, p.returnAddress])).toEqual([
      ['oura', true, 'https://api.test/connect/oura'], ['google_health', false, 'https://api.test/connect/google_health'], ['withings', true, 'https://api.test/connect/withings']]);
    expect((await rose.call('GET', '/devices/cloud')).json.map((c: any) => c.available)).toEqual([true, false, true]);
  });

  it('removing the device removes the maker account', async () => {
    const rose = await person();
    makers((c) => c.url.includes('/token') ? token : { data: [] });
    const { device } = await connect(rose, 'oura');
    await rose.call('DELETE', `/devices/${device.id}`);
    expect(await db('SELECT * FROM cloud_accounts')).toHaveLength(0);
  });
});
