import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { api, ApiError, cache, clearPending, flushAnswers, getToken, setSignedOutHandler, setToken } from './api';
import { deviceWatch } from '../../modules/device-watch';
import { dropBrowserPush, startServiceWorker } from './browser';
import { forgetHealthConnect, syncHealthConnect } from './health-connect';
import { stopLive } from './live';
import { forgetPhotos } from './photos';
import { clearPhoneReminders, ringNewAlerts, syncPhone } from './reminders';

interface Session {
  status: 'loading' | 'out' | 'in';
  signIn: (token: string, remember?: boolean, fresh?: boolean) => Promise<void>;
  /** Just signed up, so the first questions come before Home. */
  fresh: boolean;
  setUp: () => void;
  signOut: () => Promise<void>;
  /** Changes whenever data may be stale; screens reload on it. */
  version: number;
  /** Call after changing schedules or answering, so the phone's own alarms match. */
  changed: () => void;
}
const Context = createContext<Session>(null!);
export const useSession = () => use(Context);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Session['status']>('loading');
  const [version, setVersion] = useState(0);
  const [fresh, setFresh] = useState(false);

  const refresh = useCallback(async () => {
    if (!(await getToken())) return;
    await flushAnswers();
    setVersion((v) => v + 1);
    // Kept on the phone so an SOS can still text and call them without internet.
    await api('GET', '/me/contacts').then((c) => cache.set('/me/contacts', c)).catch(() => {});
    deviceWatch?.resume();
    syncHealthConnect().catch((e) => { if (!(e instanceof ApiError)) console.warn('Health Connect sync failed', e); });
    await syncPhone().catch((e) => { if (!(e instanceof ApiError)) console.warn('Reminder sync failed', e); });
  }, []);
  const leave = useCallback(async () => {
    setStatus('out');
    forgetPhotos();
    deviceWatch?.clear();
    await Promise.all([setToken(null), cache.clear(), clearPending(), clearPhoneReminders(), forgetHealthConnect(), stopLive().catch(() => {}), dropBrowserPush().catch(() => {})]);
  }, []);

  useEffect(() => {
    setSignedOutHandler(leave);
    getToken().then((t) => { setStatus(t ? 'in' : 'out'); if (t) refresh(); else clearPhoneReminders(); });
    startServiceWorker(refresh);
    const app = AppState.addEventListener('change', (s) => { if (s === 'active') refresh(); });
    const timer = setInterval(() => {
      flushAnswers().then((sent) => { if (sent) setVersion((v) => v + 1); });
      if (AppState.currentState === 'active') ringNewAlerts().catch(() => {});
    }, 20_000);
    return () => { app.remove(); clearInterval(timer); };
  }, [leave, refresh]);

  const value = useMemo<Session>(() => ({
    status, version, fresh, changed: refresh, setUp: () => setFresh(false),
    signIn: async (t, remember, isNew = false) => { await setToken(t, remember); setFresh(isNew); setStatus('in'); },
    signOut: async () => { await api('POST', '/auth/sign-out').catch(() => {}); await leave(); },
  }), [status, version, fresh, refresh, leave]);
  return <Context value={value}>{children}</Context>;
}

export interface Loaded<T> { data: T | null; error: string | null; offline: boolean; reload: () => Promise<void> }

/** Load a path whenever the screen is shown. Shows the last saved copy while loading or offline. */
export function useLoad<T>(path: string, everyMs?: number): Loaded<T> {
  const { version } = useSession();
  const [state, setState] = useState<{ data: T | null; error: string | null; offline: boolean }>({ data: null, error: null, offline: false });
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const run = ++latest.current;
    try {
      const data = await api<T>('GET', path);
      if (run !== latest.current) return;
      setState({ data, error: null, offline: false });
      await cache.set(path, data);
    } catch (e) {
      const saved = await cache.get<T>(path);
      if (run !== latest.current) return;
      setState((s) => ({ data: s.data ?? saved, error: (e as Error).message, offline: e instanceof ApiError && e.offline }));
    }
  }, [path]);
  useFocusEffect(useCallback(() => {
    reload();
    const t = everyMs ? setInterval(reload, everyMs) : undefined;
    return () => clearInterval(t);
  }, [reload, everyMs, version]));
  return { ...state, reload };
}
