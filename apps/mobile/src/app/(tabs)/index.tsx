import { colors, EMERGENCY_NUMBER, type Checkin, type Home } from '@medalert/shared';
import { Redirect, router } from 'expo-router';
import { ReminderCard } from '../../lib/reminder-card';
import { silenceCheckin } from '../../lib/reminders';
import { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { answer, pendingCount } from '../../lib/api';
import { useBattery } from '../../lib/live';
import { useLoad, useSession } from '../../lib/session';
import { until } from '../sharing';
import { DoseCard, SavedCard } from '../../lib/dose-card';
import { Button, Card, Divider, H1, H2, Icon, Loading, P, Problem, Row, Screen, Tiles, timeOf, useAction, when, type IconName } from '../../lib/ui';

const ACTIVITY: Record<string, [string, IconName]> = {
  CHECK_IN_CONFIRMED: ['You checked in', 'checkmark-circle'], CHECK_IN_SNOOZED: ['Check-in snoozed', 'time'], CHECK_IN_MISSED: ['Check-in missed', 'alert-circle'],
  MEDICATION_CONFIRMED: ['Medication taken', 'medkit'], MEDICATION_SKIPPED: ['Medication skipped', 'remove-circle'], MEDICATION_SNOOZED: ['Medication reminder delayed', 'time'],
  MEDICATION_MISSED: ['Medication not confirmed', 'alert-circle'], SOS_ACTIVATED: ['SOS sent', 'warning'], SOS_CANCELLED: ['SOS cancelled', 'close-circle'], SOS_RESOLVED: ['SOS resolved', 'checkmark-circle'],
  FALL_DETECTED: ['Possible fall reported', 'warning'], DEVICE_CONNECTED: ['Device connected', 'bluetooth'], DEVICE_DISCONNECTED: ['Device disconnected', 'bluetooth'],
  DEVICE_BATTERY_LOW: ['Device battery low', 'battery-dead'], HEALTH_MEASUREMENT_RECEIVED: ['Health reading saved', 'pulse'], DEVICE_SYNC_FAILED: ['Device sync failed', 'alert-circle'], HOME_ACTIVITY: ['Activity at home', 'home'],
};

export default function HomeScreen() {
  const { data: h, error, offline } = useLoad<Home>('/me/home', 20_000);
  const { version, fresh } = useSession();
  const power = useBattery();
  const [waiting, setWaiting] = useState(0);
  useEffect(() => { pendingCount().then(setWaiting); }, [version, h]);
  if (!h) return <Screen><Loading error={error} /></Screen>;
  if (!h.user.name || fresh) return <Redirect href="/welcome" />;
  const low = power.battery !== undefined && power.battery <= 15 && !power.charging;
  const quiet = !h.openCheckins.length && !h.dueDoses.length;
  return (
    <Screen>
      <H1>Hello, {h.user.name.split(' ')[0]}</H1>
      {offline && <Card tone="amber"><P bold>You are offline</P><P>Showing what was last saved. In an emergency, call {EMERGENCY_NUMBER} directly.</P></Card>}
      {waiting > 0 && <Card tone="amber"><P bold>{waiting === 1 ? 'One answer is' : `${waiting} answers are`} waiting to send</P><P>Your contacts could still be told you missed a check-in until you are back online.</P></Card>}
      {low && <Card tone="amber"><Row icon="battery-dead" tint={colors.amber} title={`Your battery is at ${power.battery}%`} detail="Please charge your phone, so you can answer check-ins and call for help." /></Card>}
      {h.alertsForMe.map((a) => (
        <Card key={a.id} tone="red"><H2>{a.kind === 'sos' ? `${a.name} needs help` : `${a.name} missed a check-in`}</H2>
          <P>{a.kind === 'sos' ? `They pressed SOS. ${when(a.at)}.` : `This may not be an emergency. Please try to reach them. ${when(a.at)}.`}</P>
          <Button kind="danger" label={a.responding ? 'You are responding. See details' : 'See details and reply'} onPress={() => Linking.openURL(a.url)} /></Card>
      ))}
      {h.activeSos && <Card tone="red"><H2>Your SOS is active</H2><Button kind="danger" label="See who is responding" onPress={() => router.push('/sos')} /></Card>}
      {h.sharing && <Card tone="green"><Row icon="navigate" tint={colors.green} title={`Sharing your location with ${h.sharing.names.join(' and ')}`} detail={`On ${until(h.sharing.until)}. Tap to change or stop.`} onPress={() => router.push('/sharing')} /></Card>}
      {h.openCheckins.map((c) => <CheckinCard key={c.id} checkin={c} />)}
      {h.dueDoses.map((d) => <DoseCard key={d.id} dose={d} />)}
      {quiet && (
        <Card tone={h.lastConfirmedAt ? 'green' : undefined}>
          <Row icon={h.lastConfirmedAt ? 'checkmark-circle' : 'time'} tint={h.lastConfirmedAt ? colors.green : undefined}
            title={h.lastConfirmedAt ? 'Nothing needs your answer' : 'No check-ins answered yet'}
            detail={h.lastConfirmedAt ? `Last check-in: ${when(h.lastConfirmedAt)}` : 'Your check-ins will appear here.'} />
        </Card>
      )}
      <Button big kind="danger" icon="warning" label="SOS: Get help now" onPress={() => router.push('/sos')} />
      <Tiles items={[
        { icon: 'navigate', label: 'Share location', onPress: () => router.push('/sharing') },
        { icon: 'people', label: 'My contacts', onPress: () => router.push('/contacts') },
        { icon: 'shield-checkmark', label: 'I look after', onPress: () => router.push('/watching') },
        { icon: 'help-circle', label: 'Help', onPress: () => router.push('/help') },
      ]} />
      <ReminderCard />
      {h.notices.filter((n) => !n.startsWith('Notifications')).map((n) => (
        <Card key={n} tone="amber"><P>{n}</P>
          {n.startsWith('Add') && <Button kind="secondary" label="Add a contact" onPress={() => router.push('/contact')} />}
          {n.startsWith('We cannot') && <Button kind="secondary" label="Open my contacts" onPress={() => router.push('/contacts')} />}
        </Card>
      ))}
      <Card>
        <H2>Coming up</H2>
        <Row icon="checkmark-circle-outline" title={h.nextCheckin ? `${h.nextCheckin.label} check-in` : 'No check-in planned'} detail={h.nextCheckin ? when(h.nextCheckin.at) : 'Tap to add one'} onPress={() => router.push('/checkins')} />
        <Divider />
        <Row icon="medkit-outline" title={h.nextDose ? h.nextDose.name : 'No medication planned'} detail={h.nextDose ? when(h.nextDose.at) : 'Tap to add one'} onPress={() => router.push('/medications')} />
        <Divider />
        <Row icon="watch-outline" title="Devices" detail={h.devices.total ? `${h.devices.connected} of ${h.devices.total} connected` : 'No devices added'} onPress={() => router.push('/devices')} />
      </Card>
      {h.activity.length > 0 && (
        <Card>
          <H2>Recent activity</H2>
          {h.activity.slice(0, 5).map((a) => {
            const [label, icon] = ACTIVITY[a.type] ?? [a.type, 'ellipse' as IconName];
            return <Row key={a.id} icon={icon} title={label} detail={[a.detail, when(a.at)].filter(Boolean).join(' · ')} />;
          })}
        </Card>
      )}
    </Screen>
  );
}

function CheckinCard({ checkin: c }: { checkin: Checkin }) {
  const { changed } = useSession();
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState(false);
  const respond = (action: 'okay' | 'snooze') => run(async () => { if (action === 'okay') await silenceCheckin(c); setSaved(!(await answer('/checkins/respond', { action, checkinId: c.id })).sent); changed(); });
  if (saved) return <SavedCard title={`${c.label} check-in`} />;
  const missed = c.status === 'missed';
  return (
    <Card tone={missed ? 'red' : 'blue'}>
      <Row icon={missed ? 'alert-circle' : 'notifications'} title={missed ? `You missed your ${c.label.toLowerCase()} check-in` : 'Are you okay?'}
        detail={missed ? 'We are contacting your emergency contacts. If you are okay, tap below and we will tell them.' : `${c.label} check-in, ${timeOf(c.scheduledFor)}`} />
      <Problem text={error} />
      <Button big kind="success" icon="checkmark-circle" label="I'm okay" busy={busy} onPress={() => respond('okay')} />
      {c.canSnooze && <Button kind="secondary" icon="time" label="Snooze" disabled={busy} onPress={() => respond('snooze')} />}
      <Button kind="danger" icon="warning" label="I need help" onPress={() => router.push({ pathname: '/sos', params: { from: 'checkin', checkinId: c.id } })} />
    </Card>
  );
}
