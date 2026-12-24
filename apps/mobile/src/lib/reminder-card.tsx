import { useEffect, useState } from 'react';
import { AppState, Linking } from 'react-native';
import { isWeb } from './browser';
import { askForExactAlarms, askForNotifications, reminderState, type ReminderState } from './reminders';
import { useSession } from './session';
import { Button, Card, H2, P } from './ui';

export function useReminderState() {
  const { version } = useSession();
  const [state, setState] = useState<ReminderState | null>(null);
  const check = () => { reminderState().then(setState, () => {}); };
  useEffect(check, [version]);
  useEffect(() => { const s = AppState.addEventListener('change', (a) => { if (a === 'active') check(); }); return () => s.remove(); }, []);
  return { state, check };
}

export const HomeScreenSteps = () => (
  <>
    <P>1. Open this page in Safari.</P>
    <P>2. Tap the Share button, the square with an arrow pointing up.</P>
    <P>3. Choose Add to Home Screen, then Add.</P>
    <P>4. Open MED ALERT from your Home Screen and sign in there.</P>
  </>
);

/** Says what stops reminders from ringing on this device, and fixes it where it can. Shows nothing when all is well. */
export function ReminderCard() {
  const { changed } = useSession();
  const { state, check } = useReminderState();
  if (!state || state === 'on') return null;
  if (state === 'install') return <Card tone="amber"><H2>Add the app to your Home Screen</H2><P>An iPhone only rings reminders for apps on the Home Screen.</P><HomeScreenSteps /></Card>;
  if (state === 'unsupported') return <Card tone="amber"><P bold>This browser cannot ring reminders</P><P>Use the app on your phone to be reminded.</P></Card>;
  if (state === 'late') return <Card tone="amber"><P bold>Your phone may delay reminders by several minutes</P><Button label="Allow on-time reminders" onPress={() => { askForExactAlarms().catch(() => {}); }} /></Card>;
  if (state === 'blocked') return (
    <Card tone="amber"><P bold>Notifications are off, so nothing will ring</P>
      {isWeb ? <P>Open this site in your browser or phone settings and allow notifications.</P> : <Button label="Open phone settings" onPress={() => Linking.openSettings()} />}</Card>
  );
  return <Card tone="amber"><P bold>Reminders are not turned on for this device</P><Button icon="notifications" label="Turn on reminders" onPress={async () => { await askForNotifications(); check(); changed(); }} /></Card>;
}
