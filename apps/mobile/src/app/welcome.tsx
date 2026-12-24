import { colors as k, EVERY_DAY, type User } from '@medalert/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '../lib/api';
import { NEW_PLAN, planBody, PlanPicker } from '../lib/plan';
import { canPickContact, pickContact } from '../lib/pick-contact';
import { ReminderCard, useReminderState } from '../lib/reminder-card';
import { useLoad, useSession } from '../lib/session';
import { Button, Field, H1, Loading, P, Problem, Screen, useAction } from '../lib/ui';
import { deviceTimeZone } from './sign-in';

/** Four short questions, one per screen. Everything after the name can be skipped. */
export default function Welcome() {
  const { changed, setUp } = useSession();
  const { busy, error, run } = useAction();
  const { data: user } = useLoad<User>('/me');
  const { state } = useReminderState();
  // The name was already given when the account was made with a password.
  const start = user?.name ? 1 : 0;
  const [moved, setMoved] = useState(0);
  const step = start + moved;
  const [name, setName] = useState('');
  const [contact, setContact] = useState({ name: '', phone: '', email: '' });
  const [plan, setPlan] = useState(NEW_PLAN);
  const next = (work?: () => Promise<unknown>) => run(async () => { await work?.(); setMoved((n) => n + 1); });
  const finish = () => { setUp(); changed(); router.replace('/'); };

  if (!user) return <Screen><Loading error={null} /></Screen>;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: k.sky }}>
      <Screen>
        <P muted>Step {moved + 1} of {4 - start}</P>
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
          {canPickContact && <Button kind="secondary" icon="people" label="Choose from my phone" busy={busy} onPress={() => run(async () => { const c = await pickContact(); if (c) setContact(c); })} />}
          <Field label="Their name" value={contact.name} onChangeText={(v) => setContact({ ...contact, name: v })} />
          <Field label="Their mobile number" value={contact.phone} onChangeText={(v) => setContact({ ...contact, phone: v })} inputMode="tel" />
          <Field label="Their email" value={contact.email} onChangeText={(v) => setContact({ ...contact, email: v })} inputMode="email" autoCapitalize="none" />
          <Problem text={error} />
          <Button label="Continue" busy={busy} disabled={!contact.name.trim() || !(contact.phone.trim() || contact.email.trim())} onPress={() => next(() => api('POST', '/me/contacts', contact))} />
          <Button kind="secondary" label="Skip for now" disabled={busy} onPress={() => next()} />
        </>}
        {step === 2 && <>
          <H1>When should we check on you?</H1>
          <P>We ask if you are okay. If you do not answer after three reminders, we let your contacts know.</P>
          <PlanPicker short value={plan} onChange={setPlan} />
          <P muted>You can set the exact times later, under Check-ins.</P>
          <Problem text={error} />
          <Button label="Continue" busy={busy} onPress={() => next(() => api('PUT', '/checkins/plan', { ...planBody(plan), days: EVERY_DAY, timeZone: deviceTimeZone() }))} />
          <Button kind="secondary" label="Skip for now" disabled={busy} onPress={() => next()} />
        </>}
        {step === 3 && <>
          <H1>{state === 'on' ? 'You are all set' : 'One last thing: reminders'}</H1>
          <P>{state === 'on' ? 'Reminders will ring on this device.' : 'Without them you could miss a check-in and worry your contacts.'}</P>
          <ReminderCard />
          <Button kind={state === 'on' ? 'primary' : 'secondary'} label="Go to Home" onPress={finish} />
        </>}
      </Screen>
    </SafeAreaView>
  );
}
