import { CATEGORY_LABELS, DEVICE_CATEGORIES, type DeviceModel, type HealthDevice } from '@medalert/shared';
import { useEffect, useState } from 'react';
import { deviceWatch } from '../../modules/device-watch';
import { openDevice, shortName } from '../lib/device-parts';
import { useLoad } from '../lib/session';
import { Card, H2, Icon, Loading, P, Row, Screen, when } from '../lib/ui';

export default function Devices() {
  const { data: mine, error, offline } = useLoad<HealthDevice[]>('/devices', 20_000);
  const { data: models } = useLoad<DeviceModel[]>('/devices/models');
  const [open, setOpen] = useState<string | null>(null);
  // Removed on another phone: stop listening for it here too.
  useEffect(() => {
    if (mine && !offline && !error) deviceWatch?.list().filter((id) => !mine.some((d) => d.id === id)).forEach((id) => deviceWatch!.remove(id));
  }, [mine, offline, error]);
  if (!mine || !models) return <Screen><Loading error={error} /></Screen>;
  return (
    <Screen>
      <Card>
        <H2>Your devices</H2>
        {!mine.length && <P>No devices added yet. The app works fully without one.</P>}
        {mine.map((d) => (
          <Row key={d.id} icon="hardware-chip-outline" title={d.name} onPress={() => openDevice({ id: d.id })} detail={d.lastError ?? [
            d.connected === null ? 'Nothing received yet' : d.connected ? 'Connected' : 'Not connected right now',
            d.battery !== null && `Battery ${d.battery}%`, d.lastSyncAt && `Last heard ${when(d.lastSyncAt)}`].filter(Boolean).join('. ')} />
        ))}
      </Card>
      <H2>Add a device</H2>
      {DEVICE_CATEGORIES.map((c) => (
        <Card key={c}>
          <Row title={CATEGORY_LABELS[c]} right={<Icon name={open === c ? 'chevron-up' : 'chevron-down'} size={22} />} onPress={() => setOpen(open === c ? null : c)} />
          {open === c && models.filter((m) => m.category === c && m.compatibility !== 'none').map((m) => (
            <Row key={m.id} title={m.manufacturer === 'Various' ? shortName(m) : `${m.manufacturer}: ${m.model}`} detail={m.capabilities.join(', ')} onPress={() => openDevice({ modelId: m.id })} />
          ))}
        </Card>
      ))}
      <P muted>These connections are new and still being tested with real devices. Keep the SOS button in the app within reach.</P>
    </Screen>
  );
}
