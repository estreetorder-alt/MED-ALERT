import { describeDays, type Dose, type Home, type Medication } from '@medalert/shared';
import { router } from 'expo-router';
import { Fragment } from 'react';
import { DoseCard } from '../../lib/dose-card';
import { useLoad } from '../../lib/session';
import { Button, Card, clock, Divider, H2, Loading, P, Row, Screen, when, type IconName } from '../../lib/ui';

const STATUS: Record<Dose['status'], [string, IconName]> = {
  pending: ['Waiting', 'time'], taken: ['Taken', 'checkmark-circle'], skipped: ['Skipped', 'remove-circle'], missed: ['Not confirmed', 'alert-circle'],
};

export default function Medications() {
  const { data, error } = useLoad<Medication[]>('/medications');
  const { data: history } = useLoad<Dose[]>('/medications/history');
  const { data: home } = useLoad<Home>('/me/home', 30_000);
  if (!data) return <Screen><Loading error={error} /></Screen>;
  return (
    <Screen>
      {home?.dueDoses.map((d) => <DoseCard key={d.id} dose={d} />)}
      {!data.length && <P>Add your medications and we will remind you when each one is due.</P>}
      {data.length > 0 && <Card>
        <H2>Your medications</H2>
        {data.map((m, i) => (
          <Fragment key={m.id}>{i > 0 && <Divider />}
            <Row icon="medkit-outline" title={`${m.name}, ${m.dose} ${m.unit}`} detail={m.active ? `${m.times.map(clock).join(', ')} · ${describeDays(m.days)}` : 'Turned off'}
              onPress={() => router.push({ pathname: '/medication', params: { id: m.id } })} />
          </Fragment>
        ))}
      </Card>}
      <Button icon="add" label="Add a medication" onPress={() => router.push('/medication')} />
      {!!history?.length && <Card>
        <H2>History</H2>
        {history.filter((d) => d.status !== 'pending').slice(0, 30).map((d) => {
          const [text, icon] = STATUS[d.status];
          return <Row key={d.id} icon={icon} title={`${d.name}: ${text}`} detail={when(d.scheduledFor)} />;
        })}
      </Card>}
      <P muted>Follow the instructions from your doctor or pharmacist. MED ALERT only reminds you and keeps a record.</P>
    </Screen>
  );
}
