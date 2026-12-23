import { colors as k, EVERY_DAY } from '@medalert/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../lib/api';
import { askForNotifications } from '../lib/reminders';
import { useSession } from '../lib/session';
import { Button, Field, H1, P, Problem, Screen, TimePicker, useAction } from '../lib/ui';
import { deviceTimeZone } from './sign-in';

/** Four short questions, one per screen. Everything after the name can be skipped. */
export default function Welcome() {
  const { changed } = useSession();
  const { busy, error, run } = useAction();
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [contact, setContact] = useState({ name: '', phone: '', email: '' });
  const [time, setTime] = useState('09:00');
  const next = (work?: () => Promise<unknown>) => run(async () => { await work?.(); setStep((n) => n + 1); });
  const finish = () => { changed(); router.replace('/'); };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: k.sky }}>
      <Screen>
        <P muted>Step {step + 1} of 4</P>
        {step === 0 && <>
          <H1>What is your name?</H1>
          <P>Your emergency contacts will see this name.</P>
          <Field label="Full name" value={name} onChangeText={setName} autoComplete="name" />
          <Problem text={error} />
          <Button label="Continue" busy={busy} disabled={!name.trim()} onPress={() => next(() => api('PATCH', '/me', { name }))} />
        </>}
        {step === 1 && <>
          <H1>Who should we contact if you need help?</H1>
          <P>Choose someone who can answer quickly. They do not need the app. Please let them know you added them.</P>
          <Field label="Their name" value={contact.name} onChangeText={(v) => setContact({ ...contact, name: v })} />
          <Field label="Their mobile number" value={contact.phone} onChangeText={(v) => setContact({ ...contact, phone: v })} inputMode="tel" />
          <Field label="Their email" value={contact.email} onChangeText={(v) => setContact({ ...contact, email: v })} inputMode="email" autoCapitalize="none" />
          <Problem text={error} />
          <Button label="Continue" busy={busy} disabled={!contact.name.trim() || !(contact.phone.trim() || contact.email.trim())} onPress={() => next(() => api('POST', '/me/contacts', contact))} />
          <Button kind="secondary" label="Skip for now" disabled={busy} onPress={() => next()} />
        </>}
        {step === 2 && <>
          <H1>When should we check on you?</H1>
          <P>Each day we ask if you are okay. If you do not answer after three reminders, we let your contacts know.</P>
          <TimePicker label="Every day at" value={time} onChange={setTime} />
          <Problem text={error} />
          <Button label="Continue" busy={busy} onPress={() => next(() => api('POST', '/checkins/schedules', { label: 'Daily', time, days: EVERY_DAY, timeZone: deviceTimeZone() }))} />
          <Button kind="secondary" label="Skip for now" disabled={busy} onPress={() => next()} />
        </>}
        {step === 3 && <>
          <H1>{Platform.OS === 'web' ? 'You are all set' : 'Allow notifications'}</H1>
          <P>{Platform.OS === 'web' ? 'Browsers cannot ring reminders reliably. Install the phone app to be reminded.' : 'We need this to remind you. Without it, you could miss a check-in and worry your contacts.'}</P>
          {Platform.OS !== 'web' && <Button label="Allow notifications" busy={busy} onPress={() => run(async () => { await askForNotifications(); finish(); })} />}
          <Button kind={Platform.OS === 'web' ? 'primary' : 'secondary'} label={Platform.OS === 'web' ? 'Go to Home' : 'Not now'} onPress={finish} />
        </>}
      </Screen>
    </SafeAreaView>
  );
}
