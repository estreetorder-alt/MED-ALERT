import { describeDays, type Checkin, type CheckinSchedule, type MissReason } from '@medalert/shared';
import { router } from 'expo-router';
import { useLoad } from '../../lib/session';
import { Button, Card, clock, Divider, H2, Loading, P, Row, Screen, timeOf, when, type IconName } from '../../lib/ui';
import { Fragment } from 'react';

const STATUS: Record<Checkin['status'], [string, IconName]> = {
  pending: ['Waiting for your answer', 'time'], confirmed: ['You were okay', 'checkmark-circle'], confirmed_late: ['Answered late', 'checkmark-circle-outline'],
  help_requested: ['You asked for help', 'warning'], missed: ['Missed', 'alert-circle'], cancelled: ['Cancelled', 'close-circle'],
};
const REASON: Record<MissReason, string> = {
  no_response: 'No answer was received', delivery_failed: 'The reminder may not have reached your phone', notifications_off: 'Notifications were off on your phone',
  phone_offline: 'Your phone had been offline', battery_empty: 'Your phone battery may have run out',
};

export default function Checkins() {
  const { data, error } = useLoad<CheckinSchedule[]>('/checkins/schedules');
  const { data: history } = useLoad<Checkin[]>('/checkins/history');
  if (!data) return <Screen><Loading error={error} /></Screen>;
  return (
    <Screen>
      <P>We ask if you are okay at these times. If you do not answer, we remind you, then tell your contacts. Tap a time to change its reminders.</P>
      {data.length > 0 && <Card>
        <H2>{data.filter((s) => s.active).length === 1 ? 'Once a day' : `${data.filter((s) => s.active).length} times a day`}</H2>
        {data.map((s, i) => (
          <Fragment key={s.id}>{i > 0 && <Divider />}
            <Row icon={s.active ? 'notifications' : 'notifications-off-outline'} title={`${s.label}, ${clock(s.time)}`} detail={s.active ? describeDays(s.days) : 'Turned off'}
              onPress={() => router.push({ pathname: '/checkin', params: { id: s.id } })} />
          </Fragment>
        ))}
      </Card>}
      <Button icon="time" label={data.length ? 'Change how often or when' : 'Choose when to be asked'} onPress={() => router.push('/plan')} />
      {!!history?.length && <Card>
        <H2>History</H2>
        {history.slice(0, 20).map((c) => {
          const [text, icon] = STATUS[c.status];
          return <Row key={c.id} icon={icon} title={`${c.label}: ${text}`} detail={[when(c.scheduledFor), c.resolvedAt && `answered ${timeOf(c.resolvedAt)}`, c.missReason && REASON[c.missReason]].filter(Boolean).join('. ')} />;
        })}
      </Card>}
    </Screen>
  );
}
