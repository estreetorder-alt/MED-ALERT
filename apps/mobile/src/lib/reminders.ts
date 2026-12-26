import { APP_NAME, colors, nextOccurrence, type Checkin, type CheckinSchedule, type Home, type Medication, type User } from '@medalert/shared';
import * as BackgroundTask from 'expo-background-task';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { answer, api, getToken } from './api';
import { syncHealthConnect } from './health-connect';
import { battery, matchLive } from './live';
import { browserPushToken, needsHomeScreen, pushSupported } from './browser';

const native = Platform.OS !== 'web';
const TASK = 'notification-answer';
const REFRESH = 'refresh';
const DAY = 86_400_000;
const HORIZON = 8 * DAY;
/** iOS keeps at most 64 waiting notifications per app. Android allows 500. */
const LIMIT = Platform.OS === 'ios' ? 60 : 400;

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
    else {
      if (action === 'okay') await silence(identifier);
      const sent = await answer('/checkins/respond', { ...base, action, ...target });
      // The server knows the new times after a snooze, and which other questions this answered.
      if (sent.sent) await syncPhone().catch(() => {});
    }
  } else if (action === 'taken' || action === 'later' || action === 'skip') {
    await answer('/medications/respond', { ...base, action, ...(data.doseId ? { doseId: data.doseId } : { medicationId: data.medicationId, time: data.time }) });
  } else {
    go(data.medicationId ? '/medications' : '/');
    return;
  }
  await Notifications.dismissNotificationAsync(identifier).catch(() => {});
}
/** All reminders for one check-in share the start of their id: checkin-<schedule>-<time>, then -1, -2 and so on. */
async function silence(id: string) {
  const start = /^checkin-.+-\d{12,}/.exec(id)?.[0];
  if (!start) return;
  const same = (x: string) => x === start || x.startsWith(`${start}-`);
  const [waiting, shown] = await Promise.all([Notifications.getAllScheduledNotificationsAsync(), Notifications.getPresentedNotificationsAsync()]);
  await Promise.all([
    ...waiting.filter((n) => same(n.identifier)).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
    ...shown.filter((n) => same(n.request.identifier)).map((n) => Notifications.dismissNotificationAsync(n.request.identifier)),
  ]);
}
/** Stop the reminders for a check-in answered inside the app, even with no internet. */
export const silenceCheckin = async (c: Checkin) => { if (native) await silence(`checkin-${c.scheduleId}-${c.scheduledFor}`); };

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
  // About every half hour while the app is closed: battery level, fresh alarms, and alerts from others.
  TaskManager.defineTask(REFRESH, async () => {
    try {
      await syncPhone();
      await ringNewAlerts();
      await syncHealthConnect().catch(() => {});
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
  BackgroundTask.registerTaskAsync(REFRESH, { minimumInterval: 30 }).catch(() => {});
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
  if (!native) return pushSupported() ? Notification.permission === 'granted' : null;
  return (await Notifications.getPermissionsAsync()).granted;
}
export async function askForNotifications(): Promise<boolean> {
  if (!native) return pushSupported() && (await Notification.requestPermission()) === 'granted';
  const { granted } = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: true } });
  return granted;
}
/** Android 14+ holds reminders back by minutes unless the person allows exact alarms. */
const exactAlarmsAllowed = async () => Platform.OS !== 'android' || (await Notifications.getExactAlarmPermissionsAsync()).granted;
export const askForExactAlarms = () => Notifications.requestExactAlarmPermissionsAsync();

export type ReminderState = 'on' | 'ask' | 'blocked' | 'late' | 'install' | 'unsupported';
export async function reminderState(): Promise<ReminderState> {
  if (!native) {
    if (needsHomeScreen()) return 'install';
    if (!pushSupported()) return 'unsupported';
    return Notification.permission === 'granted' ? 'on' : Notification.permission === 'denied' ? 'blocked' : 'ask';
  }
  const { granted, canAskAgain } = await Notifications.getPermissionsAsync();
  if (!granted) return canAskAgain ? 'ask' : 'blocked';
  return (await exactAlarmsAllowed()) ? 'on' : 'late';
}

/**
 * Without a push connection this phone only learns that someone needs help
 * while the app is open, so it rings then.
 */
const rung = new Set<string>();
/** True once Google can wake this phone, so alerts from others ring while the app is closed. */
let push = false;
export const alertsRingWhenClosed = () => !native || push;
export async function ringNewAlerts() {
  if (!native || push || !(await getToken())) return;
  const { alertsForMe } = await api<Home>('GET', '/me/home');
  for (const a of alertsForMe.filter((x) => !rung.has(x.id) && !x.responding)) {
    rung.add(a.id);
    await Notifications.scheduleNotificationAsync({
      content: { title: a.kind === 'sos' ? `SOS: ${a.name} needs help` : `${a.name} missed a check-in`, body: 'Tap to see details and reply.', sound: 'default', data: {} },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 1, channelId: 'urgent' },
    });
  }
}

