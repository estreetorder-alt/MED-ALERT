import type { Env } from './env';

const enc = new TextEncoder();
export const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer)));
export const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (b: Uint8Array) => b64(b).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const randomToken = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));
export const sha256 = async (s: string) => b64(await crypto.subtle.digest('SHA-256', enc.encode(s)));

export async function hmac(key: string | Uint8Array, message: string, hash: 'SHA-256' | 'SHA-1' = 'SHA-256') {
  const raw = typeof key === 'string' ? enc.encode(key) : key;
  const k = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash }, false, ['sign']);
  return b64(await crypto.subtle.sign('HMAC', k, enc.encode(message)));
}

export function safeEqual(a: string, b: string): boolean {
  const [x, y] = [enc.encode(a), enc.encode(b)];
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}

export function randomCode(): string {
  // Reject the top of the range so every code is equally likely.
  const n = new Uint32Array(1);
  do crypto.getRandomValues(n); while (n[0]! >= 4_294_000_000);
  return String(n[0]! % 1_000_000).padStart(6, '0');
}

let cached: { raw: string; key: Promise<CryptoKey> } | undefined;
function dataKey(env: Env) {
  if (cached?.raw !== env.DATA_KEY) {
    const raw = unb64(env.DATA_KEY ?? '');
    if (raw.length !== 32) throw new Error('DATA_KEY must be 32 bytes, base64 encoded');
    cached = { raw: env.DATA_KEY, key: crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) };
  }
  return cached!.key;
}

/** Encrypt JSON. The owner id is authenticated, so ciphertext cannot be moved to another account. */
export async function seal(env: Env, userId: string, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(userId) }, await dataKey(env), enc.encode(JSON.stringify(value)));
  return `v1.${b64(iv)}.${b64(data)}`;
}

export async function open<T>(env: Env, userId: string, sealed: string): Promise<T> {
  const [version, iv, data] = sealed.split('.');
  if (version !== 'v1') throw new Error('Unknown ciphertext version');
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: unb64(iv!), additionalData: enc.encode(userId) }, await dataKey(env), unb64(data!));
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}
