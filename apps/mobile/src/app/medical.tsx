import type { MedicalProfile } from '@medalert/shared';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useLoad } from '../lib/session';
import { Button, Card, Choice, DateField, Field, H2, isDate, Loading, P, Problem, Row, Screen, useAction, when } from '../lib/ui';

const GROUPS = ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

export default function Medical() {
  const { data, error: loadError } = useLoad<MedicalProfile>('/me/medical');
  const { data: views } = useLoad<{ id: string; viewer: string; reason: string; at: number }[]>('/me/medical/access');
  const { busy, error, run } = useAction();
  const [d, setD] = useState<MedicalProfile | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (data) setD((cur) => cur ?? data); }, [data]);
  if (!d) return <Screen><Loading error={loadError} /></Screen>;
  const field = (key: keyof MedicalProfile, label: string, extra = {}) => <Field label={label} value={d[key]} onChangeText={(v) => { setSaved(false); setD({ ...d, [key]: v }); }} {...extra} />;
  return (
    <Screen footer={<><Problem text={error} /><Button label={saved ? 'Saved' : 'Save'} icon={saved ? 'checkmark' : undefined} busy={busy} disabled={!!d.dateOfBirth && !isDate(d.dateOfBirth)} onPress={() => run(async () => { await api('PUT', '/me/medical', d); setSaved(true); })} /></>}>
      <P>This is private. Only contacts you choose can see it, and only while an SOS is open.</P>
      <Card>
        {field('fullName', 'Full name')}
        <DateField label="Date of birth" value={d.dateOfBirth} onChange={(dateOfBirth) => { setSaved(false); setD({ ...d, dateOfBirth }); }} />
        <Choice label="Blood group" value={d.bloodGroup} onChange={(bloodGroup) => { setSaved(false); setD({ ...d, bloodGroup }); }} options={GROUPS.map((g) => ({ value: g, label: g || 'Not sure' }))} />
        {field('allergies', 'Allergies', { multiline: true })}
        {field('conditions', 'Medical conditions', { multiline: true })}
        {field('emergencyInstructions', 'What should helpers know?', { multiline: true })}
      </Card>
      <Card>
        <H2>Your doctor</H2>
        {field('doctorName', 'Name')}
        {field('doctorPhone', 'Phone', { inputMode: 'tel' })}
      </Card>
      <Card>
        <H2>Who has viewed this</H2>
        {views?.length ? views.map((v) => <Row key={v.id} icon="eye" title={v.viewer} detail={`${v.reason}, ${when(v.at)}`} />) : <P muted>Nobody has viewed your medical profile.</P>}
      </Card>
    </Screen>
  );
}
