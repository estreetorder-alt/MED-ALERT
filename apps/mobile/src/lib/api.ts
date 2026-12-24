import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? (Constants.expoConfig?.extra?.apiUrl as string);
export const SITE_URL = process.env.EXPO_PUBLIC_SITE_URL ?? 'http://localhost:3000';
export const newId = () => Crypto.randomUUID();

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
  get offline() { return this.status === 0; }
}

const TOKEN = 'session';
const secure = Platform.OS !== 'web';
let token: string | null | undefined;
let onSignedOut = () => {};
export const setSignedOutHandler = (f: () => void) => { onSignedOut = f; };

export async function getToken() {
  // Reminders can be answered while the phone is locked, so the key must be readable then.
  token ??= secure ? await SecureStore.getItemAsync(TOKEN) : sessionStorage.getItem(TOKEN) ?? await AsyncStorage.getItem(TOKEN);
  return token;
}
/** Without "remember me" the key lives only until the app or browser tab is closed. */
export async function setToken(value: string | null, remember = true) {
  token = value;
  if (!secure) {
    sessionStorage.removeItem(TOKEN);
    if (value && !remember) sessionStorage.setItem(TOKEN, value);
    return value && remember ? AsyncStorage.setItem(TOKEN, value) : AsyncStorage.removeItem(TOKEN);
  }
  return value && remember
    ? SecureStore.setItemAsync(TOKEN, value, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY })
    : SecureStore.deleteItemAsync(TOKEN);
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const t = await getToken();
  let res: Response;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 15_000);
  try {
    res = await fetch(`${API_URL}/v1${path}`, {
      method, signal: abort.signal,
      headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'offline', 'You appear to be offline.');
  } finally {
    clearTimeout(timer);
  }
  const data = await res.json().catch(() => null);
  if (res.ok) return data as T;
  if (res.status === 401 && t) { await setToken(null); onSignedOut(); }
  throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? 'Something went wrong. Please try again.');
}

// Answers given without a connection wait here and keep the time they were given.
const QUEUE = 'pending-answers';
interface Pending { path: string; body: { eventId: string; occurredAt: number } }
let chain: Promise<unknown> = Promise.resolve();
/** Run queue edits one after another so two answers cannot overwrite each other. */
const locked = <T,>(work: () => Promise<T>): Promise<T> => {
  const run = chain.then(work, work);
  chain = run.catch(() => {});
  return run;
};
const readQueue = async (): Promise<Pending[]> => JSON.parse((await AsyncStorage.getItem(QUEUE)) ?? '[]');
export const pendingCount = async () => (await readQueue()).length;
export const dropPending = (eventId: string) => locked(async () => AsyncStorage.setItem(QUEUE, JSON.stringify((await readQueue()).filter((p) => p.body.eventId !== eventId))));
export const clearPending = () => locked(() => AsyncStorage.removeItem(QUEUE));

export type Delivery<T> = { sent: true; data: T } | { sent: false };
export async function answer<T = unknown>(path: string, body: { eventId?: string; [key: string]: unknown }): Promise<Delivery<T>> {
  const full = { eventId: newId(), occurredAt: Date.now(), ...body };
  // Saved first: if the app is closed mid-request the answer still goes out next time.
  await locked(async () => AsyncStorage.setItem(QUEUE, JSON.stringify([...(await readQueue()), { path, body: full }])));
  try {
    const data = await api<T>('POST', path, full);
    await dropPending(full.eventId);
    return { sent: true, data };
  } catch (e) {
    if (e instanceof ApiError && (e.offline || e.status >= 500)) return { sent: false };
    await dropPending(full.eventId);
    throw e;
  }
}

let flushing = false;
export async function flushAnswers(): Promise<boolean> {
  if (flushing || !(await getToken())) return false;
  flushing = true;
  let any = false;
  try {
    for (const p of await readQueue()) {
      try {
        await api('POST', p.path, p.body);
      } catch (e) {
        if (!(e instanceof ApiError) || e.offline || e.status >= 500 || e.status === 401 || e.status === 429) break;
      }
      any = true;
      await dropPending(p.body.eventId);
    }
  } finally {
    flushing = false;
  }
  return any;
}

/** Last good copy of a screen, so the app still opens to something useful offline. */
export const cache = {
  get: async <T,>(path: string): Promise<T | null> => JSON.parse((await AsyncStorage.getItem(`cache:${path}`)) ?? 'null'),
  set: (path: string, value: unknown) => AsyncStorage.setItem(`cache:${path}`, JSON.stringify(value)),
  clear: async () => AsyncStorage.multiRemove((await AsyncStorage.getAllKeys()).filter((k) => k.startsWith('cache:'))),
};
export async function installId() {
  const saved = await AsyncStorage.getItem('install-id');
  if (saved) return saved;
  const id = newId();
  await AsyncStorage.setItem('install-id', id);
  return id;
}
