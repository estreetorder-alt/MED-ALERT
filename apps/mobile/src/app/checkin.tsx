import { EVERY_DAY, type CheckinSchedule } from '@medalert/shared';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useLoad, useSession } from '../lib/session';
import { Button, Card, Choice, clock, confirm, Days, Field, H2, Loading, P, Problem, Screen, TimePicker, Toggle, useAction } from '../lib/ui';
import { deviceTimeZone } from './sign-in';

type Draft = Omit<CheckinSchedule, 'id' | 'nextRunAt'>;
const minutes = (list: number[]) => list.map((n) => ({ value: n, label: `${n} min` }));

export default function EditCheckin() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { data: all, error: loadError } = useLoad<CheckinSchedule[]>('/checkins/schedules');
  const { changed } = useSession();
  const { busy, error, run } = useAction();
  const [d, setD] = useState<Draft | null>(id ? null : {
    label: 'Morning', time: '09:00', days: EVERY_DAY, timeZone: deviceTimeZone(), active: true, reminderCount: 3, reminderIntervalMin: 15, snoozeMin: 15, maxSnoozes: 2, contactIntervalMin: 10,
  });
  useEffect(() => {
    const found = all?.find((s) => s.id === id);
    if (found) setD((cur) => { if (cur) return cur; const { id: _, nextRunAt: __, ...rest } = found; return rest; });
  }, [all, id]);
  if (!d) return <Screen><Loading error={loadError} /></Screen>;
  const set = (p: Partial<Draft>) => setD({ ...d, ...p });
  const total = d.reminderCount * d.reminderIntervalMin;
  const save = () => run(async () => { await api(id ? 'PUT' : 'POST', `/checkins/schedules${id ? `/${id}` : ''}`, d); changed(); router.back(); });
  return (
    <Screen footer={<><Problem text={error} /><Button label="Save" busy={busy} disabled={!d.label.trim() || !d.days} onPress={save} /></>}>
      <Stack.Screen options={{ title: id ? 'Edit check-in' : 'New check-in' }} />
      <Card>
        <Field label="Name" value={d.label} onChangeText={(label) => set({ label })} maxLength={40} />
        <TimePicker label="Time" value={d.time} onChange={(time) => set({ time })} />
        <Days value={d.days} onChange={(days) => set({ days })} />
        {id && <Toggle label="Turned on" value={d.active} onChange={(active) => set({ active })} />}
      </Card>
      <Card>
        <H2>If you do not answer</H2>
        <P>We remind you {d.reminderCount === 1 ? 'once' : `${d.reminderCount} times`}. If there is no answer {total} minutes after {clock(d.time)}, we tell your first contact, then the next one {d.contactIntervalMin} minutes later.</P>
        <Choice label="Number of reminders" value={d.reminderCount} onChange={(reminderCount) => set({ reminderCount })} options={[1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) }))} />
        <Choice label="Time between reminders" value={d.reminderIntervalMin} onChange={(reminderIntervalMin) => set({ reminderIntervalMin })} options={minutes([5, 10, 15, 30, 60])} />
        <Choice label="Wait before telling the next contact" value={d.contactIntervalMin} onChange={(contactIntervalMin) => set({ contactIntervalMin })} options={minutes([5, 10, 20, 30])} />
      </Card>
      <Card>
        <H2>Snooze</H2>
        <Choice label="Snooze for" value={d.snoozeMin} onChange={(snoozeMin) => set({ snoozeMin })} options={minutes([10, 15, 30, 60])} />
        <Choice label="Times you can snooze" value={d.maxSnoozes} onChange={(maxSnoozes) => set({ maxSnoozes })} options={[0, 1, 2, 3].map((n) => ({ value: n, label: n ? String(n) : 'None' }))} />
      </Card>
      {id && <Button kind="secondary" label="Delete this check-in" onPress={() => confirm('Delete this check-in?', 'You will no longer be asked at this time. Its history is deleted too.', 'Delete',
        () => run(async () => { await api('DELETE', `/checkins/schedules/${id}`); changed(); router.back(); }))} />}
    </Screen>
  );
}
