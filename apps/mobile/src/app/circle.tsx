import type { CirclePerson } from '@medalert/shared';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { roughLocation } from '../lib/location';
import { useLoad } from '../lib/session';
import { Button, Card, confirm, Field, H2, Loading, P, Problem, Row, Screen, Toggle, useAction } from '../lib/ui';

export default function Circle() {
  const { data, error, reload } = useLoad<{ discoverable: boolean; people: CirclePerson[] }>('/circle');
  const { busy, error: failed, run } = useAction();
  const [name, setName] = useState('');
  const [found, setFound] = useState<CirclePerson[] | null>(null);
  const [nearby, setNearby] = useState<CirclePerson[]>([]);
  const on = !!data?.discoverable;
  const look = useCallback(async () => setNearby(on ? await api<CirclePerson[]>('GET', '/circle/nearby').catch(() => []) : []), [on]);
  useEffect(() => { look(); }, [look]);
  if (!data) return <Screen><Loading error={error} /></Screen>;

  const act = (p: CirclePerson, action: string) => run(async () => { await api('POST', `/circle/${p.id}/${action}`, {}); setFound(null); await Promise.all([reload(), look()]); });
  const discover = (v: boolean) => run(async () => {
    const here = v ? await roughLocation() : null;
    if (v && !here) throw new Error('Allow location in your phone settings to be found by people nearby.');
    await api('PUT', '/circle/discovery', { discoverable: v, ...(here ? { lat: here.lat, lng: here.lng } : {}) });
    await reload();
  });
  const card = (p: CirclePerson) => (
    <Card key={p.id}>
      <Row icon="person-circle" title={p.name || p.username} detail={[`@${p.username}`, p.distance, p.state === 'outgoing' && 'Request sent', p.state === 'connected' && 'Connected'].filter(Boolean).join(' · ')} />
      {p.state === 'none' && <Button kind="secondary" label="Ask to connect" disabled={busy} onPress={() => act(p, 'connect')} />}
      {p.state === 'incoming' && <Button label="Accept" disabled={busy} onPress={() => act(p, 'accept')} />}
      {p.state !== 'none' && <Button kind="secondary" label={p.state === 'incoming' ? 'Decline' : 'Remove'} disabled={busy} onPress={() => act(p, 'remove')} />}
      {p.state !== 'none' && <Button kind="secondary" label="Block" disabled={busy} onPress={() => confirm(`Block ${p.name || p.username}?`, 'You will no longer see each other here.', 'Block', () => act(p, 'block'))} />}
    </Card>
  );
  return (
    <Screen>
      <P>My Circle is for staying in touch. People here are not told about your SOS or check-ins, and never see your medical information.</P>
      <Problem text={failed} />
      {data.people.map(card)}
      <Card>
        <H2>Find someone you know</H2>
        <Field label="Their username" value={name} onChangeText={setName} autoCapitalize="none" autoCorrect={false} />
        <Button label="Search" busy={busy} disabled={!name.trim()} onPress={() => run(async () => setFound(await api('GET', `/circle/search?username=${encodeURIComponent(name)}`)))} />
        {found && !found.length && <P>Nobody has that username.</P>}
      </Card>
      {found?.map(card)}
      <Card>
        <Toggle label="Let people nearby find me" hint="Off unless you turn it on. Others see only your name and that you are in the same area, never where you are." value={on} onChange={discover} />
      </Card>
      {nearby.filter((p) => p.state === 'none').map(card)}
    </Screen>
  );
}
