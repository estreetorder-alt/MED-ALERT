import { APP_NAME, colors, nextOccurrence, type CheckinSchedule, type Medication, type User } from '@medalert/shared';
import * as Battery from 'expo-battery';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { answer, api, getToken } from './api';

const native = Platform.OS !== 'web';
const TASK = 'notification-answer';
const DAY = 86_400_000;
const HORIZON = 8 * DAY;
/** iOS keeps at most 64 waiting notifications per app. */
const LIMIT = 60;

/** Opening from a closed app can finish before the first screen exists, so the target waits here. */
type Target = Parameters<typeof router.navigate>[0];
const nav: { ready: boolean; pending: Target | null } = { ready: false, pending: null };
function go(to: Target) {
  if (nav.ready) router.navigate(to);
  else nav.pending = to;
}
export function navigationReady() {
  nav.ready = true;
  if (nav.pending) router.navigate(nav.pending);
  nav.pending = null;
}

/**
 * Handle a button pressed on a notification, on the phone or on a watch that
 * mirrors it. The id is derived from the notification, so being called twice
 * for one press records one answer.
 */
async function handleResponse(r: Notifications.NotificationResponse) {
  const { identifier, content } = r.notification.request;
  const data = content.data as Record<string, string>;
  const action = r.actionIdentifier;
  const base = { eventId: `n-${identifier}-${action}`.replace(/[^\w:.-]/g, '-').slice(0, 100) };
  if (action === 'okay' || action === 'snooze' || action === 'help') {
    const target = data.checkinId ? { checkinId: data.checkinId } : { scheduleId: data.scheduleId };
    if (action === 'help') go({ pathname: '/sos', params: { from: 'checkin', ...target } });
    else await answer('/checkins/respond', { ...base, action, ...target });
  } else if (action === 'taken' || action === 'later' || action === 'skip') {
    await answer('/medications/respond', { ...base, action, ...(data.doseId ? { doseId: data.doseId } : { medicationId: data.medicationId, time: data.time }) });
  } else {
    go(data.medicationId ? '/medications' : '/');
    return;
  }
  await Notifications.dismissNotificationAsync(identifier).catch(() => {});
}
const handle = (r: Notifications.NotificationResponse) => handleResponse(r).catch((e) => console.warn('Answer failed', e));

if (native) {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
  Notifications.addNotificationResponseReceivedListener(handle);
  // Android delivers button presses here when the app is not running.
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(TASK, async ({ data }) => {
    if (data && 'actionIdentifier' in data) await handle(data as Notifications.NotificationResponse);
  });
  Notifications.registerTaskAsync(TASK).catch(() => {});
}

export async function setupNotifications() {
  if (!native) return;
  const quiet = { opensAppToForeground: false };
  const okay = { identifier: 'okay', buttonTitle: "I'm okay", options: quiet };
  const help = { identifier: 'help', buttonTitle: 'I need help', options: { opensAppToForeground: true, isDestructive: true } };
  const taken = { identifier: 'taken', buttonTitle: 'Taken', options: quiet };
  const later = { identifier: 'later', buttonTitle: 'Remind me later', options: quiet };
  await Promise.all([
    Notifications.setNotificationCategoryAsync('checkin', [okay, { identifier: 'snooze', buttonTitle: 'Snooze', options: quiet }, help]),
    Notifications.setNotificationCategoryAsync('medication', [taken, later, { identifier: 'skip', buttonTitle: 'Skip', options: quiet }]),
    Notifications.setNotificationCategoryAsync('medication_noskip', [taken, later]),
    ...(Platform.OS === 'android' ? [
      Notifications.setNotificationChannelAsync('reminders', { name: 'Reminders', importance: Notifications.AndroidImportance.HIGH, vibrationPattern: [0, 400, 200, 400], lightColor: colors.blue }),
      Notifications.setNotificationChannelAsync('urgent', { name: 'Urgent safety alerts', importance: Notifications.AndroidImportance.MAX, vibrationPattern: [0, 800, 300, 800, 300, 800], lightColor: colors.red }),
    ] : []),
  ]);
}

