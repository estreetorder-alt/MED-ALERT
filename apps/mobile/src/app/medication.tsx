import { EVERY_DAY, type Medication } from '@medalert/shared';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, View } from 'react-native';
import { api } from '../lib/api';
import { useLoad, useSession } from '../lib/session';
import { Button, Card, Choice, confirm, DateField, Days, Field, H2, isDate, Loading, P, Problem, Screen, TimePicker, Toggle, useAction } from '../lib/ui';
import { Photo, PhotoButtons, savePhoto } from '../lib/photos';
import { deviceTimeZone } from './sign-in';

type Draft = Omit<Medication, 'id'>;
const UNITS = ['tablet', 'capsule', 'mg', 'mL', 'drops', 'puffs', 'units'];
const today = () => new Date().toLocaleDateString('en-CA');

export default function EditMedication() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { data: all, error: loadError } = useLoad<Medication[]>('/medications');
  const { changed } = useSession();
  const { busy, error, run } = useAction();
  const [d, setD] = useState<Draft | null>(id ? null : {
    name: '', dose: '1', unit: 'tablet', instructions: '', times: ['09:00'], days: EVERY_DAY, timeZone: deviceTimeZone(), startDate: today(), endDate: null, allowSkip: true, active: true, photoId: null,
  });
  /** Taken before the medication exists, so it is sent right after saving. */
  const [photo, setPhoto] = useState<string | null>(null);
  useEffect(() => {
    const found = all?.find((m) => m.id === id);
    if (found) setD((cur) => { if (cur) return cur; const { id: _, ...rest } = found; return rest; });
  }, [all, id]);
  if (!d) return <Screen><Loading error={loadError} /></Screen>;
  const set = (p: Partial<Draft>) => setD({ ...d, ...p });
  const save = () => run(async () => {
    const saved = await api<Medication>(id ? 'PUT' : 'POST', `/medications${id ? `/${id}` : ''}`, d);
    // The medication and its reminders matter more than its picture.
    if (photo) await savePhoto('medication', photo, saved.id).catch(() => {});
    changed();
    router.back();
  });
  return (
    <Screen footer={<><Problem text={error} /><Button label="Save" busy={busy} disabled={!d.name.trim() || !d.dose.trim() || !d.days || !isDate(d.startDate) || (!!d.endDate && !isDate(d.endDate))} onPress={save} /></>}>
      <Stack.Screen options={{ title: id ? 'Edit medication' : 'New medication' }} />
      <P>Copy the details from the label on your prescription.</P>
      <Card>
        <Field label="Medication name" value={d.name} onChangeText={(name) => set({ name })} />
        <Field label="Amount to take" value={d.dose} onChangeText={(dose) => set({ dose })} inputMode="decimal" />
        <Choice label="Unit" value={d.unit} onChange={(unit) => set({ unit })} options={[...new Set([...UNITS, d.unit])].map((u) => ({ value: u, label: u }))} />
        <Field label="Instructions (optional)" placeholder="For example, take with food" value={d.instructions} onChangeText={(instructions) => set({ instructions })} multiline />
      </Card>
      <Card>
        <H2>When</H2>
        {d.times.map((t, i) => <TimePicker key={i} label={d.times.length > 1 ? `Time ${i + 1}` : 'Time'} value={t} onChange={(v) => set({ times: d.times.map((x, j) => (j === i ? v : x)) })} />)}
        {d.times.length < 8 && <Button kind="secondary" icon="add" label="Add another time" onPress={() => set({ times: [...d.times, '20:00'] })} />}
        {d.times.length > 1 && <Button kind="secondary" label="Remove the last time" onPress={() => set({ times: d.times.slice(0, -1) })} />}
        <Days value={d.days} onChange={(days) => set({ days })} />
        <DateField label="Start date" value={d.startDate} onChange={(startDate) => set({ startDate })} />
        <DateField label="End date (optional)" value={d.endDate ?? ''} onChange={(v) => set({ endDate: v || null })} hint="Leave empty if there is no end." />
      </Card>
      <Card>
        <H2>Photo</H2>
        <P muted>Of the box or the pill, so you can see which one to take.</P>
        {(photo || d.photoId) && <View style={{ alignItems: 'center' }}>{photo ? <Image source={{ uri: `data:image/jpeg;base64,${photo}` }} accessibilityLabel="New photo" style={{ width: 220, height: 220, borderRadius: 12 }} /> : <Photo id={d.photoId} label={`Photo of ${d.name}`} size={220} />}</View>}
        <PhotoButtons has={!!(photo || d.photoId)} onPhoto={async (jpeg) => setPhoto(jpeg)}
          onRemove={async () => { if (photo) { setPhoto(null); return; } await api('DELETE', `/photos/${d.photoId}`); set({ photoId: null }); }} />
      </Card>
      <Card>
        <Toggle label="Allow skipping a dose" hint="Turn off if a dose should never be skipped." value={d.allowSkip} onChange={(allowSkip) => set({ allowSkip })} />
        {id && <Toggle label="Reminders on" value={d.active} onChange={(active) => set({ active })} />}
      </Card>
      {id && <Button kind="secondary" label="Delete this medication" onPress={() => confirm('Delete this medication?', 'Reminders stop and its history is deleted. To keep the history, turn reminders off instead.', 'Delete',
        () => run(async () => { await api('DELETE', `/medications/${id}`); changed(); router.back(); }))} />}
    </Screen>
  );
}
