import { Platform } from 'react-native';
import { api } from './api';

/** What the app can do when it runs in a browser or from an iPhone Home Screen. */
export const isWeb = Platform.OS === 'web';
export const isIphoneBrowser = isWeb && typeof navigator !== 'undefined'
  && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
const installed = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
/** An iPhone only allows notifications after the app is on the Home Screen. */
export const needsHomeScreen = () => isIphoneBrowser && !installed();
export const pushSupported = () => isWeb && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export function startServiceWorker(onRefresh: () => void) {
  if (!isWeb || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('Service worker failed', e));
  navigator.serviceWorker.addEventListener('message', onRefresh);
}

/** This browser's push address, ready to send to the server. */
export async function browserPushToken(): Promise<string | null> {
  if (!pushSupported() || Notification.permission !== 'granted') return null;
  const { key } = await api<{ key: string | null }>('GET', '/push-key');
  if (!key) return null;
  const { pushManager } = await navigator.serviceWorker.ready;
  const options = { userVisibleOnly: true, applicationServerKey: key };
  const subscription = await pushManager.subscribe(options).catch(async () => {
    // An address made with an older server key has to be replaced.
    await (await pushManager.getSubscription())?.unsubscribe();
    return pushManager.subscribe(options);
  });
  const { endpoint, keys } = subscription.toJSON();
  return JSON.stringify({ endpoint, keys });
}
export async function dropBrowserPush() {
  if (!pushSupported()) return;
  const registration = await navigator.serviceWorker.getRegistration();
  await (await registration?.pushManager.getSubscription())?.unsubscribe();
}

// Face ID, Touch ID, Android fingerprint and Windows Hello, through a passkey that stays on this device.
const bytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
export const passkeyAvailable = async () => isWeb && 'PublicKeyCredential' in window && PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
export async function createPasskey(name: string): Promise<string> {
  const made = await navigator.credentials.create({ publicKey: {
    challenge: bytes(32), rp: { name: 'MED ALERT' }, user: { id: bytes(16), name, displayName: name },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' }, timeout: 60_000,
  } }) as PublicKeyCredential;
  return btoa(String.fromCharCode(...new Uint8Array(made.rawId)));
}
export const checkPasskey = (id: string) => navigator.credentials.get({ publicKey: {
  challenge: bytes(32), userVerification: 'required', timeout: 60_000,
  allowCredentials: [{ type: 'public-key', id: Uint8Array.from(atob(id), (c) => c.charCodeAt(0)), transports: ['internal'] }],
} }).then(() => true, () => false);
