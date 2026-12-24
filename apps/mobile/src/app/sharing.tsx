import { LIVE_ALWAYS, type Contact } from '@medalert/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform } from 'react-native';
import { api } from '../lib/api';
import { startLive, stopLive } from '../lib/live';
import { useLoad, useSession } from '../lib/session';
import { Button, Card, Choice, H2, Loading, P, Problem, Row, Screen, Toggle, useAction, when } from '../lib/ui';

const TIMES = [{ value: 60, label: '1 hour' }, { value: 480, label: '8 hours' }, { value: 0, label: 'Until I turn it off' }];
export const until = (at: number) => (at === LIVE_ALWAYS ? 'until you turn it off' : `until ${when(at).replace(/^To/, 'to')}`);

/** Live location and battery, for contacts who connected their app. Both start off. */
export default function Sharing() {
  const { data, error: loadError, reload } = useLoad<Contact[]>('/me/contacts');
  const { changed } = useSession();
  const { busy, error, run } = useAction();
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [minutes, setMinutes] = useState(60);
  if (!data) return <Screen><Loading error={loadError} /></Screen>;
  const people = data.filter((c) => c.appConnected);
  const others = data.filter((c) => !c.appConnected);
  const live = people.filter((c) => c.liveUntil);
  const picked = chosen ?? (live.length ? live : people.slice(0, 1)).map((c) => c.id);
  const share = (contactIds: string[]) => run(async () => {
    if (contactIds.length && !(await startLive())) throw new Error('Allow location for MED ALERT in your phone settings, then try again.');
    await api('PUT', '/sharing', { contactIds, minutes: minutes || null });
    if (!contactIds.length) await stopLive();
    setChosen(null);
    await reload();
    changed();
  });
  const showBattery = (c: Contact, shareBattery: boolean) => run(async () => { await api('PUT', `/me/contacts/${c.id}`, { ...c, shareBattery }); await reload(); changed(); });

  return (
    <Screen>
      <Problem text={error} />
      {live.length > 0 && (
        <Card tone="green">
          <Row icon="navigate" title={`${live.map((c) => c.name).join(' and ')} can see where you are`} detail={`On ${until(live[0]!.liveUntil!)}`} />
          <Button kind="danger" icon="stop-circle" label="Stop sharing" busy={busy} onPress={() => share([])} />
        </Card>
      )}
      {!people.length ? (
        <Card>
          <H2>Connect someone first</H2>
          <P>You can share your location and battery with an emergency contact who also has MED ALERT.</P>
          {others.map((c) => <Row key={c.id} icon="person-circle" title={c.name} detail="Open to connect their app" onPress={() => router.push({ pathname: '/contact', params: { id: c.id } })} />)}
          {!others.length && <Button icon="add" label="Add a contact" onPress={() => router.push('/contact')} />}
        </Card>
      ) : <>
        <Card>
          <H2>Live location</H2>
          {people.map((c) => <Toggle key={c.id} label={c.name} hint={c.relationship || undefined} value={picked.includes(c.id)} onChange={(on) => setChosen(on ? [...picked, c.id] : picked.filter((x) => x !== c.id))} />)}
          <Choice label="For how long" value={minutes} onChange={setMinutes} options={TIMES} />
          <Button icon="navigate" label={live.length ? 'Update' : 'Start sharing'} busy={busy} disabled={!picked.length} onPress={() => share(picked)} />
          <P muted>{Platform.OS === 'android'
            ? 'Your phone sends your position about once a minute, also with the screen off. A notification shows while it is on.'
            : 'Your position is sent about once a minute while MED ALERT is open on your screen. It stops when you close it or lock the phone.'}</P>
        </Card>
        <Card>
          <H2>Battery</H2>
          <P>They see how full your phone is, and we tell them when it reaches 15%.</P>
          {people.map((c) => <Toggle key={c.id} label={`${c.name} can see my battery`} value={c.shareBattery} onChange={(on) => showBattery(c, on)} />)}
        </Card>
        {others.length > 0 && <P muted>{others.map((c) => c.name).join(', ')} {others.length > 1 ? 'have' : 'has'} not connected the app, so they cannot see these.</P>}
      </>}
    </Screen>
  );
}
