import type { GATT, Reading } from '@medalert/shared';

export type MonitorType = keyof typeof GATT;
/** The kind of reading each model in the device list sends. */
export const MONITORS: Record<string, MonitorType> = {
  'ble-bp': 'blood_pressure', 'ble-glucose': 'blood_glucose', 'ble-oximeter': 'oxygen_saturation', 'ble-thermometer': 'temperature', 'ble-scale': 'weight', 'ble-hr': 'heart_rate',
};
export interface Found {
  id: string; name: string;
  /** It broadcasts in the open BTHome format instead of waiting for a connection. */
  broadcasts: boolean;
  /** It broadcasts, but only its own app can read it. */
  encrypted: boolean;
}
export interface Listener { onReading: (r: Reading) => void; onBattery: (level: number) => void; onState: (s: 'searching' | 'connected') => void; onProblem: (text: string) => void }
export type Stop = () => void;
