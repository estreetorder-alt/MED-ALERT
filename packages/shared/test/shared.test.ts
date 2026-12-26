import { describe, expect, it } from 'vitest';
import { decodeGatt, EVERY_DAY, nextOccurrence, sfloat, validateReading, formatReading } from '../src';

const NY = 'America/New_York';
const iso = (n: number | null) => (n === null ? null : new Date(n).toISOString());
const at = (s: string) => Date.parse(s);

describe('nextOccurrence', () => {
  it('finds later today, then tomorrow', () => {
    expect(iso(nextOccurrence('09:00', EVERY_DAY, NY, at('2026-12-23T13:00:00Z')))).toBe('2026-12-23T14:00:00.000Z');
    expect(iso(nextOccurrence('09:00', EVERY_DAY, NY, at('2026-12-23T14:00:00Z')))).toBe('2026-12-24T14:00:00.000Z');
  });
  it('uses the local weekday, not the UTC one', () => {
    // Wed 23:30 New York is already Thursday in UTC.
    expect(iso(nextOccurrence('23:30', 1 << 3, NY, at('2026-12-23T20:00:00Z')))).toBe('2026-12-24T04:30:00.000Z');
  });
  it('keeps wall-clock time across daylight saving changes', () => {
    expect(iso(nextOccurrence('09:00', EVERY_DAY, NY, at('2027-03-13T20:00:00Z')))).toBe('2027-03-14T13:00:00.000Z');
    expect(iso(nextOccurrence('09:00', EVERY_DAY, NY, at('2026-10-31T20:00:00Z')))).toBe('2026-11-01T14:00:00.000Z');
  });
  it('does not lose a reminder in the skipped hour or repeat it in the doubled hour', () => {
    expect(iso(nextOccurrence('02:30', EVERY_DAY, NY, at('2027-03-14T05:00:00Z')))).toBe('2027-03-14T07:30:00.000Z');
    const first = nextOccurrence('01:30', EVERY_DAY, NY, at('2026-11-01T04:00:00Z'))!;
    expect(iso(first)).toBe('2026-11-01T05:30:00.000Z');
    expect(iso(nextOccurrence('01:30', EVERY_DAY, NY, first))).toBe('2026-11-02T06:30:00.000Z');
  });
  it('handles half-hour zones and no days', () => {
    expect(iso(nextOccurrence('08:00', EVERY_DAY, 'Asia/Kolkata', at('2026-12-23T00:00:00Z')))).toBe('2026-12-23T02:30:00.000Z');
    expect(nextOccurrence('08:00', 0, NY, 0)).toBeNull();
  });
});

describe('Bluetooth decoders', () => {
  const b = (...n: number[]) => new Uint8Array(n);
  it('decodes blood pressure with a timestamp', () => {
    const r = decodeGatt('blood_pressure', b(0x02, 0x78, 0, 0x50, 0, 0x5d, 0, 0xea, 0x07, 12, 23, 9, 5, 0));
    expect(r).toEqual({ type: 'blood_pressure', values: { systolic: 120, diastolic: 80 }, unit: 'mmHg', measuredAt: new Date(2026, 11, 23, 9, 5).getTime() });
    expect(formatReading(r!)).toBe('120/80 mmHg');
  });
  it('keeps the unit the device sent', () => {
    expect(decodeGatt('temperature', b(0x01, 0xda, 0x03, 0, 0xff))).toMatchObject({ values: { value: 98.6 }, unit: '°F' });
    expect(decodeGatt('temperature', b(0x00, 0x72, 0x01, 0, 0xff))).toMatchObject({ values: { value: 37 }, unit: '°C' });
    expect(decodeGatt('weight', b(0x00, 0x80, 0x3e))).toMatchObject({ values: { value: 80 }, unit: 'kg' });
  });
  it('decodes glucose in both unit families', () => {
    const head = (flags: number) => [flags, 1, 0, 0xea, 0x07, 12, 23, 9, 0, 0];
    // 100 mg/dL = 0.001 kg/L = 100e-5
    expect(decodeGatt('blood_glucose', b(...head(0x02), 100, 0xb0, 0x11))).toMatchObject({ values: { value: 100 }, unit: 'mg/dL' });
    // 5.5 mmol/L = 55e-4 mol/L
    expect(decodeGatt('blood_glucose', b(...head(0x06), 55, 0xc0, 0x11))).toMatchObject({ values: { value: 5.5 }, unit: 'mmol/L' });
  });
  it('decodes oxygen and heart rate', () => {
    expect(decodeGatt('oxygen_saturation', b(0, 97, 0, 70, 0))).toMatchObject({ values: { value: 97 }, unit: '%' });
    expect(decodeGatt('heart_rate', b(0, 72))).toMatchObject({ values: { value: 72 } });
  });
  it('reads a streaming oximeter without mistaking its flags for a time', () => {
    expect(decodeGatt('oxygen_saturation', b(1, 97, 0, 70, 0, 97, 0, 70, 0), true)).toMatchObject({ values: { value: 97 }, measuredAt: null });
  });
  it('never invents a value', () => {
    expect(sfloat(0x07ff)).toBeNull();
    expect(decodeGatt('blood_pressure', b(0, 0xff, 0x07, 0xff, 0x07, 0, 0))).toBeNull();
    expect(decodeGatt('blood_pressure', b(0, 0x78))).toBeNull();
    expect(decodeGatt('heart_rate', b(0b100, 72))).toBeNull();
  });
});

describe('validateReading', () => {
  it('requires a known unit and every field', () => {
    expect(validateReading({ type: 'weight', values: { value: 70 }, unit: '' })).toMatch(/Unit/);
    expect(validateReading({ type: 'blood_pressure', values: { systolic: 120 }, unit: 'mmHg' })).toMatch(/diastolic/);
    expect(validateReading({ type: 'heart_rate', values: { value: 72 }, unit: 'bpm' })).toBeNull();
    expect(validateReading({ type: 'constructor' as never, values: {}, unit: 'bpm' })).toMatch(/Unknown/);
  });
  it('an ECG needs the result the device gave, and the heart rate is optional', () => {
    expect(validateReading({ type: 'ecg', values: { value: 70 }, unit: 'bpm' })).toMatch(/result/);
    expect(validateReading({ type: 'ecg', values: {}, unit: 'bpm', note: 'Inconclusive' })).toBeNull();
    expect(formatReading({ type: 'ecg', values: { value: 70 }, unit: 'bpm', note: 'Inconclusive' })).toBe('Inconclusive, 70 bpm');
  });
});
