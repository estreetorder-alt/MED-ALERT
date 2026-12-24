import { EVERY_DAY, isValidTimeZone, MAX_CHECKINS } from '@medalert/shared';
import { z } from 'zod';
import { parseSubscription } from './webpush';

const text = (max: number) => z.string().trim().max(max);
const name = (max = 80) => text(max).min(1, 'is required');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must look like 09:00');
const days = z.number().int().min(1, 'choose at least one day').max(EVERY_DAY);
const timeZone = z.string().max(64).refine(isValidTimeZone, 'is not a known time zone');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s), 'is not a real date');
export const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
/** E.164. Ten digits are read as a US number. */
export const phone = z.string()
  .transform((s) => s.replace(/[\s().-]/g, ''))
  .transform((s) => (/^\d{10}$/.test(s) ? `+1${s}` : /^1\d{10}$/.test(s) ? `+${s}` : s))
  .refine((s) => /^\+[1-9]\d{7,14}$/.test(s), 'is not a valid phone number');
export const eventId = z.string().min(8).max(100).regex(/^[\w:.-]+$/);
const occurredAt = z.number().int().optional();

/** Offline answers keep their own time, within reason; a wrong phone clock cannot write the future. */
export const clampTime = (t: number | undefined, now: number) => Math.min(now, Math.max(now - 48 * 3_600_000, t ?? now));

export const location = z.object({
  lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).nullable(), at: z.number().int(),
});
export const destination = z.object({ destination: z.union([email, phone], 'Enter a valid email address or phone number.') });
const code = z.string().trim().regex(/^\d{6,12}$/, 'must be 6 to 12 digits');
const thisDevice = {
  installId: z.string().min(8).max(100), deviceName: name(), platform: z.enum(['ios', 'android', 'web']),
  timeZone: timeZone.optional(), replaceDeviceId: z.string().optional(), remember: z.boolean().default(true),
};
const password = z.string().min(8, 'must have at least 8 characters').max(128)
  .refine((p) => new Set(p).size > 3 && !/^(password|12345678|qwerty)/i.test(p), 'is too easy to guess');
