import type { CloudRoute, Reading } from '@medalert/shared';
import { open, seal } from './crypto';
import { all, DAY, MIN, q, type Env } from './env';
import { storeReading } from './readings';

/**
 * Accounts at device makers. The person signs in on the maker's own website, we
 * keep the tokens encrypted, and the cron job fetches new readings. Staff add
 * the maker's client id and secret under Providers.
 */
export interface Tokens { access: string; refresh: string; expiresAt: number }
/** `id` identifies a reading at the maker, so fetching it again stores nothing. */
export type CloudReading = Reading & { id: string };
interface Cloud {
  name: string;
  modelId: string;
  signIn: string;
  params: Record<string, string>;
  token(form: Record<string, string>): Promise<any>;
  read(access: string, since: number, now: number): Promise<CloudReading[]>;
  keys: readonly [id: keyof Env, secret: keyof Env];
}

/** The maker no longer accepts what we hold, so the person has to sign in again. */
export class SignInAgain extends Error {}

const SYNC_EVERY = 15 * MIN;
/** Rings and watches often upload hours late, so each fetch looks back this far. */
const LOOK_BACK = 2 * DAY;
/** Heart rate arrives every few seconds or minutes. One value per quarter hour is kept. */
const SLOT = 15 * MIN;
/** Fits the limits of one cron run on Workers Free. The rest follows in the next fetch. */
const MAX_STORED = 10;

async function call(url: string, init: RequestInit = {}): Promise<any> {
  const r = await fetch(url, { ...init, headers: { 'user-agent': 'health-sync/1.0', accept: 'application/json', ...init.headers }, signal: AbortSignal.timeout(10_000) });
  const json: any = await r.json().catch(() => null);
  // A used or withdrawn token. A wrong client secret is our problem, not something a new sign-in repairs.
  if (json?.error === 'invalid_grant' || (r.status === 401 && json?.error !== 'invalid_client')) throw new SignInAgain();
  if (!r.ok || !json) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status, code: json?.error });
  return json;
}
const post = (url: string, form: Record<string, string>, access?: string) =>
  call(url, { method: 'POST', body: new URLSearchParams(form), headers: access ? { authorization: `Bearer ${access}` } : {} });
const get = (url: string, access: string) => call(url, { headers: { authorization: `Bearer ${access}` } });
/** A kind of reading the person did not allow is refused with 403 and must not stop the rest. All refused is a real problem. */
async function gather(...work: Promise<any[]>[]): Promise<any[][]> {
  const done = await Promise.allSettled(work);
  const refused = done.filter((d) => d.status === 'rejected');
  const problem = refused.find((d) => d.reason?.status !== 403) ?? (refused.length === work.length ? refused[0] : undefined);
  if (problem) throw problem.reason;
  return done.map((d) => (d.status === 'fulfilled' ? d.value : []));
}

async function withings(url: string, form: Record<string, string>, access?: string) {
  const r = await post(url, form, access);
  if (r.status === 0) return r.body;
  // Withings answers 200 and puts the problem in its own status.
  if ([100, 101, 102, 200, 342, 343, 401].includes(r.status)) throw new SignInAgain();
  throw Object.assign(new Error(`Withings status ${r.status}`), { status: r.status });
}

const one = (type: Reading['type'], value: number, unit: string, measuredAt: number | null, id: string, note?: string): CloudReading =>
  ({ type, values: { value }, unit, measuredAt, id, ...(note ? { note } : {}) });
const round = (n: number, places = 1) => Number(n.toFixed(places));

const GOOGLE = 'https://health.googleapis.com/v4/users/me/dataTypes';
const SCOPE = 'https://www.googleapis.com/auth/googlehealth';
const GOOGLE_ECG: Record<string, string> = {
  NORMAL_SINUS_RHYTHM: 'Normal sinus rhythm', ATRIAL_FIBRILLATION: 'Atrial fibrillation', INCONCLUSIVE: 'Inconclusive',
  INCONCLUSIVE_HIGH_HEART_RATE: 'Inconclusive: high heart rate', INCONCLUSIVE_LOW_HEART_RATE: 'Inconclusive: low heart rate', UNREADABLE: 'Unreadable',
};
const said = (result: string) => `Result from the device: ${result}`;