export async function notificationsAllowed(): Promise<boolean | null> {
  return native ? (await Notifications.getPermissionsAsync()).granted : null;
}
export async function askForNotifications(): Promise<boolean> {
  if (!native) return false;
  const { granted } = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: true } });
  return granted;
}
/** Android 14+ holds reminders back by minutes unless the person allows exact alarms. */
export const exactAlarmsAllowed = async () => Platform.OS !== 'android' || (await Notifications.getExactAlarmPermissionsAsync()).granted;
export const askForExactAlarms = () => Notifications.requestExactAlarmPermissionsAsync();

export async function sendTestNotification() {
  await Notifications.scheduleNotificationAsync({
    content: { title: 'Test reminder', body: `${APP_NAME} reminders will look and sound like this. Check your watch too.`, sound: 'default' },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 5, channelId: 'reminders' },
  });
}

interface Alarm { at: number; id: string; content: Notifications.NotificationContentInput }

/** Every reminder for the coming days, soonest first. */
function upcoming(schedules: CheckinSchedule[], meds: Medication[], user: User, now: number): Alarm[] {
  const out: Alarm[] = [];
  const until = now + HORIZON;
  for (const s of schedules) {
    // nextRunAt already skips a check-in that was answered early.
    for (let at = s.active ? s.nextRunAt : null; at !== null && at < until; at = nextOccurrence(s.time, s.days, s.timeZone, at)) {
      out.push({ at, id: `checkin-${s.id}-${at}`, content: {
        title: 'Time to check in', body: `${s.label}: let us know you are okay.`, categoryIdentifier: 'checkin', data: { category: 'checkin', scheduleId: s.id },
      } });
    }
  }
  for (const m of meds.filter((x) => x.active)) {
    for (const time of m.times) {
      for (let at = nextOccurrence(time, m.days, m.timeZone, now); at !== null && at < until; at = nextOccurrence(time, m.days, m.timeZone, at)) {
        const day = new Date(at).toLocaleDateString('en-CA', { timeZone: m.timeZone });
        if (day < m.startDate || (m.endDate && day > m.endDate)) continue;
        out.push({ at, id: `dose-${m.id}-${at}`, content: {
          title: 'Time for your medication', body: user.showMedicationNames ? `${m.name}, ${m.dose} ${m.unit}` : 'Open the app to see what to take.',
          categoryIdentifier: m.allowSkip ? 'medication' : 'medication_noskip', data: { category: 'medication', medicationId: m.id, time },
        } });
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * Put reminders on the phone itself so they ring without internet, and tell the
 * server how far ahead they reach. After that time the server sends them.
 */
export async function syncPhone() {
  if (!native || !(await getToken())) return;
  const allowed = (await notificationsAllowed()) ?? false;
  const [user, schedules, meds] = await Promise.all([api<User>('GET', '/me'), api<CheckinSchedule[]>('GET', '/checkins/schedules'), api<Medication[]>('GET', '/medications')]);
  await Notifications.cancelAllScheduledNotificationsAsync();
  let localRemindersUntil: number | null = null;
  if (allowed && user.pushEnabled) {
    const now = Date.now();
    const all = upcoming(schedules, meds, user, now);
    const set = all.slice(0, LIMIT);
    for (const a of set) {
      await Notifications.scheduleNotificationAsync({
        identifier: a.id, content: { ...a.content, sound: 'default', interruptionLevel: 'timeSensitive' },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: a.at, channelId: 'reminders', delivery: 'alarmClock' },
      });
    }
    localRemindersUntil = all.length > LIMIT ? set[set.length - 1]!.at + 1 : now + HORIZON;
  }
  const battery = await Battery.getBatteryLevelAsync().catch(() => -1);
  await api('POST', '/auth/heartbeat', {
    notificationsAllowed: allowed, localRemindersUntil, battery: battery >= 0 ? Math.round(battery * 100) : null, pushToken: allowed ? await pushToken() : null,
  });
}

async function pushToken(): Promise<string | null> {
  const projectId = Constants.expoConfig?.extra?.eas?.projectId;
  if (!Device.isDevice || !projectId) return null;
  return Notifications.getExpoPushTokenAsync({ projectId }).then((t) => t.data, (e) => { console.warn('No push token', e); return null; });
}
export const clearPhoneReminders = async () => { if (native) await Notifications.cancelAllScheduledNotificationsAsync(); };
