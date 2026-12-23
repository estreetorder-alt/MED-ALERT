import { env as rawEnv } from 'cloudflare:workers';
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import worker from '../src/index';
import type { Env } from '../src/env';

export const env = rawEnv as unknown as Env;
export const MIN = 60_000;
export const db = async <T = any>(sql: string, ...p: any[]) => (await env.DB.prepare(sql).bind(...p).all<T>()).results;
export const ev = () => crypto.randomUUID();

export async function request(method: string, path: string, opts: { body?: unknown; token?: string; env?: Partial<Env>; headers?: Record<string, string> } = {}) {
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://api.test${path}`, {
    method, redirect: 'manual', headers: { 'content-type': 'application/json', ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...opts.headers },
    body: opts.body === undefined ? undefined : typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body),
  }) as any, { ...env, ...opts.env }, ctx);
  await waitOnExecutionContext(ctx);
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, json: res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null };
}

export async function signIn(destination: string, installId: string = ev(), extra = {}) {
  await env.DB.prepare('UPDATE otp_codes SET created_at = created_at - 4000000').run(); // step past the request limits
  const { json } = await request('POST', '/v1/auth/code', { body: { destination } });
  const r = await request('POST', '/v1/auth/verify', { body: { destination, code: json.devCode, installId, deviceName: 'Test phone', platform: 'ios', timeZone: 'America/New_York', ...extra } });
  return { ...r.json, code: json.devCode, call: (method: string, path: string, body?: unknown) => request(method, `/v1${path}`, { body, token: r.json.token }) };
}

/** A signed-in person with a push-enabled phone and two contacts. */
export async function person(email = 'rose@example.com') {
  const u = await signIn(email);
  await u.call('PATCH', '/me', { name: 'Rose Miller' });
  await u.call('POST', '/auth/heartbeat', { pushToken: `ExponentPushToken[${email}]`, notificationsAllowed: true, battery: 80 });
  const anna = (await u.call('POST', '/me/contacts', { name: 'Anna', phone: '(212) 555-0101', email: 'anna@example.com', shareMedical: true })).json;
  const ben = (await u.call('POST', '/me/contacts', { name: 'Ben', phone: '2125550102' })).json;
  return { ...u, anna, ben, id: (await u.call('GET', '/me')).json.id as string };
}
export const linkFor = async (contactId: string, refId?: string) =>
  `/r/${(await db(`SELECT token FROM alerts WHERE contact_id = ? ${refId ? 'AND ref_id = ?' : ''} ORDER BY created_at DESC`, contactId, ...(refId ? [refId] : [])))[0]!.token}`;
