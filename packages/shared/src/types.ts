import type { CloudRoute, Compatibility, DeviceCategory, DeviceRoute } from './events';
import type { MeasurementType } from './measurements';

/** API response shapes shared by the server and every client. Times are epoch milliseconds. */
export interface User {
  id: string; email: string | null; phone: string | null; username: string | null; name: string;
  timeZone: string; role: 'user' | 'support' | 'admin'; pushEnabled: boolean; emailEnabled: boolean;
  shareLocationInSos: boolean; showMedicationNames: boolean; hasPassword: boolean; photoId: string | null;
}
export interface LoginDevice {
  id: string; name: string; platform: string; lastSeenAt: number; createdAt: number; current: boolean;
  notificationsAllowed: boolean | null;
}
export interface Contact {
  id: string; name: string; relationship: string; phone: string | null; email: string | null;
  priority: number; notifySos: boolean; notifyCheckins: boolean; shareLocation: boolean; shareMedical: boolean;
  /** They connected their own app, so alerts also ring there. */
  appConnected: boolean;
  shareBattery: boolean;
  /** They can see my live location until then. LIVE_ALWAYS means until I turn it off. */
  liveUntil: number | null;
}
export const LIVE_ALWAYS = 4_102_444_800_000;
/** Someone who chose me as their contact, with only what they decided to share. */
export interface WatchedPerson {
  id: string; name: string; phone: string | null; photoId: string | null; sos: boolean; checkins: boolean; liveUntil: number | null;
  location: { lat: number; lng: number; accuracy: number | null; at: number } | null;
  battery: { level: number; charging: boolean; at: number } | null;
}
export interface CheckinSchedule {
  id: string; label: string; time: string; days: number; timeZone: string; active: boolean;
  reminderCount: number; reminderIntervalMin: number; snoozeMin: number; maxSnoozes: number;
  contactIntervalMin: number; nextRunAt: number | null;
}
export type CheckinStatus = 'pending' | 'confirmed' | 'confirmed_late' | 'help_requested' | 'missed' | 'cancelled';
export type MissReason = 'no_response' | 'delivery_failed' | 'notifications_off' | 'phone_offline' | 'battery_empty';
export interface Checkin {
  id: string; scheduleId: string; label: string; scheduledFor: number; status: CheckinStatus;
  remindersSent: number; snoozeCount: number; canSnooze: boolean; nextActionAt: number | null;
  resolvedAt: number | null; missReason: MissReason | null;
}
export interface AlertRecipient {
  contactName: string; status: 'created' | 'sent' | 'delivered' | 'viewed' | 'acknowledged' | 'responding' | 'failed';
  sentAt: number | null; viewedAt: number | null; acknowledgedAt: number | null; respondingAt: number | null;
  problem: string | null;
}
export interface SosEvent {
  id: string; trigger: 'manual' | 'checkin_help' | 'accessory' | 'fall';
  status: 'created' | 'sent' | 'delivered' | 'viewed' | 'acknowledged' | 'responding' | 'resolved' | 'cancelled';
  activatedAt: number; endedAt: number | null; endedBy: string | null;
  location: { lat: number; lng: number; accuracy: number | null; at: number; current: boolean } | null;
  recipients: AlertRecipient[];
  /** Photos the person added while the SOS was open. */
  photos: string[];
}
export interface Medication {
  id: string; name: string; dose: string; unit: string; instructions: string; times: string[]; days: number;
  timeZone: string; startDate: string; endDate: string | null; allowSkip: boolean; active: boolean;
  photoId: string | null;
}
export interface Dose {
  id: string; medicationId: string; name: string; dose: string; unit: string; instructions: string;
  scheduledFor: number; status: 'pending' | 'taken' | 'skipped' | 'missed'; resolvedAt: number | null; allowSkip: boolean;
  photoId: string | null;
}
export interface Measurement {
  id: string; type: MeasurementType; values: Record<string, number>; unit: string;
  measuredAt: number; receivedAt: number; source: string; note?: string;
}
export interface DeviceModel {
  id: string; manufacturer: string; model: string; category: DeviceCategory; platforms: string; method: string;
  capabilities: string[]; permissions: string; compatibility: Compatibility; limitations: string; testing: string; routes: DeviceRoute[];
}
export interface HealthDevice {
  id: string; modelId: string; name: string; category: DeviceCategory; compatibility: Compatibility;
  connected: boolean | null; battery: number | null; lastSyncAt: number | null; lastError: string | null; capabilities: string[];
  routes: DeviceRoute[]; hardwareId: string | null;
  /** A private link exists. The address itself is only shown when it is made. */
  linked: boolean;
  /** The maker's account it reads from. */
  cloud: CloudRoute | null;
}
/** A maker's account the person can sign in to. Off until staff connect it under Providers. */
export interface CloudOption { kind: CloudRoute; name: string; available: boolean }
export interface MedicalProfile {
  fullName: string; dateOfBirth: string; bloodGroup: string; allergies: string; conditions: string;
  doctorName: string; doctorPhone: string; emergencyInstructions: string;
}
export interface ActivityItem { id: string; type: string; at: number; detail: string }
export interface Home {
  user: User; now: number; nextCheckin: { scheduleId: string; label: string; at: number } | null; openCheckins: Checkin[];
  lastConfirmedAt: number | null; dueDoses: Dose[]; nextDose: { name: string; at: number } | null; activeSos: SosEvent | null;
  sosContacts: number; reachableSosContacts: number; devices: { total: number; connected: number };
  activity: ActivityItem[]; notices: string[];
  /** Open alerts from people who chose me as their contact. */
  alertsForMe: { id: string; name: string; kind: 'sos' | 'missed_checkin'; at: number; responding: boolean; url: string }[];
  /** Who can see my live location right now. */
  sharing: { names: string[]; until: number } | null;
}
export interface CirclePerson { id: string; username: string; name: string; distance?: string; state: 'none' | 'incoming' | 'outgoing' | 'connected' }
