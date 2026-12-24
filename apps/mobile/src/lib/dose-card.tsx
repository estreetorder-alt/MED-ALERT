import type { Dose } from '@medalert/shared';
import { useState } from 'react';
import { View } from 'react-native';
import { answer } from './api';
import { Photo } from './photos';
import { useSession } from './session';
import { Button, Card, P, Problem, Row, timeOf, useAction } from './ui';

/** Shown when an answer is stored on the phone but has not reached the server. */
export const SavedCard = ({ title }: { title: string }) => (
  <Card tone="amber"><Row icon="cloud-offline" title={title} detail="Your answer is saved on this phone and will be sent when you are online." /></Card>
);

export function DoseCard({ dose: d }: { dose: Dose }) {
  const { changed } = useSession();
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState(false);
  const respond = (action: 'taken' | 'later' | 'skip') => run(async () => { setSaved(!(await answer('/medications/respond', { action, doseId: d.id })).sent); changed(); });
  if (saved) return <SavedCard title={d.name} />;
  return (
    <Card tone="blue">
      <Row icon="medkit" title={`${d.name}, ${d.dose} ${d.unit}`} detail={`Due at ${timeOf(d.scheduledFor)}`} />
      {d.photoId && <View style={{ alignItems: 'center' }}><Photo id={d.photoId} label={`Photo of ${d.name}`} size={180} /></View>}
      {d.instructions ? <P>{d.instructions}</P> : null}
      <Problem text={error} />
      <Button kind="success" icon="checkmark-circle" label="Taken" busy={busy} onPress={() => respond('taken')} />
      <Button kind="secondary" icon="time" label="Remind me later" disabled={busy} onPress={() => respond('later')} />
      {d.allowSkip && <Button kind="secondary" label="Skip this dose" disabled={busy} onPress={() => respond('skip')} />}
    </Card>
  );
}
