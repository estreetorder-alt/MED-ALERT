import { colors } from '@medalert/shared';
import * as Battery from 'expo-battery';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { api, getToken } from './api';
import { askForLocation, toFix } from './location';

/**
 * Sends the position about once a minute while the person shares it or has an
 * SOS open. Android does it from a service with a visible notification, so it
 * goes on with the screen off. Everywhere else it works while the app is open.
 */
const TASK = 'live-location';
const EVERY = 60_000;
const service = Platform.OS === 'android';

export async function battery(): Promise<{ battery?: number; charging?: boolean }> {
  try {
    const { batteryLevel, batteryState } = await Battery.getPowerStateAsync();
    if (!(batteryLevel >= 0)) return {};
    return { battery: Math.round(batteryLevel * 100), charging: batteryState === Battery.BatteryState.CHARGING || batteryState === Battery.BatteryState.FULL };
  } catch {
    return {}; // iPhone browsers do not tell
  }
}

/** Checked once a minute. The library's own listener does not work in a browser. */
export function useBattery() {
  const [now, setNow] = useState<{ battery?: number; charging?: boolean }>({});
  useEffect(() => {
    const read = () => { battery().then(setNow); };
    read();
    const t = setInterval(read, EVERY);
    return () => clearInterval(t);
  }, []);
  return now;
}

async function send(l: Location.LocationObject) {
  if (!(await getToken())) return stopLive();
  // Offline: the next position a minute from now is better than a stored old one.
  const r = await api<{ wanted: boolean }>('POST', '/sharing/position', { ...toFix(l), ...await battery() }).catch(() => null);
  if (r && !r.wanted) await stopLive();
}

if (service) {
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(TASK, async ({ data }) => {
    const newest = data?.locations?.at(-1);
    if (newest) await send(newest);
  });
}

let timer: ReturnType<typeof setInterval> | undefined;
const now = () => Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).then(send).catch(() => {});

/** False if the person does not allow location. */
export async function startLive(): Promise<boolean> {
  if (!(await askForLocation())) return false;
  if (service) {
    if (!(await Location.hasStartedLocationUpdatesAsync(TASK).catch(() => false))) {
      await Location.startLocationUpdatesAsync(TASK, {
        accuracy: Location.Accuracy.High, timeInterval: EVERY, distanceInterval: 0,
        foregroundService: { notificationTitle: 'Sharing your location', notificationBody: 'Only with the people you chose. Open MED ALERT to stop.', notificationColor: colors.blue },
      });
      now();
    }
  } else if (!timer) {
    timer = setInterval(now, EVERY);
    now();
  }
  return true;
}
export async function stopLive() {
  clearInterval(timer);
  timer = undefined;
  if (service && await Location.hasStartedLocationUpdatesAsync(TASK).catch(() => false)) await Location.stopLocationUpdatesAsync(TASK);
}
/** Match the phone to what the server says, for example after the app was restarted or the time ran out. */
export async function matchLive(wanted: boolean) {
  if (!wanted) return stopLive();
  // Do not ask for permission out of the blue; the screens that start sharing do that.
  if ((await Location.getForegroundPermissionsAsync()).granted) await startLive();
}
