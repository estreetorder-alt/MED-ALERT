import { requireOptionalNativeModule } from 'expo';

export interface WatchedDevice { id: string; address: string; name: string; button: boolean; broadcasts: boolean; url: string }
interface DeviceWatch {
  list(): string[]; add(device: WatchedDevice): void; remove(id: string): void; clear(): void; resume(): void;
  /** The next press within two minutes does not send an SOS. */
  test(): void; cancelTest(): void;
  batteryLimited(): boolean; openBatterySettings(): void;
}
/** Listens for buttons and sensors while the app is closed. Android only, so null everywhere else. */
export const deviceWatch = requireOptionalNativeModule<DeviceWatch>('DeviceWatch');
