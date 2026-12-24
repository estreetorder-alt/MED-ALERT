import { EVERY_DAY, type CheckinSchedule } from '@medalert/shared';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { planBody, planFrom, PlanPicker, planTimes, type PlanValue } from '../lib/plan';
import { useLoad, useSession } from '../lib/session';
import { Button, Card, Days, Loading, P, Problem, Screen, useAction } from '../lib/ui';
import { deviceTimeZone } from './sign-in';

export default function Plan() {
  const { data, error: loadError } = useLoad<CheckinSchedule[]>('/checkins/schedules');
  const { changed } = useSession();
  const { busy, error, run } = useAction();
  const [plan, setPlan] = useState<PlanValue | null>(null);
  const [days, setDays] = useState(EVERY_DAY);
  useEffect(() => {
    if (!data || plan) return;
    setPlan(planFrom(data.map((s) => s.time)));
    if (data[0]) setDays(data[0].days);
  }, [data, plan]);
  if (!plan) return <Screen><Loading error={loadError} /></Screen>;
  const mixed = new Set(data?.map((s) => s.days)).size > 1;
  return (
    <Screen footer={<><Problem text={error} /><Button label="Save" busy={busy} disabled={!days || !planTimes(plan).length}
      onPress={() => run(async () => { await api('PUT', '/checkins/plan', { ...planBody(plan), days, timeZone: deviceTimeZone() }); changed(); router.back(); })} /></>}>
      <P>Three times a day is a good start. You can change it whenever you like.</P>
      <PlanPicker value={plan} onChange={setPlan} />
      <Card><Days value={days} onChange={setDays} />{mixed && <P muted>Your times now use different days. Saving uses these days for all of them.</P>}</Card>
    </Screen>
  );
}