export const verify = destination.extend({ code, ...thisDevice });
export const signUp = z.object({ email, password, name: name(), code: code.optional(), ...thisDevice });
export const signIn = z.object({ email, password: z.string().min(1).max(128), ...thisDevice });
export const newPassword = z.object({ password, current: z.string().max(128).optional() });
export const profile = z.object({
  name: name(), username: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,20}$/, 'use 3 to 20 letters, numbers or _').nullable(),
  timeZone, pushEnabled: z.boolean(), emailEnabled: z.boolean(), shareLocationInSos: z.boolean(), showMedicationNames: z.boolean(),
}).partial();
export const heartbeat = z.object({
  pushToken: z.string().max(1500).refine((t) => /^Expo(nent)?PushToken\[.{1,150}\]$/.test(t) || /^fcm:[\w:-]{20,1000}$/.test(t) || !!parseSubscription(t), 'is not valid').nullable(), notificationsAllowed: z.boolean(),
  battery: z.number().int().min(0).max(100).nullable(), charging: z.boolean(),
  /** The phone has its own alarms set for every reminder up to this time. */
  localRemindersUntil: z.number().int().nullable(),
}).partial();
export const contact = z.object({
  name: name(), relationship: text(40).default(''),
  phone: z.union([phone, z.literal('').transform(() => null), z.null()]).default(null),
  email: z.union([email, z.literal('').transform(() => null), z.null()]).default(null),
  notifySos: z.boolean().default(true), notifyCheckins: z.boolean().default(true),
  shareLocation: z.boolean().default(true), shareMedical: z.boolean().default(false), shareBattery: z.boolean().default(false),
}).refine((c) => c.phone || c.email, 'Add a phone number or an email address.');
export const join = z.object({ code: z.string().transform((s) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')).refine((s) => s.length === 8, 'has 8 letters and numbers') });
export const order = z.object({ ids: z.array(z.string()).max(10) });
export const schedule = z.object({
  label: name(40), time, days, timeZone, active: z.boolean().default(true),
  reminderCount: z.number().int().min(1).max(5).default(3), reminderIntervalMin: z.number().int().min(5).max(120).default(15),
  snoozeMin: z.number().int().min(5).max(120).default(15), maxSnoozes: z.number().int().min(0).max(5).default(2),
  contactIntervalMin: z.number().int().min(2).max(120).default(10),
});
export const plan = z.object({
  times: z.array(time).min(1, 'add at least one time').max(MAX_CHECKINS).transform((t) => [...new Set(t)].sort()),
  days, timeZone, reminderIntervalMin: z.number().int().min(5).max(120).optional(),
});
export const checkinAnswer = z.object({
  eventId, action: z.enum(['okay', 'snooze', 'help']), checkinId: z.string().optional(), scheduleId: z.string().optional(),
  occurredAt, location: location.optional(),
}).refine((r) => r.checkinId || r.scheduleId, 'Choose a check-in.');
export const sos = z.object({ eventId, occurredAt, location: location.optional() });
export const medication = z.object({
  name: name(), dose: text(20).min(1, 'is required'), unit: name(20), instructions: text(500).default(''),
  times: z.array(time).min(1, 'add at least one time').max(8).transform((t) => [...new Set(t)].sort()),
  days, timeZone, startDate: date, endDate: date.nullable().default(null), allowSkip: z.boolean().default(true), active: z.boolean().default(true),
}).refine((m) => !m.endDate || m.endDate >= m.startDate, 'The end date is before the start date.');
/** minutes null: until the person turns it off. */
export const sharing = z.object({ contactIds: z.array(z.string()).max(10), minutes: z.number().int().min(15).max(24 * 60).nullable() });
export const position = location.extend({ battery: z.number().int().min(0).max(100).optional(), charging: z.boolean().optional() });
/** The app shrinks photos before sending. 400,000 characters is about 300 KB. */
export const photo = z.object({
  kind: z.enum(['profile', 'medication', 'sos']), refId: z.string().max(60).default(''), jpeg: z.string().min(100).max(400_000, 'is too large'),
}).refine((p) => (p.kind === 'profile') === !p.refId, 'Choose what the photo belongs to.');
export const doseAnswer = z.object({
  eventId, action: z.enum(['taken', 'later', 'skip']), doseId: z.string().optional(),
  medicationId: z.string().optional(), time: time.optional(), occurredAt,
}).refine((r) => r.doseId || (r.medicationId && r.time), 'Choose a dose.');
export const medicalProfile = z.object({
  fullName: text(120), dateOfBirth: z.union([date, z.literal('')]), bloodGroup: z.enum(['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']),
  allergies: text(2000), conditions: text(2000), doctorName: text(120), doctorPhone: text(40), emergencyInstructions: text(2000),
});
export const reading = z.object({
  type: z.enum(['blood_pressure', 'blood_glucose', 'oxygen_saturation', 'temperature', 'weight', 'heart_rate', 'ecg']),
  values: z.record(z.string(), z.number()), unit: z.string().max(10), note: text(120).optional(), measuredAt: z.number().int().nullable(),
});
export const manualReading = z.object({ eventId, reading });
/** Each reading takes three database statements, and Workers Free allows 50 per request. */
export const readings = z.object({ readings: z.array(z.object({ eventId, reading })).min(1).max(12) });
export const newDevice = z.object({ modelId: z.string(), name: name(60), hardwareId: z.string().max(100).nullable().default(null) });
export const deviceEvent = z.object({
  eventId, type: z.enum(['SOS_ACTIVATED', 'FALL_DETECTED', 'DEVICE_CONNECTED', 'DEVICE_DISCONNECTED', 'DEVICE_BATTERY_LOW', 'HEALTH_MEASUREMENT_RECEIVED', 'DEVICE_SYNC_FAILED']),
  occurredAt, battery: z.number().int().min(0).max(100).optional(), reading: reading.optional(), error: text(200).optional(), location: location.optional(),
});
export const discovery = z.object({ discoverable: z.boolean(), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional() });
export const support = z.object({ name: name(), email, message: name(4000) });
