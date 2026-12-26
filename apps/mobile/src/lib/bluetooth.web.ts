import { BATTERY, decodeGatt, GATT, GLUCOSE_CONTROL, OXIMETER_LIVE } from '@medalert/shared';
import type { Found, Listener, MonitorType, Stop } from './bluetooth-types';

/**
 * Bluetooth in the browser app: Chrome and Edge on Windows, Mac and Android.
 * Safari and every iPhone browser do not have it. The browser shows its own
 * list of devices, and only after a tap.
 */
const bluetooth = () => (navigator as any).bluetooth;
export const bluetoothSupported = () => !!bluetooth();
/** Devices picked since the page was opened. The browser forgets them after that. */
const picked = new Map<string, any>();

async function pick(type: MonitorType) {
  const device = await bluetooth().requestDevice({ filters: [{ services: [GATT[type].service] }], optionalServices: [BATTERY.service] })
    .catch((e: Error) => { throw new Error(e.name === 'NotFoundError' ? 'No device was chosen. Turn your monitor on and try again.' : 'Bluetooth is off or not allowed in this browser.'); });
  picked.set(device.id, device);
  return device;
}
export async function findMonitors(type: MonitorType, onFound: (f: Found) => void): Promise<Stop> {
  const d = await pick(type);
  onFound({ id: d.id, name: d.name ?? '', broadcasts: false, encrypted: false });
  return () => {};
}
export const findButtons = async (_onFound: (f: Found) => void): Promise<Stop> => { throw new Error('Buttons connect through the Android app.'); };
export const isSimpleButton = async (_id: string) => false;

export async function listen(type: MonitorType, id: string, on: Listener): Promise<Stop> {
  const device = picked.get(id) ?? await pick(type);
  let stopped = false;
  let wake = () => {};
  const left = () => wake();
  device.addEventListener('gattserverdisconnected', left);
  const watch = async (service: any, characteristic: number, handle: (v: DataView) => void) => {
    const c = await service.getCharacteristic(characteristic);
    c.addEventListener('characteristicvaluechanged', (e: any) => { if (!stopped) handle(e.target.value); });
    await c.startNotifications();
    return c;
  };
  const session = async () => {
    const server = await device.gatt.connect();
    const gone = new Promise<void>((r) => { wake = r; });
    const service = await server.getPrimaryService(GATT[type].service);
    const read = (live: boolean) => (v: DataView) => {
      const r = decodeGatt(type, new Uint8Array(v.buffer, v.byteOffset, v.byteLength), live);
      if (r) on.onReading(r);
    };
    const main = await watch(service, GATT[type].measurement, read(false)).catch((e) => { if (type !== 'oxygen_saturation') throw e; });
    // An oximeter has one of the two, or both.
    if (type === 'oxygen_saturation') await watch(service, OXIMETER_LIVE, read(true)).catch((e) => { if (!main) throw e; });
    on.onState('connected');
    if (type === 'blood_glucose') await (await watch(service, GLUCOSE_CONTROL.characteristic, () => {})).writeValue(Uint8Array.from(GLUCOSE_CONTROL.lastRecord));
    await server.getPrimaryService(BATTERY.service).then((s: any) => s.getCharacteristic(BATTERY.measurement)).then((c: any) => c.readValue())
      .then((v: DataView) => { if (v.getUint8(0) <= 100) on.onBattery(v.getUint8(0)); }, () => {});
    if (!stopped) await gone;
  };
  (async () => {
    while (!stopped) {
      on.onState('searching');
      await session().catch((e) => console.log('Monitor', type, String(e)));
      if (!stopped) await new Promise((r) => { setTimeout(r, 1000); });
    }
  })();
  return () => { stopped = true; device.removeEventListener('gattserverdisconnected', left); wake(); device.gatt.disconnect(); };
}
