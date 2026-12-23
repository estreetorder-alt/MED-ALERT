import { CATEGORY_LABELS, COMPAT_LABELS, DEVICE_CATEGORIES, type DeviceModel, type HealthDevice } from '@medalert/shared';
import { useState } from 'react';
import { Platform } from 'react-native';
import { api } from '../lib/api';
import { sendTestNotification } from '../lib/reminders';
import { useLoad } from '../lib/session';
import { Button, Card, confirm, H2, Icon, Loading, P, Problem, Row, Screen, useAction, when } from '../lib/ui';

export default function Devices() {
  const { data: mine, error, reload } = useLoad<HealthDevice[]>('/devices');
  const { data: models } = useLoad<DeviceModel[]>('/devices/models');
  const { busy, error: failed, run } = useAction();
  const [open, setOpen] = useState<string | null>(null);
  const [tested, setTested] = useState(false);
  if (!mine || !models) return <Screen><Loading error={error} /></Screen>;
  const add = (m: DeviceModel) => run(async () => { await api('POST', '/devices', { modelId: m.id, name: m.manufacturer === 'Various' ? m.model.split(' with ')[0]! : m.model }); await reload(); });
  return (
    <Screen>
      <Problem text={failed} />
      <Card>
        <H2>Your devices</H2>
        {!mine.length && <P>No devices added yet. The app works fully without one.</P>}
        {mine.map((d) => (
          <Card key={d.id}>
            <Row icon="hardware-chip-outline" title={d.name} detail={[
              COMPAT_LABELS[d.compatibility], d.connected === null ? 'Not connected yet' : d.connected ? 'Connected' : 'Disconnected',
              d.battery !== null && `Battery ${d.battery}%`, d.lastSyncAt && `Last sync ${when(d.lastSyncAt)}`, d.lastError && `Problem: ${d.lastError}`].filter(Boolean).join('. ')} />
            <Button kind="secondary" label={`Remove ${d.name}`} onPress={() => confirm('Remove this device?', 'Readings you already have are kept.', 'Remove', () => run(async () => { await api('DELETE', `/devices/${d.id}`); await reload(); }))} />
          </Card>
        ))}
        {Platform.OS !== 'web' && <Button kind="secondary" icon="notifications" label={tested ? 'Sent. Lock your phone now' : 'Test a reminder on my watch'} onPress={() => run(async () => { await sendTestNotification(); setTested(true); })} />}
      </Card>
      <H2>What works with MED ALERT</H2>
      {DEVICE_CATEGORIES.map((c) => (
        <Card key={c}>
          <Row title={CATEGORY_LABELS[c]} right={<Icon name={open === c ? 'chevron-up' : 'chevron-down'} size={22} />} onPress={() => setOpen(open === c ? null : c)} />
          {open === c && models.filter((m) => m.category === c).map((m) => (
            <Card key={m.id} tone={m.compatibility === 'none' ? undefined : 'blue'}>
              <P bold>{m.manufacturer === 'Various' ? m.model : `${m.manufacturer}: ${m.model}`}</P>
              <P>{COMPAT_LABELS[m.compatibility]}. {m.testing}.</P>
              <P muted>{m.limitations}</P>
              {m.compatibility !== 'none' && !mine.some((d) => d.modelId === m.id) && <Button kind="secondary" label="Add" busy={busy} onPress={() => add(m)} />}
            </Card>
          ))}
        </Card>
      ))}
    </Screen>
  );
}
