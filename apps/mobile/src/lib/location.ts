import * as Location from 'expo-location';

export interface Fix { lat: number; lng: number; accuracy: number | null; at: number }
export const toFix = (l: Location.LocationObject): Fix => ({ lat: l.coords.latitude, lng: l.coords.longitude, accuracy: l.coords.accuracy, at: Math.round(l.timestamp) });

export const askForLocation = async () => (await Location.requestForegroundPermissionsAsync()).granted;

/** Follow the position while help is being called. The first value may be an older fix and carries its own time. */
export async function followLocation(onFix: (f: Fix) => void): Promise<() => void> {
  if (!(await askForLocation())) return () => {};
  const last = await Location.getLastKnownPositionAsync().catch(() => null);
  if (last) onFix(toFix(last));
  const sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 15_000, distanceInterval: 0 }, (l) => onFix(toFix(l)));
  return () => sub.remove();
}
export async function roughLocation(): Promise<Fix | null> {
  if (!(await askForLocation())) return null;
  return toFix(await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Low }));
}