export const CLOUDS: Record<CloudRoute, Cloud> = {
  oura: {
    name: 'Oura', modelId: 'oura', keys: ['OURA_CLIENT_ID', 'OURA_CLIENT_SECRET'],
    signIn: 'https://cloud.ouraring.com/oauth/authorize', params: { scope: 'heartrate spo2' },
    token: (form) => post('https://api.ouraring.com/oauth/token', form),
    async read(access, since, now) {
      const api = 'https://api.ouraring.com/v2/usercollection';
      const [rate = [], oxygen = []] = await gather(
        get(`${api}/heartrate?${new URLSearchParams({ start_datetime: new Date(since).toISOString(), end_datetime: new Date(now).toISOString() })}`, access).then((r) => r.data),
        get(`${api}/daily_spo2?${new URLSearchParams({ start_date: new Date(since).toISOString().slice(0, 10), end_date: new Date(now + DAY).toISOString().slice(0, 10) })}`, access).then((r) => r.data),
      );
      return [
        ...rate.map((x) => one('heart_rate', x.bpm, 'bpm', Date.parse(x.timestamp), '')),
        ...oxygen.filter((x) => x.spo2_percentage?.average).map((x) => one('oxygen_saturation', round(x.spo2_percentage.average), '%', null, x.day, `Average while asleep, ${x.day}`)),
      ];
    },
  },
  google_health: {
    name: 'Google Health', modelId: 'fitbit', keys: ['GOOGLE_HEALTH_CLIENT_ID', 'GOOGLE_HEALTH_CLIENT_SECRET'],
    signIn: 'https://accounts.google.com/o/oauth2/v2/auth',
    params: { scope: `${SCOPE}.health_metrics_and_measurements.readonly ${SCOPE}.ecg.readonly`, access_type: 'offline', prompt: 'consent' },
    token: (form) => post('https://oauth2.googleapis.com/token', form),
    async read(access, since, now) {
      const from = new Date(since).toISOString();
      const list = (type: string, field: string, time: string, keep: string) => get(
        `${GOOGLE}/${type}/dataPoints?${new URLSearchParams({ pageSize: '100', filter: `${type.replaceAll('-', '_')}.${time} >= "${from}"`, fields: `dataPoints/${field}(${keep})` })}`, access)
        .then((r) => (r.dataPoints ?? []).map((p: any) => p[field]).filter(Boolean));
      const sample = (type: string, field: string, value: string) => list(type, field, 'sample_time.physical_time', `sampleTime/physicalTime,${value}`);
      const at = (x: any) => Date.parse(x.sampleTime.physicalTime);
      const [rate = [], oxygen = [], glucose = [], temperature = [], weight = [], ecg = []] = await gather(
        // Averages per quarter hour. The raw list has a value every few seconds.
        call(`${GOOGLE}/heart-rate/dataPoints:rollUp`, { method: 'POST', headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
          body: JSON.stringify({ range: { startTime: new Date(Math.floor(since / SLOT) * SLOT).toISOString(), endTime: new Date(Math.floor(now / SLOT) * SLOT).toISOString() }, windowSize: `${SLOT / 1000}s` }) })
          .then((r) => r.rollupDataPoints ?? []),
        sample('oxygen-saturation', 'oxygenSaturation', 'percentage'),
        sample('blood-glucose', 'bloodGlucose', 'bloodGlucoseMilligramsPerDeciliter'),
        sample('core-body-temperature', 'coreBodyTemperature', 'temperatureCelsius'),
        sample('weight', 'weight', 'weightGrams'),
        list('electrocardiogram', 'electrocardiogram', 'interval.start_time', 'interval/startTime,resultClassification,beatsPerMinuteAvg'),
      );
      return [
        ...rate.filter((x) => x.heartRate?.beatsPerMinuteAvg).map((x) => one('heart_rate', Math.round(x.heartRate.beatsPerMinuteAvg), 'bpm', Date.parse(x.startTime), '', '15-minute average')),
        ...oxygen.map((x) => one('oxygen_saturation', round(x.percentage), '%', at(x), '')),
        ...glucose.map((x) => one('blood_glucose', round(x.bloodGlucoseMilligramsPerDeciliter), 'mg/dL', at(x), `${at(x)}`)),
        ...temperature.map((x) => one('temperature', round(x.temperatureCelsius), '°C', at(x), `${at(x)}`)),
        ...weight.map((x) => one('weight', round(x.weightGrams / 1000, 2), 'kg', at(x), `${at(x)}`)),
        ...ecg.filter((x) => GOOGLE_ECG[x.resultClassification]).map((x): CloudReading => ({
          type: 'ecg', values: x.beatsPerMinuteAvg ? { value: Number(x.beatsPerMinuteAvg) } : {}, unit: 'bpm',
          measuredAt: Date.parse(x.interval.startTime), id: `${Date.parse(x.interval.startTime)}`, note: said(GOOGLE_ECG[x.resultClassification]!) })),
      ];
    },
  },
  withings: {
    name: 'Withings', modelId: 'withings', keys: ['WITHINGS_CLIENT_ID', 'WITHINGS_CLIENT_SECRET'],
    signIn: 'https://account.withings.com/oauth2_user/authorize2', params: { scope: 'user.metrics,user.activity' },
    token: (form) => withings('https://wbsapi.withings.net/v2/oauth2', { action: 'requesttoken', ...form }),
    async read(access, since, now) {
      const [start, end] = [String(Math.floor(since / 1000)), String(Math.ceil(now / 1000))];
      const [groups, ecg] = await Promise.all([
        withings('https://wbsapi.withings.net/measure', { action: 'getmeas', meastypes: '1,9,10,11,54,71', category: '1', startdate: start, enddate: end }, access).then((b) => b.measuregrps as any[]),
        // Only on a paid developer plan, so any refusal other than a bad token is ignored.
        withings('https://wbsapi.withings.net/v2/heart', { action: 'list', startdate: start, enddate: end }, access).then((b) => b.series as any[]).catch(() => []),
      ]);
      const out: CloudReading[] = [];
      for (const g of groups) {
        const value = (type: number) => { const m = g.measures.find((x: any) => x.type === type); return m ? round(m.value * 10 ** m.unit, 3) : undefined; };
        const [at, id] = [g.date * 1000, String(g.grpid)];
        const [weight, diastolic, systolic, pulse, oxygen, temperature] = [1, 9, 10, 11, 54, 71].map(value);
        if (weight) out.push(one('weight', weight, 'kg', at, id));
        if (systolic && diastolic) out.push({ type: 'blood_pressure', values: { systolic, diastolic }, unit: 'mmHg', measuredAt: at, id });
        if (pulse) out.push(one('heart_rate', pulse, 'bpm', at, id));
        if (oxygen) out.push(one('oxygen_saturation', oxygen, '%', at, id));
        if (temperature) out.push(one('temperature', temperature, '°C', at, id));
      }
      const RESULT = ['No signs of atrial fibrillation', 'Atrial fibrillation', 'Inconclusive'];
      for (const x of ecg) {
        const result = RESULT[x.ecg?.afib];
        if (result) out.push({ type: 'ecg', values: x.heart_rate ? { value: x.heart_rate } : {}, unit: 'bpm', measuredAt: x.timestamp * 1000, id: String(x.ecg.signalid), note: said(result) });
      }
      return out;
    },
  },
};

