/** One vocabulary for everything a phone, watch, accessory or cloud API can report. */
export const EVENT_TYPES = [
  'CHECK_IN_CONFIRMED', 'CHECK_IN_SNOOZED', 'CHECK_IN_MISSED',
  'MEDICATION_CONFIRMED', 'MEDICATION_SKIPPED', 'MEDICATION_SNOOZED', 'MEDICATION_MISSED',
  'SOS_ACTIVATED', 'SOS_CANCELLED', 'SOS_RESOLVED', 'FALL_DETECTED',
  'DEVICE_CONNECTED', 'DEVICE_DISCONNECTED', 'DEVICE_BATTERY_LOW',
  'HEALTH_MEASUREMENT_RECEIVED', 'DEVICE_SYNC_FAILED',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Events a connected device may submit. Safety confirmations are deliberately excluded. */
export const DEVICE_EVENT_TYPES = [
  'SOS_ACTIVATED', 'FALL_DETECTED', 'DEVICE_CONNECTED', 'DEVICE_DISCONNECTED',
  'DEVICE_BATTERY_LOW', 'HEALTH_MEASUREMENT_RECEIVED', 'DEVICE_SYNC_FAILED',
] as const satisfies readonly EventType[];

export const DEVICE_CATEGORIES = [
  'smartwatch', 'medical_alert', 'medical_monitor', 'smart_ring',
  'fitness_tracker', 'smart_home', 'emergency_accessory',
] as const;
export type DeviceCategory = (typeof DEVICE_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<DeviceCategory, string> = {
  smartwatch: 'Smartwatches',
  medical_alert: 'Medical Alert Devices',
  medical_monitor: 'Medical Monitors',
  smart_ring: 'Smart Rings',
  fitness_tracker: 'Fitness Trackers',
  smart_home: 'Smart Home Devices',
  emergency_accessory: 'Emergency Accessories',
};

export const COMPAT_LABELS = {
  full: 'Fully Supported',
  partial: 'Partially Supported',
  experimental: 'Experimental',
  none: 'Not Supported',
} as const;
export type Compatibility = keyof typeof COMPAT_LABELS;
