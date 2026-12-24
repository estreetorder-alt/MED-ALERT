import AsyncStorage from '@react-native-async-storage/async-storage';
import { APP_NAME, colors as k } from '@medalert/shared';
import * as LocalAuth from 'expo-local-authentication';
import { router, usePathname } from 'expo-router';
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, View } from 'react-native';
import { checkPasskey, createPasskey, isWeb, passkeyAvailable } from './browser';
import { useSession } from './session';
import { Button, H1, Icon, P, Screen } from './ui';

/**
 * Asks for a face, fingerprint or phone PIN before showing the app. SOS stays
 * reachable while locked, because getting help must never wait for a sensor.
 */
const KEY = 'app-lock';
const AWAY = 60_000;

interface Lock { available: boolean; on: boolean; turnOn: (name: string) => Promise<void>; turnOff: () => Promise<void> }
const Context = createContext<Lock>(null!);
export const useLock = () => use(Context);

const verify = async (saved: string) => isWeb ? checkPasskey(saved)
  : (await LocalAuth.authenticateAsync({ promptMessage: `Unlock ${APP_NAME}`, cancelLabel: 'Cancel' })).success;
const isAvailable = async () => isWeb ? passkeyAvailable() : (await LocalAuth.getEnrolledLevelAsync()) !== LocalAuth.SecurityLevel.NONE;

export function LockProvider({ children }: { children: ReactNode }) {
  const { status, signOut } = useSession();
  const path = usePathname();
  const [saved, setSaved] = useState<string | null | undefined>(undefined);
  const [available, setAvailable] = useState(false);
  const [locked, setLocked] = useState(false);
  const asking = useRef(false);
  const left = useRef<number | null>(null);

  const unlock = useCallback(async (key: string) => {
    if (asking.current) return;
    asking.current = true;
    try { if (await verify(key)) setLocked(false); } finally { asking.current = false; left.current = null; }
  }, []);

  useEffect(() => {
    isAvailable().then(setAvailable, () => {});
    AsyncStorage.getItem(KEY).then((v) => { setSaved(v); if (v) setLocked(true); });
  }, []);
  // A browser only shows its prompt after a tap, so there the button starts it.
  useEffect(() => { if (locked && saved && status === 'in' && !isWeb && path !== '/sos') unlock(saved); }, [locked, saved, status, unlock]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (status === 'out' && saved) { AsyncStorage.removeItem(KEY); setSaved(null); setLocked(false); }
  }, [status, saved]);
  useEffect(() => {
    const s = AppState.addEventListener('change', (state) => {
      if (asking.current) return; // the prompt itself moves the app to the background
      if (state !== 'active') left.current ??= Date.now();
      else { if (saved && left.current && Date.now() - left.current > AWAY) setLocked(true); left.current = null; }
    });
    return () => s.remove();
  }, [saved]);

  const value = useMemo<Lock>(() => ({
    available, on: !!saved,
    turnOn: async (name) => {
      asking.current = true;
      try {
        const key = isWeb ? await createPasskey(name).catch(() => null) : (await verify('')) ? 'on' : null;
        if (!key) throw new Error('This was not confirmed, so the lock stays off.');
        await AsyncStorage.setItem(KEY, key);
        setSaved(key);
      } finally { asking.current = false; left.current = null; }
    },
    turnOff: async () => {
      if (!saved || !(await verify(saved))) throw new Error('This was not confirmed, so the lock stays on.');
      await AsyncStorage.removeItem(KEY);
      setSaved(null);
    },
  }), [available, saved]);

  const hide = status === 'in' && path !== '/sos' && (saved === undefined || locked);
  return (
    <Context value={value}>
      <View style={{ flex: 1, display: hide ? 'none' : 'flex' }}>{children}</View>
      {hide && saved && (
        <View style={{ flex: 1, backgroundColor: k.sky, justifyContent: 'center' }}>
          <Screen>
            <View style={{ alignItems: 'center', gap: 12, marginTop: 60, marginBottom: 20 }}>
              <Icon name="lock-closed" size={64} />
              <H1>{APP_NAME} is locked</H1>
              <P>Use your face, fingerprint or phone PIN.</P>
            </View>
            <Button big icon="finger-print" label="Unlock" onPress={() => unlock(saved)} />
            <Button big kind="danger" icon="warning" label="SOS: Get help now" onPress={() => router.push('/sos')} />
            <Button kind="secondary" label="Sign in with my password" onPress={signOut} />
          </Screen>
        </View>
      )}
    </Context>
  );
}