export const isCloud = (kind: string): kind is CloudRoute => Object.hasOwn(CLOUDS, kind);
const keysOf = (env: Env, c: Cloud) => ({ client_id: env[c.keys[0]] as string | undefined, client_secret: env[c.keys[1]] as string | undefined });
export const cloudReady = (env: Env, kind: CloudRoute) => !!keysOf(env, CLOUDS[kind]).client_id;
/** Must be entered in exactly this form in the maker's developer settings. */
export const returnAddress = (env: Env, kind: string) => `${env.PUBLIC_API_URL}/connect/${kind}`;

export function signInUrl(env: Env, kind: CloudRoute, state: string) {
  const c = CLOUDS[kind];
  return `${c.signIn}?${new URLSearchParams({ response_type: 'code', client_id: keysOf(env, c).client_id!, redirect_uri: returnAddress(env, kind), state, ...c.params })}`;
}
async function askTokens(env: Env, kind: CloudRoute, form: Record<string, string>, old?: Tokens): Promise<Tokens> {
  const c = CLOUDS[kind];
  const t = await c.token({ ...keysOf(env, c) as { client_id: string; client_secret: string }, ...form });
  // Google keeps the old refresh token; the others replace it each time.
  const refresh = t.refresh_token ?? old?.refresh;
  if (!t.access_token || !refresh) throw new Error(`${c.name} sent no tokens`);
  return { access: t.access_token, refresh, expiresAt: Date.now() + Number(t.expires_in ?? 3600) * 1000 };
}
export const tokensForCode = (env: Env, kind: CloudRoute, code: string) =>
  askTokens(env, kind, { grant_type: 'authorization_code', code, redirect_uri: returnAddress(env, kind) });

