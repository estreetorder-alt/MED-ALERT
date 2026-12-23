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
} as const;
export type MeasurementType = keyof typeof MEASUREMENTS;
export const MEASUREMENT_TYPES = Object.keys(MEASUREMENTS) as MeasurementType[];

export interface Reading {
  type: MeasurementType;
  values: Record<string, number>;
  unit: string;
  /** Null when the device did not supply a time. */
  measuredAt: number | null;
}

/** Returns a problem description, or null when the reading is well formed. */
export function validateReading(r: Pick<Reading, 'type' | 'values' | 'unit'>): string | null {
  const spec = MEASUREMENTS[r.type];
  if (!spec) return 'Unknown measurement type';
  if (!(spec.units as readonly string[]).includes(r.unit)) return `Unit must be one of ${spec.units.join(', ')}`;
  for (const f of spec.fields) {
    const v = r.values[f];
    if (typeof v !== 'number' || !Number.isFinite(v)) return `Missing ${f}`;
    if (v < spec.range[0] || v > spec.range[1]) return `${f} is not a possible reading`;
  }
  const extra = Object.keys(r.values).find((k) => !(spec.fields as readonly string[]).includes(k));
  return extra ? `Unexpected field ${extra}` : null;
}

export function formatReading(r: Pick<Reading, 'type' | 'values' | 'unit'>): string {
  const v = r.type === 'blood_pressure' ? `${r.values.systolic}/${r.values.diastolic}` : String(r.values.value);
  return r.unit === '%' ? `${v}%` : `${v} ${r.unit}`;
}
