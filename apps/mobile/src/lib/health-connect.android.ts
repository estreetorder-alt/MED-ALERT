import type { HealthDevice, Reading } from '@medalert/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking } from 'react-native';
import { FeatureStatus, getFeatureStatus, getGrantedPermissions, getSdkStatus, HealthConnectFeature, initialize, openHealthConnectSettings, readRecords, requestPermission, SdkAvailabilityStatus, type Permission, type RecordResult, type RecordType } from 'react-native-health-connect';
import { api, ApiError, installId } from './api';

/**
 * Android's shared store for health data. Watches, rings and monitors write to
 * it through their own app, and we read what the person allows.
 */
export type HealthConnectState = 'ready' | 'missing' | 'unsupported';
type Item = { eventId: string; reading: Reading };
const DEVICE = 'health-connect-device';
const SENT = 'health-connect-sent';
/** Watches often share hours late, so each run looks back this far. */
const LOOK_BACK = 2 * 86_400_000;
/** Watches measure the heart every few seconds. One value per quarter hour is kept. */
const SLOT = 15 * 60_000;
const PER_REQUEST = 12;

const single = <T extends RecordType>(type: Reading['type'], unit: string, value: (r: RecordResult<T>) => number, places = 1) =>
  (records: RecordResult<T>[]): Item[] => records.map((r) => ({
    eventId: `hc-${r.metadata!.id}`, reading: { type, values: { value: Number(value(r).toFixed(places)) }, unit, measuredAt: Date.parse((r as unknown as { time: string }).time) },
  }));
const KINDS: { [T in RecordType]?: (records: RecordResult<T>[]) => Item[] } = {
  HeartRate: (records) => {
    const slots = new Map<number, { at: number; bpm: number }>();
    for (const s of records.flatMap((r) => r.samples)) {
      const at = Date.parse(s.time);
      const slot = Math.floor(at / SLOT);
      if (at >= (slots.get(slot)?.at ?? 0)) slots.set(slot, { at, bpm: s.beatsPerMinute });
    }
    // The current quarter hour may still get a newer value.
    slots.delete(Math.floor(Date.now() / SLOT));
    return [...slots].map(([slot, s]) => ({ eventId: `hc-heart-${slot}`, reading: { type: 'heart_rate', values: { value: s.bpm }, unit: 'bpm', measuredAt: s.at } }));
  },
  OxygenSaturation: single<'OxygenSaturation'>('oxygen_saturation', '%', (r) => r.percentage),
  BloodPressure: (records) => records.map((r) => ({
    eventId: `hc-${r.metadata!.id}`, reading: { type: 'blood_pressure', unit: 'mmHg', measuredAt: Date.parse(r.time),
      values: { systolic: Math.round(r.systolic.inMillimetersOfMercury), diastolic: Math.round(r.diastolic.inMillimetersOfMercury) } },
  })),
  BloodGlucose: single<'BloodGlucose'>('blood_glucose', 'mg/dL', (r) => r.level.inMilligramsPerDeciliter),
  BodyTemperature: single<'BodyTemperature'>('temperature', '°C', (r) => r.temperature.inCelsius),
  Weight: single<'Weight'>('weight', 'kg', (r) => r.weight.inKilograms, 2),
};
const TYPES = Object.keys(KINDS) as (keyof typeof KINDS)[];

export async function healthConnectState(): Promise<HealthConnectState> {
  const status = await getSdkStatus();
  return status === SdkAvailabilityStatus.SDK_AVAILABLE ? 'ready' : status === SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED ? 'missing' : 'unsupported';
}
/** On Android 13 and earlier it is an app that has to be installed or updated. */
export async function openHealthConnect() {
  if (await healthConnectState() === 'ready') openHealthConnectSettings();
  else await Linking.openURL('https://play.google.com/store/apps/details?id=com.google.android.apps.healthdata');
}

/** Asks for permission and adds one device that stands for everything in Health Connect. */
export async function connectHealthConnect(modelId: string, name: string): Promise<string> {
  await initialize();
  const background = await getFeatureStatus(HealthConnectFeature.READ_HEALTH_DATA_IN_BACKGROUND) === FeatureStatus.AVAILABLE;
  const granted = await requestPermission([
    ...TYPES.map((recordType): Permission => ({ accessType: 'read', recordType })),
    ...(background ? [{ accessType: 'read', recordType: 'BackgroundAccessPermission' } as const] : []),
  ]);
  if (!granted.some((p) => (TYPES as string[]).includes(p.recordType))) throw new Error('Nothing was allowed, so there is nothing to read. Try again and turn on what you want to share.');
  const d = await api<HealthDevice>('POST', '/devices', { modelId, name, hardwareId: `health-connect:${await installId()}` });
  await AsyncStorage.setItem(DEVICE, d.id);
  await AsyncStorage.removeItem(SENT);
  await syncHealthConnect();
  return d.id;
}
export const forgetHealthConnect = () => AsyncStorage.multiRemove([DEVICE, SENT]);

let running: Promise<number> | null = null;
/** Sends what is new. Returns how many readings were added. */
export function syncHealthConnect(): Promise<number> {
  running ??= sync().finally(() => { running = null; });
  return running;
}
async function sync(): Promise<number> {
  const deviceId = await AsyncStorage.getItem(DEVICE);
  if (!deviceId || await healthConnectState() !== 'ready') return 0;
  await initialize();
  const allowed = new Set((await getGrantedPermissions()).map((p) => p.recordType as string));
  const startTime = new Date(Date.now() - LOOK_BACK).toISOString();
  const items: Item[] = [];
  for (const type of TYPES.filter((t) => allowed.has(t))) {
    const records: RecordResult<typeof type>[] = [];
    let pageToken: string | undefined;
    do {
      const page = await readRecords(type, { timeRangeFilter: { operator: 'after', startTime }, ascendingOrder: false, ...(pageToken ? { pageToken } : {}) });
      records.push(...page.records as RecordResult<typeof type>[]);
      pageToken = page.pageToken || undefined;
    } while (pageToken && records.length < 5000);
    items.push(...(KINDS[type] as (r: unknown[]) => Item[])(records));
  }
  const before = new Set<string>(JSON.parse((await AsyncStorage.getItem(SENT)) ?? '[]'));
  // Only ids that can still come back are worth remembering.
  const sent = items.map((i) => i.eventId).filter((id) => before.has(id));
  const fresh = items.filter((i) => !before.has(i.eventId)).sort((a, b) => a.reading.measuredAt! - b.reading.measuredAt!);
  let stored = 0;
  try {
    for (let i = 0; i < fresh.length; i += PER_REQUEST) {
      const readings = fresh.slice(i, i + PER_REQUEST);
      stored += (await api<{ stored: number }>('POST', `/devices/${deviceId}/readings`, { readings })).stored;
      sent.push(...readings.map((r) => r.eventId));
    }
  } catch (e) {
    // Removed in the app on another phone.
    if (e instanceof ApiError && e.status === 404) { await forgetHealthConnect(); return stored; }
    throw e;
  } finally {
    if (await AsyncStorage.getItem(DEVICE)) await AsyncStorage.setItem(SENT, JSON.stringify(sent));
  }
  return stored;
}
