/**
 * Accepted measurement shapes. A unit is always required and never guessed.
 * Ranges only reject values that cannot be a real reading; they are not
 * clinical limits and nothing here interprets a result.
 */
export const MEASUREMENTS = {
  blood_pressure: { label: 'Blood pressure', units: ['mmHg', 'kPa'], fields: ['systolic', 'diastolic'], range: [1, 400] },
  blood_glucose: { label: 'Blood glucose', units: ['mg/dL', 'mmol/L'], fields: ['value'], range: [0.1, 2000] },
  oxygen_saturation: { label: 'Oxygen level', units: ['%'], fields: ['value'], range: [1, 100] },
  temperature: { label: 'Temperature', units: ['°F', '°C'], fields: ['value'], range: [10, 130] },
  weight: { label: 'Weight', units: ['lb', 'kg'], fields: ['value'], range: [0.2, 1500] },
  heart_rate: { label: 'Heart rate', units: ['bpm'], fields: ['value'], range: [1, 400] },
  /** Only from a device. The result is the device's own words, in `note`; the heart rate may be missing. */
  ecg: { label: 'ECG', units: ['bpm'], fields: [], range: [1, 400] },
} as const;
export type MeasurementType = keyof typeof MEASUREMENTS;
export const MEASUREMENT_TYPES = Object.keys(MEASUREMENTS) as MeasurementType[];

export interface Reading {
  type: MeasurementType;
  values: Record<string, number>;
  unit: string;
  /** What the device said about the reading, such as its ECG result. */
  note?: string;
  /** Null when the device did not supply a time. */
  measuredAt: number | null;
}

/** Returns a problem description, or null when the reading is well formed. */
export function validateReading(r: Pick<Reading, 'type' | 'values' | 'unit' | 'note'>): string | null {
  if (!Object.hasOwn(MEASUREMENTS, r.type)) return 'Unknown measurement type';
  const spec = MEASUREMENTS[r.type];
  const fields: readonly string[] = r.type === 'ecg' && 'value' in r.values ? ['value'] : spec.fields;
  if (r.type === 'ecg' && !r.note) return 'Missing the ECG result';
  if (!(spec.units as readonly string[]).includes(r.unit)) return `Unit must be one of ${spec.units.join(', ')}`;
  for (const f of fields) {
    const v = r.values[f];
    if (typeof v !== 'number' || !Number.isFinite(v)) return `Missing ${f}`;
    if (v < spec.range[0] || v > spec.range[1]) return `${f} is not a possible reading`;
  }
  const extra = Object.keys(r.values).find((k) => !fields.includes(k));
  return extra ? `Unexpected field ${extra}` : null;
}

export function formatReading(r: Pick<Reading, 'type' | 'values' | 'unit' | 'note'>): string {
  if (r.type === 'ecg') return [r.note, r.values.value && `${r.values.value} bpm`].filter(Boolean).join(', ');
  const v = r.type === 'blood_pressure' ? `${r.values.systolic}/${r.values.diastolic}` : String(r.values.value);
  return r.unit === '%' ? `${v}%` : `${v} ${r.unit}`;
}