export async function sendTestNotification() {
  await Notifications.scheduleNotificationAsync({
    content: { title: 'Test reminder', body: `${APP_NAME} reminders will look and sound like this. Check your watch too.`, sound: 'default' },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 5, channelId: 'reminders' },
  });
}

const checkinAlarm = (s: CheckinSchedule, scheduledFor: number, n: number, at: number): Alarm => {
  const last = n > 0 && n === s.reminderCount - 1;
  return { at, id: `checkin-${s.id}-${scheduledFor}${n ? `-${n}` : ''}`, content: {
    title: last ? 'Last reminder: are you okay?' : n ? 'Are you okay?' : 'Time to check in',
    body: last ? 'Please answer now, or we will let your emergency contacts know.' : `${s.label}: let us know you are okay.`,
    categoryIdentifier: 'checkin', data: { category: 'checkin', scheduleId: s.id },
  } };
};
interface Alarm { at: number; id: string; content: Notifications.NotificationContentInput }

/**
 * Every reminder for the coming days, soonest first. `repeat` adds the second
 * and later reminders, for phones the server cannot reach with a push.
 */
function upcoming(schedules: CheckinSchedule[], open: Checkin[], meds: Medication[], user: User, now: number, repeat: boolean): Alarm[] {
  const out: Alarm[] = [];
  const until = now + HORIZON;
  for (const s of schedules) {
    // nextRunAt already skips a check-in that was answered early.
    for (let at = s.active ? s.nextRunAt : null; at !== null && at < until; at = nextOccurrence(s.time, s.days, s.timeZone, at)) {
      for (let n = 0; n < (repeat ? s.reminderCount : 1); n++) out.push(checkinAlarm(s, at, n, at + n * s.reminderIntervalMin * 60_000));
    }
  }
  // Questions already asked but not answered, including snoozed ones.
  for (const c of repeat ? open : []) {
    const s = schedules.find((x) => x.id === c.scheduleId);
    if (!s || c.status !== 'pending' || !c.nextActionAt) continue;
    for (let n = c.remindersSent; n < s.reminderCount; n++) out.push(checkinAlarm(s, c.scheduledFor, n, c.nextActionAt + (n - c.remindersSent) * s.reminderIntervalMin * 60_000));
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
  return out.filter((a) => a.at > now).sort((a, b) => a.at - b.at);
}

/**
 * Put reminders on the phone itself so they ring without internet, and tell the
 * server how far ahead they reach. After that time the server sends them.
 */
let running: Promise<void> = Promise.resolve();
/** One at a time, so an older run cannot put back a reminder that was just answered. */
export function syncPhone(): Promise<void> {
  const next = running.then(syncNow);
  running = next.catch(() => {});
  return next;
}
async function syncNow() {
  if (!(await getToken())) return;
  const allowed = (await notificationsAllowed()) ?? false;
  if (!native) {
    await api('POST', '/auth/heartbeat', { notificationsAllowed: allowed, localRemindersUntil: null, pushToken: allowed ? await browserPushToken() : null, ...await battery() });
    const { sharing, activeSos } = await api<Home>('GET', '/me/home');
    await matchLive(!!(sharing || activeSos));
    return;
  }
  const token = allowed ? await pushToken() : null;
  push = !!token;
  const [home, schedules, meds] = await Promise.all([api<Home>('GET', '/me/home'), api<CheckinSchedule[]>('GET', '/checkins/schedules'), api<Medication[]>('GET', '/medications')]);
  await matchLive(!!(home.sharing || home.activeSos)).catch(() => {}); // Android refuses to start it from the background
  const user = home.user;
  await Notifications.cancelAllScheduledNotificationsAsync();
  let localRemindersUntil: number | null = null;
  if (allowed && user.pushEnabled) {
    const now = Date.now();
    const all = upcoming(schedules, home.openCheckins, meds, user, now, !push);
    const set = all.slice(0, LIMIT);
    for (const a of set) {
      await Notifications.scheduleNotificationAsync({
        identifier: a.id, content: { ...a.content, sound: 'default', interruptionLevel: 'timeSensitive' },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: a.at, channelId: 'reminders', delivery: 'alarmClock' },
      });
    }
    localRemindersUntil = all.length > LIMIT ? set[set.length - 1]!.at + 1 : now + HORIZON;
  }
  await api('POST', '/auth/heartbeat', {
    notificationsAllowed: allowed, localRemindersUntil, pushToken: token, ...await battery(),
  });
}

async function pushToken(): Promise<string | null> {
  if (!Device.isDevice) return null;
  // Android without the Google setup file has no push service and lands in the catch.
  if (Platform.OS === 'android') return Notifications.getDevicePushTokenAsync().then((t) => `fcm:${t.data}`, () => null);
  const projectId = Constants.expoConfig?.extra?.eas?.projectId;
  if (!projectId) return null;
  return Notifications.getExpoPushTokenAsync({ projectId }).then((t) => t.data, (e) => { console.warn('No push token', e); return null; });
}
export const clearPhoneReminders = async () => { if (native) await Notifications.cancelAllScheduledNotificationsAsync(); };
