import { formatReading, MEASUREMENTS, type Measurement, type MeasurementType } from '@medalert/shared';
import { useState } from 'react';
import { api, newId } from '../lib/api';
import { useLoad } from '../lib/session';
import { Button, Card, Choice, Field, H2, Loading, P, Problem, Row, Screen, useAction, when } from '../lib/ui';

const TYPES = Object.entries(MEASUREMENTS).filter(([, m]) => m.fields.length).map(([value, m]) => ({ value: value as MeasurementType, label: m.label }));
const FIELD: Record<string, string> = { systolic: 'Top number (systolic)', diastolic: 'Bottom number (diastolic)', value: 'Reading' };

export default function Readings() {
  const { data, error, reload } = useLoad<Measurement[]>('/measurements');
  const { busy, error: failed, run } = useAction();
  const [adding, setAdding] = useState(false);
  const [type, setType] = useState<MeasurementType>('blood_pressure');
  const [unit, setUnit] = useState<string>('mmHg');
  const [values, setValues] = useState<Record<string, string>>({});
  if (!data) return <Screen><Loading error={error} /></Screen>;
  const spec = MEASUREMENTS[type];
  const save = () => run(async () => {
    const reading = { type, unit, measuredAt: Date.now(), values: Object.fromEntries(spec.fields.map((f) => [f, Number(values[f])])) };
    await api('POST', '/measurements', { eventId: newId(), reading });
    setValues({}); setAdding(false);
    await reload();
  });
  return (
    <Screen>
      {adding ? (
        <Card>
          <H2>Add a reading</H2>
          <Choice label="Type" value={type} onChange={(t) => { setType(t); setUnit(MEASUREMENTS[t].units[0]); setValues({}); }} options={TYPES} />
          {spec.fields.map((f) => <Field key={f} label={FIELD[f]!} value={values[f] ?? ''} onChangeText={(v) => setValues({ ...values, [f]: v })} inputMode="decimal" />)}
          {spec.units.length > 1 && <Choice label="Unit" value={unit} onChange={setUnit} options={spec.units.map((u) => ({ value: u as string, label: u }))} />}
          <Problem text={failed} />
          <Button label="Save reading" busy={busy} disabled={spec.fields.some((f) => !values[f]?.trim())} onPress={save} />
          <Button kind="secondary" label="Cancel" onPress={() => setAdding(false)} />
        </Card>
      ) : <Button icon="add" label="Add a reading" onPress={() => setAdding(true)} />}
      {data.length ? <Card>{data.map((m) => <Row key={m.id} icon="pulse" title={formatReading(m)} detail={`${MEASUREMENTS[m.type].label}. ${when(m.measuredAt)}. ${m.source}${m.note && m.type !== 'ecg' ? `. ${m.note}` : ''}`} />)}</Card> : <P>No readings yet.</P>}
      <P muted>MED ALERT records your readings. It does not interpret them. Ask your doctor what they mean for you.</P>
    </Screen>
  );
}
