import { useState } from 'react';
import { Platform } from 'react-native';
import { api } from '../lib/api';
import { ReminderCard } from '../lib/reminder-card';
import { useLoad, useSession } from '../lib/session';
import { Button, Card, confirm, Field, H2, Loading, P, Problem, Row, Screen, useAction } from '../lib/ui';

interface Person { id: string; name: string; sos: number; checkins: number }

/** The other side of an emergency contact: the people whose alerts come to this app. */
export default function Watching() {
  const { data, error: loadError, reload } = useLoad<Person[]>('/me/watching');
  const { changed } = useSession();
  const { busy, error, run } = useAction();
  const [code, setCode] = useState('');
  const [added, setAdded] = useState<string | null>(null);
  if (!data) return <Screen><Loading error={loadError} /></Screen>;
  const join = () => run(async () => { setAdded((await api<{ name: string }>('POST', '/me/watching', { code })).name); setCode(''); await reload(); changed(); });
  return (
    <Screen>
      <P>When someone here presses SOS or misses a check-in, we tell you in this app.</P>
      {data.length > 0 && <Card>
        {data.map((p) => <Row key={p.id} icon="person-circle" title={p.name} detail={`You hear about ${[p.sos && 'SOS', p.checkins && 'missed check-ins'].filter(Boolean).join(' and ') || 'nothing yet'}`}
          right={<Button kind="secondary" label="Stop" disabled={busy} onPress={() => confirm(`Stop getting alerts from ${p.name}?`, 'Please tell them, so they can choose someone else.', 'Stop', () => run(async () => { await api('DELETE', `/me/watching/${p.id}`); await reload(); }))} />} />)}
      </Card>}
      {data.length > 0 && <ReminderCard />}
      {data.length > 0 && Platform.OS === 'android' && (
        <Card tone="amber"><P bold>On Android, keep this app open to be alerted</P><P>For alerts at any time, also open MED ALERT in Chrome, sign in there and turn on reminders.</P></Card>
      )}
      <Card>
        <H2>Add someone</H2>
        <P>Ask them to open your name in their Emergency Contacts and choose Get a code.</P>
        <Field label="Their code" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} maxLength={9} placeholder="ABCD-2345" />
        <Problem text={error} />
        {added && <P bold>You will now get alerts from {added}.</P>}
        <Button label="Connect" busy={busy} disabled={code.replace(/[^a-z0-9]/gi, '').length !== 8} onPress={join} />
      </Card>
    </Screen>
  );
}
