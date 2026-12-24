import { b64url, unb64 } from './crypto';

/**
 * Messages to the Android app through Google Firebase, which is what makes a
 * closed app ring. The administrator adds the service account in the dashboard.
 */
export interface ServiceAccount { project_id: string; client_email: string; private_key: string }

export function parseAccount(text: string): ServiceAccount | null {
  try {
    const a = JSON.parse(text);
    const ok = a.type === 'service_account' && /^[a-z0-9-]{4,40}$/.test(a.project_id) && /^[^\s@]+@[a-z0-9.-]+\.gserviceaccount\.com$/.test(a.client_email)
      && /^-----BEGIN PRIVATE KEY-----/.test(a.private_key);
    return ok ? { project_id: a.project_id, client_email: a.client_email, private_key: a.private_key } : null;
  } catch {
    return null;
  }
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
let cached: { account: string; token: string; until: number } | undefined;
export const forgetToken = () => { cached = undefined; };

export async function accessToken(a: ServiceAccount, signal: AbortSignal): Promise<string> {
  const now = Date.now();
  if (cached && cached.account === a.client_email && cached.until > now) return cached.token;
  const der = unb64(a.private_key.replace(/-----[^-]+-----|\s/g, ''));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const enc = new TextEncoder();
  const part = (v: unknown) => b64url(enc.encode(JSON.stringify(v)));
  const iat = Math.floor(now / 1000);
  const claims = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iss: a.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: TOKEN_URL, iat, exp: iat + 3600 })}`;
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(claims)));
  const r = await fetch(TOKEN_URL, {
    method: 'POST', signal,
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${claims}.${b64url(signature)}` }),
  });
  if (!r.ok) throw new Error(`Google sign-in failed (${r.status})`);
  const { access_token, expires_in } = await r.json() as { access_token: string; expires_in: number };
  cached = { account: a.client_email, token: access_token, until: now + (expires_in - 300) * 1000 };
  return access_token;
}

export interface FcmMessage { title: string; body: string; channel: string; category?: string; data: Record<string, unknown> }

/** Data only, so the app builds the notification itself and adds the answer buttons. */
export async function sendFcm(a: ServiceAccount, token: string, m: FcmMessage, signal: AbortSignal): Promise<Response> {
  return fetch(`https://fcm.googleapis.com/v1/projects/${a.project_id}/messages:send`, {
    method: 'POST', signal,
    headers: { authorization: `Bearer ${await accessToken(a, signal)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ message: {
      token, android: { priority: 'HIGH', ttl: '3600s' },
      data: { title: m.title, message: m.body, channelId: m.channel, body: JSON.stringify(m.data), ...(m.category ? { categoryId: m.category } : {}) },
    } }),
  });
}
