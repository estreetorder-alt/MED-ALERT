import type { Reading } from './measurements';

/**
 * Decoders for the standard Bluetooth SIG health profiles. Any monitor that
 * follows the profile works without manufacturer-specific code. Monitors with
 * proprietary protocols need their own adapter and are not covered.
 *
 * Bluetooth times carry no time zone, so they are read as the phone's local time.
 */
export const GATT = {
  blood_pressure: { service: 0x1810, measurement: 0x2a35 },
  temperature: { service: 0x1809, measurement: 0x2a1c },
  heart_rate: { service: 0x180d, measurement: 0x2a37 },
  weight: { service: 0x181d, measurement: 0x2a9d },
  blood_glucose: { service: 0x1808, measurement: 0x2a18 },
  oxygen_saturation: { service: 0x1822, measurement: 0x2a5e },
} as const;
/** Oximeters that stream send this one instead of 0x2A5E. It carries no time. */
export const OXIMETER_LIVE = 0x2a5f;
/** Glucose meters send stored readings only after this command: report the last record. */
export const GLUCOSE_CONTROL = { characteristic: 0x2a52, lastRecord: [0x01, 0x06] } as const;
/** Doors, movement sensors and buttons that broadcast in the open BTHome format, such as Shelly BLU. */
export const BTHOME_SERVICE = 0xfcd2;
/** The service most simple key-finder buttons use to report a press. */
export const BUTTON_SERVICE = 0xffe0;
export const BATTERY = { service: 0x180f, measurement: 0x2a19 } as const;

const round = (n: number, places: number) => Number(n.toFixed(places));

/** IEEE-11073 16-bit float. Returns null for NaN, NRes, infinity and reserved codes. */
export function sfloat(raw: number): number | null {
  const m = raw & 0x0fff;
  if (m >= 0x07fe && m <= 0x0802) return null;
  const mantissa = m >= 0x0800 ? m - 0x1000 : m;
  const e = raw >> 12;
  const exponent = e >= 8 ? e - 16 : e;
  return round(mantissa * 10 ** exponent, 8);
}

/** IEEE-11073 32-bit float. */
export function float32(raw: number): number | null {
  const m = raw & 0x00ffffff;
  if (m >= 0x007ffffe && m <= 0x00800002) return null;
  const mantissa = m >= 0x00800000 ? m - 0x01000000 : m;
  return round(mantissa * 10 ** (raw >> 24), 8);
}

function dateTime(v: DataView, at: number): number | null {
  const [y, mo, d] = [v.getUint16(at, true), v.getUint8(at + 2), v.getUint8(at + 3)];
  if (!y || !mo || !d) return null;
  return new Date(y, mo - 1, d, v.getUint8(at + 4), v.getUint8(at + 5), v.getUint8(at + 6)).getTime();
}

/** Decode one characteristic value. Returns null when the device reported no usable value. */
export function decodeGatt(type: keyof typeof GATT, bytes: Uint8Array, live = false): Reading | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    const flags = v.getUint8(0);
    switch (type) {
      case 'blood_pressure': {
        const systolic = sfloat(v.getUint16(1, true));
        const diastolic = sfloat(v.getUint16(3, true));
        if (systolic === null || diastolic === null) return null;
        return {
          type, values: { systolic, diastolic }, unit: flags & 1 ? 'kPa' : 'mmHg',
          measuredAt: flags & 2 ? dateTime(v, 7) : null,
        };
      }
      case 'temperature': {
        const value = float32(v.getUint32(1, true));
        if (value === null) return null;
        return { type, values: { value }, unit: flags & 1 ? '°F' : '°C', measuredAt: flags & 2 ? dateTime(v, 5) : null };
      }
      case 'heart_rate': {
        const value = flags & 1 ? v.getUint16(1, true) : v.getUint8(1);
        // Bits 1-2: contact sensing supported but no skin contact means the value is meaningless.
        if (value === 0 || ((flags >> 1) & 3) === 2) return null;
        return { type, values: { value }, unit: 'bpm', measuredAt: null };
      }
      case 'weight': {
        const raw = v.getUint16(1, true);
        if (raw === 0xffff) return null;
        const lb = (flags & 1) !== 0;
        return {
          type, values: { value: round(raw * (lb ? 0.01 : 0.005), 3) }, unit: lb ? 'lb' : 'kg',
          measuredAt: flags & 2 ? dateTime(v, 3) : null,
        };
      }
      case 'blood_glucose': {
        if (!(flags & 2)) return null;
        let at = 10;
        let measuredAt = dateTime(v, 3);
        if (flags & 1) {
          const offset = v.getInt16(at, true);
          if (measuredAt !== null) measuredAt += offset * 60_000;
          at += 2;
        }
        const c = sfloat(v.getUint16(at, true));
        if (c === null) return null;
        // Profile units are kg/L or mol/L; both are exact scalings of the units people use.
        return flags & 4
          ? { type, values: { value: round(c * 1000, 2) }, unit: 'mmol/L', measuredAt }
          : { type, values: { value: round(c * 100_000, 1) }, unit: 'mg/dL', measuredAt };
      }
      case 'oxygen_saturation': {
        const value = sfloat(v.getUint16(1, true));
        if (value === null) return null;
        return { type, values: { value }, unit: '%', measuredAt: !live && flags & 1 ? dateTime(v, 5) : null };
      }
    }
  } catch (e) {
    if (e instanceof RangeError) return null; // truncated packet
    throw e;
  }
}
