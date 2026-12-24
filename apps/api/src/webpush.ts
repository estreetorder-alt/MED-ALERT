import { b64url, unb64url } from './crypto';

/**
 * Reminders for the app installed from a browser, which is how it runs on an
 * iPhone without the App Store. Payload encryption follows RFC 8291 and the
 * sender key (VAPID) follows RFC 8292.
 */
export interface Subscription { endpoint: string; keys: { p256dh: string; auth: string } }

/** Only real push services, so a made-up address cannot make the server call other machines. */
const SERVICES = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$/;

export function parseSubscription(text: string): Subscription | null {
  try {
    const s = JSON.parse(text);
    const url = new URL(s.endpoint);
    if (url.protocol !== 'https:' || url.port || !SERVICES.test(url.hostname)) return null;
    if (unb64url(s.keys.p256dh).length !== 65 || unb64url(s.keys.auth).length !== 16) return null;
    return { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } };
  } catch {
    return null;
  }
}

const enc = new TextEncoder();
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
async function hkdf(salt: Uint8Array, secret: Uint8Array, info: Uint8Array, length: number) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

export async function encrypt(s: Subscription, text: string, salt = crypto.getRandomValues(new Uint8Array(16)), own?: CryptoKeyPair) {
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = own ?? await crypto.subtle.generateKey(curve, true, ['deriveBits']) as CryptoKeyPair;
  const sender = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey) as ArrayBuffer);
  const receiver = unb64url(s.keys.p256dh);
  const theirs = await crypto.subtle.importKey('raw', receiver, curve, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs } as any, pair.privateKey, 256));
  const secret = await hkdf(unb64url(s.keys.auth), shared, join(enc.encode('WebPush: info\0'), receiver, sender), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, secret, enc.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, secret, enc.encode('Content-Encoding: nonce\0'), 12);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, join(enc.encode(text), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, sender.length]), sender, data); // 4096-byte record
}

export const publicKey = (vapid: string) => {
  const { x, y } = JSON.parse(vapid) as { x: string; y: string };
  return b64url(join(new Uint8Array([4]), unb64url(x), unb64url(y)));
};

async function authorization(vapid: string, endpoint: string, contact: string) {
  const jwk = JSON.parse(vapid);
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (v: unknown) => b64url(enc.encode(JSON.stringify(v)));
  const claims = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact })}`;
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(claims));
  return `vapid t=${claims}.${b64url(new Uint8Array(signature))}, k=${publicKey(vapid)}`;
}

export async function sendWebPush(vapid: string, contact: string, s: Subscription, payload: unknown, signal: AbortSignal): Promise<Response> {
  return fetch(s.endpoint, {
    method: 'POST', signal, redirect: 'manual',
    headers: { authorization: await authorization(vapid, s.endpoint, contact), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '3600', urgency: 'high' },
    body: await encrypt(s, JSON.stringify(payload)),
  });
}
