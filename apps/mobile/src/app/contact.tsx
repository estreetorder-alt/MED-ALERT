import type { Contact } from '@medalert/shared';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useLoad, useSession } from '../lib/session';
import { shareText } from '../lib/share';
import { canPickContact, pickContact } from '../lib/pick-contact';
import { Button, Card, confirm, Field, H2, Loading, P, Problem, Screen, Toggle, useAction } from '../lib/ui';

const EMPTY = { name: '', relationship: '', phone: '', email: '', notifySos: true, notifyCheckins: true, shareLocation: true, shareMedical: false, shareBattery: false };

export default function EditContact() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { data: all, error: loadError } = useLoad<Contact[]>('/me/contacts');
  const { changed } = useSession();
  const { busy, error, run } = useAction();
  const [d, setD] = useState<typeof EMPTY | null>(id ? null : EMPTY);
  useEffect(() => {
    const c = all?.find((x) => x.id === id);
    if (c) setD((cur) => cur ?? { ...c, phone: c.phone ?? '', email: c.email ?? '' });
  }, [all, id]);
  if (!d || (id && !all)) return <Screen><Loading error={loadError} /></Screen>;
  const set = (p: Partial<typeof EMPTY>) => setD({ ...d, ...p });
  const save = () => run(async () => { await api(id ? 'PUT' : 'POST', `/me/contacts${id ? `/${id}` : ''}`, d); changed(); router.back(); });
  return (
    <Screen footer={<><Problem text={error} /><Button label="Save" busy={busy} disabled={!d.name.trim() || !(d.phone.trim() || d.email.trim())} onPress={save} /></>}>
      <Stack.Screen options={{ title: id ? 'Edit contact' : 'New contact' }} />
      {canPickContact && !id && <Button kind="secondary" icon="people" label="Choose from my phone" busy={busy}
        onPress={() => run(async () => { const c = await pickContact(); if (c) set({ name: c.name || d.name, phone: c.phone || d.phone, email: c.email || d.email }); })} />}
      <Card>
        <Field label="Name" value={d.name} onChangeText={(name) => set({ name })} />
        <Field label="Relationship (optional)" placeholder="For example, daughter" value={d.relationship} onChangeText={(relationship) => set({ relationship })} />
        <Field label="Mobile number" value={d.phone} onChangeText={(phone) => set({ phone })} inputMode="tel" />
        <Field label="Email" value={d.email} onChangeText={(email) => set({ email })} inputMode="email" autoCapitalize="none" hint="Add both if you can, so there are two ways to reach them." />
      </Card>
      <Card>
        <H2>What they are told</H2>
        <Toggle label="When I send an SOS" value={d.notifySos} onChange={(notifySos) => set({ notifySos })} />
        <Toggle label="When I miss a check-in" value={d.notifyCheckins} onChange={(notifyCheckins) => set({ notifyCheckins })} />
        <Toggle label="Share my location in an SOS" value={d.shareLocation} onChange={(shareLocation) => set({ shareLocation })} />
        <Toggle label="Share my medical profile in an SOS" hint="Only while the SOS is open. We record each time it is viewed." value={d.shareMedical} onChange={(shareMedical) => set({ shareMedical })} />
        <Toggle label="Show my phone battery" hint="In an alert, and in their app if it is connected." value={d.shareBattery} onChange={(shareBattery) => set({ shareBattery })} />
      </Card>
      {id && <TheirApp contact={all!.find((x) => x.id === id)!} />}
      {id && <Button kind="secondary" label="Delete this contact" onPress={() => confirm('Delete this contact?', `${d.name} will no longer be told if you need help.`, 'Delete',
        () => run(async () => { await api('DELETE', `/me/contacts/${id}`); changed(); router.back(); }))} />}
    </Screen>
  );
}

/** Connect a contact's own app, so alerts ring there without needing texts or email. */
function TheirApp({ contact }: { contact: Contact }) {
  const { changed } = useSession();
  const { busy, error, run } = useAction();
  const [code, setCode] = useState<string | null>(null);
  const [tested, setTested] = useState<string | null>(null);
  const first = contact.name.split(' ')[0];
  const test = () => run(async () => {
    const { sent } = await api<{ sent: string[] }>('POST', `/me/contacts/${contact.id}/test`);
    const names: Record<string, string> = { push: 'the app', sms: 'text', email: 'email' };
    setTested(sent.length ? `Sent by ${sent.map((x) => names[x]).join(' and ')}. Ask ${first} if it arrived.` : `Nothing could be sent. ${contact.appConnected ? `Ask ${first} to turn on notifications in their app.` : `Connect ${first}'s app first.`}`);
  });
  return (
    <Card tone={contact.appConnected ? 'green' : undefined}>
      <H2>{contact.appConnected ? `${first}'s app is connected` : `Connect ${first}'s app`}</H2>
      <P>{contact.appConnected ? `Your alerts go to ${first}'s app.` : `If ${first} also has this app, your alerts can ring on their phone.`}</P>
      {!contact.appConnected && (code
        ? <><P>Give this code to {first}. In their app they choose More, then People I Look After.</P>
            <P bold>{code}</P><P muted>It works once, for 7 days.</P>
            <Button icon="share-outline" label="Send the code" onPress={() => run(() => shareText(`I added you as my emergency contact. Install MED ALERT and create an account, then open More, People I Look After, and enter this code: ${code}`))} /></>
        : <Button icon="link" label="Get a code" busy={busy} onPress={() => run(async () => setCode((await api<{ code: string }>('POST', `/me/contacts/${contact.id}/invite`)).code))} />)}
      <Problem text={error} />
      {tested && <P>{tested}</P>}
      <Button kind="secondary" label="Send a test alert" disabled={busy} onPress={test} />
      {contact.appConnected && <Button kind="secondary" label="Disconnect their app" disabled={busy} onPress={() => run(async () => { await api('DELETE', `/me/contacts/${contact.id}/link`); changed(); })} />}
    </Card>
  );
}
