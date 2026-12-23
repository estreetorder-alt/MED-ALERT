import type { Dose } from '@medalert/shared';
import { answer } from './api';
import { useSession } from './session';
import { Button, Card, P, Problem, Row, timeOf, useAction } from './ui';

export function DoseCard({ dose: d }: { dose: Dose }) {
  const { changed } = useSession();
  const { busy, error, run } = useAction();
  const respond = (action: 'taken' | 'later' | 'skip') => run(async () => { await answer('/medications/respond', { action, doseId: d.id }); changed(); });
  return (
    <Card tone="blue">
      <Row icon="medkit" title={`${d.name}, ${d.dose} ${d.unit}`} detail={`Due at ${timeOf(d.scheduledFor)}`} />
      {d.instructions ? <P>{d.instructions}</P> : null}
      <Problem text={error} />
      <Button kind="success" icon="checkmark-circle" label="Taken" busy={busy} onPress={() => respond('taken')} />
      <Button kind="secondary" icon="time" label="Remind me later" disabled={busy} onPress={() => respond('later')} />
      {d.allowSkip && <Button kind="secondary" label="Skip this dose" disabled={busy} onPress={() => respond('skip')} />}
    </Card>
  );
}
