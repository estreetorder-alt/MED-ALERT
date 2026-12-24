import { colors as k, type WatchedPerson } from '@medalert/shared';
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { api } from '../lib/api';
import { Avatar } from '../lib/photos';
import { ReminderCard } from '../lib/reminder-card';
import { alertsRingWhenClosed } from '../lib/reminders';
import { useLoad, useSession } from '../lib/session';
import { Button, Card, confirm, Field, H2, Loading, P, Problem, Row, Screen, useAction, when } from '../lib/ui';

/** Positions older than this are not called current. */
const FRESH = 3 * 60_000;

/** The other side of an emergency contact: the people whose alerts come to this app. */
export default function Watching() {
  const { data, error: loadError, reload } = useLoad<WatchedPerson[]>('/me/watching', 30_000);
  const { changed } = useSession();
  const { busy, error, run } = useAction();
  const [code, setCode] = useState('');
  const [added, setAdded] = useState<string | null>(null);
  if (!data) return <Screen><Loading error={loadError} /></Screen>;
  const join = () => run(async () => { setAdded((await api<{ name: string }>('POST', '/me/watching', { code })).name); setCode(''); await reload(); changed(); });
  const stop = (p: WatchedPerson) => confirm(`Stop getting alerts from ${p.name}?`, 'Please tell them, so they can choose someone else.', 'Stop',
    () => run(async () => { await api('DELETE', `/me/watching/${p.id}`); await reload(); }));
  return (
    <Screen>
      <P>When someone here presses SOS or misses a check-in, we tell you in this app.</P>
      {data.map((p) => <Person key={p.id} person={p} busy={busy} onStop={() => stop(p)} />)}
      {data.length > 0 && <ReminderCard />}
      {data.length > 0 && !alertsRingWhenClosed() && (
        <Card tone="amber"><P bold>Keep this app open to be alerted right away</P><P>While it is closed, an alert can arrive up to an hour late. For alerts at any time, also open MED ALERT in Chrome, sign in there and turn on reminders.</P></Card>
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

function Person({ person: p, busy, onStop }: { person: WatchedPerson; busy: boolean; onStop: () => void }) {
  const low = !!p.battery && p.battery.level <= 15 && !p.battery.charging;
  const current = !!p.location && Date.now() - p.location.at < FRESH;
  return (
    <Card>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Avatar id={p.photoId} name={p.name} size={64} />
        <View style={{ flex: 1 }}><H2>{p.name}</H2><P muted>{`You hear about ${[p.sos && 'SOS', p.checkins && 'missed check-ins'].filter(Boolean).join(' and ') || 'nothing yet'}`}</P></View>
      </View>
      {p.battery && <Row icon={p.battery.charging ? 'battery-charging' : low ? 'battery-dead' : p.battery.level > 60 ? 'battery-full' : 'battery-half'} tint={low ? k.red : undefined}
        title={`Phone battery ${p.battery.level}%${p.battery.charging ? ', charging' : ''}`} detail={when(p.battery.at)} />}
      {p.liveUntil && (p.location
        ? <Row icon="location" title={current ? 'Sharing live location' : 'Last known location'} detail={`${when(p.location.at)}${current ? '' : '. They may have moved.'}`} />
        : <Row icon="location-outline" title="Sharing live location" detail="Waiting for the first position from their phone." />)}
      {p.location && <Button icon="map" label="Open in Maps" onPress={() => Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${p.location!.lat},${p.location!.lng}`)} />}
      {p.phone && <Button kind="secondary" icon="call" label={`Call ${p.name.split(' ')[0]}`} onPress={() => Linking.openURL(`tel:${p.phone}`)} />}
      <Button kind="secondary" label="Stop getting their alerts" disabled={busy} onPress={onStop} />
    </Card>
  );
}