/** Fetches what is new for one device. Problems are written on the device, where the person sees them. */
export async function syncCloud(env: Env, deviceId: string, now: number): Promise<number> {
  const a = await env.DB.prepare('SELECT a.*, d.name FROM cloud_accounts a JOIN health_devices d ON d.id = a.device_id WHERE a.device_id = ?').bind(deviceId).first<any>();
  if (!a || !isCloud(a.kind) || a.next_sync_at === null || !cloudReady(env, a.kind)) return 0;
  // Refresh tokens work once, so two runs must never use the same one.
  const claim = await q(env, 'UPDATE cloud_accounts SET next_sync_at = ? WHERE device_id = ? AND next_sync_at = ?', now + SYNC_EVERY, deviceId, a.next_sync_at).run();
  if (!claim.meta.changes) return 0;
  const problem = (text: string, connected: 0 | 1) => q(env, 'UPDATE health_devices SET last_error = ?, connected = ? WHERE id = ?', text, connected, deviceId);
  const kind: CloudRoute = a.kind;
  const c = CLOUDS[kind];
  try {
    let tokens = await open<Tokens>(env, a.user_id, a.tokens_enc);
    if (tokens.expiresAt < now + 2 * MIN) {
      tokens = await askTokens(env, kind, { grant_type: 'refresh_token', refresh_token: tokens.refresh }, tokens);
      await q(env, 'UPDATE cloud_accounts SET tokens_enc = ? WHERE device_id = ?', await seal(env, a.user_id, tokens), deviceId).run();
    }
    const since = now - LOOK_BACK;
    const seen = new Set((await all(env, 'SELECT id FROM events WHERE user_id = ? AND source = ? AND received_at > ?', a.user_id, `device:${deviceId}`, since - DAY)).map((e) => e.id));
    let stored = 0;
    // Oldest first, so a long backlog fills up in order.
    for (const r of (await c.read(tokens.access, since, now)).sort((x, y) => (x.measuredAt ?? 0) - (y.measuredAt ?? 0))) {
      const { id, ...reading } = r;
      const eventId = `${a.kind}:${r.type}:${id || Math.floor(r.measuredAt! / SLOT)}`;
      if (seen.has(eventId)) continue;
      seen.add(eventId);
      if (stored === MAX_STORED) {
        // More is waiting, for example right after connecting.
        await q(env, 'UPDATE cloud_accounts SET next_sync_at = ? WHERE device_id = ?', now + 2 * MIN, deviceId).run();
        break;
      }
      await storeReading(env, a.user_id, eventId, reading, a.name, deviceId, now).then((isNew) => { if (isNew) stored++; }, (e) => console.warn('reading refused', a.kind, r.type, e.message));
    }
    await q(env, 'UPDATE health_devices SET last_sync_at = ?, connected = 1, last_error = NULL WHERE id = ?', now, deviceId).run();
    return stored;
  } catch (e) {
    if (e instanceof SignInAgain) {
      await env.DB.batch([problem(`Please connect ${c.name} again`, 0), q(env, 'UPDATE cloud_accounts SET next_sync_at = NULL WHERE device_id = ?', deviceId)]);
    } else {
      console.error('cloud sync', a.kind, (e as Error).message);
      await problem(`${c.name} did not answer. We will try again`, 1).run();
    }
    return 0;
  }
}

/** Has its own cron run, so alerts never wait for it. On Workers Free a run may make 50 database queries, enough for one account. */
export async function syncDue(env: Env, now: number) {
  const due = await all(env, `SELECT a.device_id FROM cloud_accounts a JOIN users u ON u.id = a.user_id WHERE a.next_sync_at <= ? AND u.status = 'active' ORDER BY a.next_sync_at LIMIT ?`, now, env.TICK_BATCH ? 10 : 1);
  for (const d of due) await syncCloud(env, d.device_id, now);
  await q(env, 'DELETE FROM cloud_signins WHERE expires_at < ?', now).run();
}
