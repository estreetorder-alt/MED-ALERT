import { BATTERY, BTHOME_SERVICE, BUTTON_SERVICE, decodeGatt, GATT, GLUCOSE_CONTROL, OXIMETER_LIVE } from '@medalert/shared';
import { PermissionsAndroid, Platform } from 'react-native';
import BleManager, { BleState, type Peripheral } from 'react-native-ble-manager';
import type { Found, Listener, MonitorType, Stop } from './bluetooth-types';

/** Bluetooth in the phone apps. The browser version is in bluetooth.web.ts. */
export const bluetoothSupported = () => true;
const hex = (id: number) => id.toString(16).padStart(4, '0');
/** Libraries give the same id as 2a35 or as 00002a35-0000-1000-8000-00805f9b34fb. */
const is = (uuid: string, id: number) => uuid.toLowerCase() === hex(id) || uuid.toLowerCase().startsWith(`0000${hex(id)}-`);

async function ready() {
  if (Platform.OS === 'android') {
    const p = PermissionsAndroid.PERMISSIONS;
    const need = Platform.Version >= 31 ? [p.BLUETOOTH_SCAN, p.BLUETOOTH_CONNECT] : [p.ACCESS_FINE_LOCATION];
    const got = await PermissionsAndroid.requestMultiple(need);
    if (need.some((x) => got[x] !== 'granted')) throw new Error('MED ALERT needs permission to use Bluetooth. You can allow it in your phone\'s settings, under Apps.');
  }
  await BleManager.start({ showAlert: true });
  if (await BleManager.checkState() === BleState.On) return;
  if (Platform.OS === 'android') await BleManager.enableBluetooth().catch(() => { throw new Error('Please turn on Bluetooth and try again.'); });
  else {
    // An iPhone reports the state a moment after the start.
    await new Promise((r) => { setTimeout(r, 800); });
    if (await BleManager.checkState() !== BleState.On) throw new Error('Please turn on Bluetooth and try again.');
  }
}

function describe(p: Peripheral): Found {
  const data = Object.entries(p.advertising.serviceData ?? {}).find(([uuid]) => is(uuid, BTHOME_SERVICE))?.[1]?.bytes;
  return { id: p.id, name: p.name ?? p.advertising.localName ?? '', broadcasts: !!data, encrypted: !!data && (data[0]! & 1) === 1 };
}
async function scan(accept: (p: Peripheral, f: Found) => boolean, serviceUUIDs: string[], onFound: (f: Found) => void): Promise<Stop> {
  await ready();
  const seen = new Set<string>();
  const sub = BleManager.onDiscoverPeripheral((p) => {
    const f = describe(p);
    if (seen.has(p.id) || !accept(p, f)) return;
    seen.add(p.id);
    onFound(f);
  });
  await BleManager.scan({ serviceUUIDs, seconds: 0, allowDuplicates: true, scanMode: 2 });
  return () => { sub.remove(); BleManager.stopScan().catch(() => {}); };
}
export const findMonitors = (type: MonitorType, onFound: (f: Found) => void) => scan(() => true, [hex(GATT[type].service)], onFound);
/** Buttons and sensors. Many cheap buttons only give themselves away by their name. */
export const findButtons = (onFound: (f: Found) => void) => scan(
  (p, f) => f.broadcasts || (p.advertising.serviceUUIDs ?? []).some((u) => is(u, BUTTON_SERVICE)) || /itag|button|sos|panic/i.test(f.name), [], onFound);

/** True if the button reports presses in the common way, so the phone will hear it. */
export async function isSimpleButton(id: string): Promise<boolean> {
  await BleManager.connect(id);
  try {
    const { characteristics = [] } = await BleManager.retrieveServices(id);
    return characteristics.some((c) => is(c.service, BUTTON_SERVICE));
  } finally {
    await BleManager.disconnect(id).catch(() => {});
  }
}

/**
 * Stays with one monitor until stopped. Most monitors switch their Bluetooth on
 * only for a moment after a measurement, so it keeps trying to connect.
 */
export async function listen(type: MonitorType, id: string, on: Listener): Promise<Stop> {
  await ready();
  const { service, measurement } = GATT[type];
  let stopped = false;
  let wake = () => {};
  const subs = [
    BleManager.onDidUpdateValueForCharacteristic(({ peripheral, characteristic, value }) => {
      if (peripheral !== id) return;
      const live = is(characteristic, OXIMETER_LIVE);
      if (!live && !is(characteristic, measurement)) return;
      const r = decodeGatt(type, Uint8Array.from(value), live);
      if (r) on.onReading(r);
    }),
    BleManager.onDisconnectPeripheral(({ peripheral }) => { if (peripheral === id) wake(); }),
  ];
  const session = async () => {
    await BleManager.connect(id);
    const gone = new Promise<void>((r) => { wake = r; });
    const { characteristics = [] } = await BleManager.retrieveServices(id);
    const has = (s: number, c: number) => characteristics.some((x) => is(x.service, s) && is(x.characteristic, c));
    const sources = [measurement, ...(type === 'oxygen_saturation' ? [OXIMETER_LIVE] : [])].filter((c) => has(service, c));
    if (!sources.length) { on.onProblem('This device does not send its readings in the standard way, so it only works with its own app.'); stopped = true; return; }
    for (const c of sources) await BleManager.startNotification(id, hex(service), hex(c));
    on.onState('connected');
    if (type === 'blood_glucose') {
      await BleManager.startNotification(id, hex(service), hex(GLUCOSE_CONTROL.characteristic));
      await BleManager.write(id, hex(service), hex(GLUCOSE_CONTROL.characteristic), [...GLUCOSE_CONTROL.lastRecord]);
    }
    if (has(BATTERY.service, BATTERY.measurement)) await BleManager.read(id, hex(BATTERY.service), hex(BATTERY.measurement)).then(([level]) => { if (level !== undefined && level <= 100) on.onBattery(level); }, () => {});
    if (!stopped) await gone;
  };
  (async () => {
    while (!stopped) {
      on.onState('searching');
      await session().catch((e) => console.log('Monitor', type, String(e)));
      if (!stopped) await new Promise((r) => { setTimeout(r, 1000); });
    }
    await BleManager.disconnect(id).catch(() => {});
  })();
  return () => { stopped = true; subs.forEach((s) => s.remove()); wake(); BleManager.disconnect(id).catch(() => {}); };
}
