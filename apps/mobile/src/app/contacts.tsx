import type { Contact } from '@medalert/shared';
import { router } from 'expo-router';
import { api } from '../lib/api';
import { useLoad } from '../lib/session';
import { Button, Card, Loading, P, Problem, Row, Screen, useAction } from '../lib/ui';

export default function Contacts() {
  const { data, error, reload } = useLoad<Contact[]>('/me/contacts');
  const { busy, error: failed, run } = useAction();
  if (!data) return <Screen><Loading error={error} /></Screen>;
  const moveUp = (i: number) => run(async () => {
    const ids = data.map((c) => c.id);
    [ids[i - 1], ids[i]] = [ids[i]!, ids[i - 1]!];
    await api('POST', '/me/contacts/order', { ids });
    await reload();
  });
  const gets = (c: Contact) => [c.notifySos && 'SOS', c.notifyCheckins && 'missed check-ins'].filter(Boolean).join(' and ') || 'nothing yet';
  return (
    <Screen>
      <P>An SOS goes to everyone at once. For a missed check-in we start with the first person and work down the list.</P>
      <Problem text={failed} />
      {data.map((c, i) => (
        <Card key={c.id}>
          <Row icon="person-circle" title={`${i + 1}. ${c.name}`} detail={[c.relationship, `Told about ${gets(c)}`, c.appConnected ? 'App connected' : 'App not connected'].filter(Boolean).join('. ')} onPress={() => router.push({ pathname: '/contact', params: { id: c.id } })} />
          {i > 0 && <Button kind="secondary" icon="arrow-up" label="Move up" disabled={busy} onPress={() => moveUp(i)} />}
        </Card>
      ))}
      <Button icon="add" label="Add a contact" onPress={() => router.push('/contact')} />
    </Screen>
  );
}
