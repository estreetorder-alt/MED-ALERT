import type { Contact } from '@medalert/shared';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useLoad, useSession } from '../lib/session';
import { Button, Card, confirm, Field, H2, Loading, Problem, Screen, Toggle, useAction } from '../lib/ui';

const EMPTY = { name: '', relationship: '', phone: '', email: '', notifySos: true, notifyCheckins: true, shareLocation: true, shareMedical: false };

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
  if (!d) return <Screen><Loading error={loadError} /></Screen>;
  const set = (p: Partial<typeof EMPTY>) => setD({ ...d, ...p });
  const save = () => run(async () => { await api(id ? 'PUT' : 'POST', `/me/contacts${id ? `/${id}` : ''}`, d); changed(); router.back(); });
  return (
    <Screen footer={<><Problem text={error} /><Button label="Save" busy={busy} disabled={!d.name.trim() || !(d.phone.trim() || d.email.trim())} onPress={save} /></>}>
      <Stack.Screen options={{ title: id ? 'Edit contact' : 'New contact' }} />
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
      </Card>
      {id && <Button kind="secondary" label="Delete this contact" onPress={() => confirm('Delete this contact?', `${d.name} will no longer be told if you need help.`, 'Delete',
        () => run(async () => { await api('DELETE', `/me/contacts/${id}`); changed(); router.back(); }))} />}
    </Screen>
  );
}
