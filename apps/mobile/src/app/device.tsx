import { CLOUD_ROUTES, COMPAT_LABELS, type CloudRoute, type DeviceModel, type DeviceRoute, type HealthDevice } from '@medalert/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform } from 'react-native';
import { deviceWatch } from '../../modules/device-watch';
import { api } from '../lib/api';
import { CloudPart, HealthConnectPart, LinkPart, MonitorPart, shortName, WatchPart } from '../lib/device-parts';
import { forgetHealthConnect } from '../lib/health-connect';
import { sendTestNotification } from '../lib/reminders';
import { useLoad } from '../lib/session';
import { Button, Card, confirm, H1, H2, Loading, P, Problem, Row, Screen, useAction, when } from '../lib/ui';

const isCloud = (r: DeviceRoute): r is CloudRoute => (CLOUD_ROUTES as readonly DeviceRoute[]).includes(r);
/** The way this device was connected, so its page shows only that one. */
function routeOf(d: HealthDevice): DeviceRoute | null {
  if (d.cloud) return d.cloud;
  if (d.hardwareId?.startsWith('health-connect:')) return 'health_connect';
  if (d.hardwareId) return d.routes.find((r) => r === 'bluetooth' || r === 'button' || r === 'sensor') ?? null;
  return d.linked ? 'link' : null;
}

export default function Device() {
  const params = useLocalSearchParams<{ id?: string; modelId?: string }>();
  const [added, setAdded] = useState<string | null>(null);
  const id = params.id ?? added;
  const { data: models, error } = useLoad<DeviceModel[]>('/devices/models');
  const { data: mine, reload } = useLoad<HealthDevice[]>('/devices', 15_000);
  const { error: failed, run } = useAction();
  const [tested, setTested] = useState(false);
  const onDone = useCallback((newId: string) => { setAdded(newId); reload(); }, [reload]);
  if (!models || !mine) return <Screen><Loading error={error} /></Screen>;
  const device = mine.find((d) => d.id === id);
  const model = models.find((m) => m.id === (device?.modelId ?? params.modelId));
  if (!model) return <Screen><P>This device was removed.</P></Screen>;
  const used = device && routeOf(device);
  // A watch keeps mirroring reminders next to any other way.
  const routes = model.routes.filter((r) => !used || r === used || r === 'mirror' || (r === 'link' && model.id === 'apple-watch'));
  const props = { model, device, onDone };
  const remove = () => confirm('Remove this device?', 'Readings you already have are kept.', 'Remove', () => run(async () => {
    await api('DELETE', `/devices/${device!.id}`);
    deviceWatch?.remove(device!.id);
    if (used === 'health_connect') await forgetHealthConnect();
    router.back();
  }));
  return (
    <Screen>
      <H1>{device?.name ?? shortName(model)}</H1>
      {device ? (
        <Card tone={device.lastError ? 'amber' : device.connected ? 'green' : undefined}>
          <Row icon="hardware-chip-outline" title={device.lastError ?? (device.connected ? 'Connected' : device.connected === null ? 'Added. Nothing received yet' : 'Not connected right now')}
            detail={[device.lastSyncAt && `Last heard ${when(device.lastSyncAt)}`, device.battery !== null && `Battery ${device.battery}%`].filter(Boolean).join('. ')} />
        </Card>
      ) : null}
      <Card tone="blue"><P bold>{COMPAT_LABELS[model.compatibility]}. {model.testing}.</P><P>{model.limitations}</P></Card>
      {routes.map((r) => (
        r === 'bluetooth' ? <MonitorPart key={r} {...props} />
        : r === 'button' || r === 'sensor' ? <WatchPart key={r} {...props} />
        : r === 'health_connect' ? <HealthConnectPart key={r} {...props} />
        : r === 'link' ? <LinkPart key={r} {...props} />
        : isCloud(r) ? <CloudPart key={r} {...props} kind={r} />
        : <Card key={r}><H2>Reminders on your wrist</H2><P>Your watch shows reminders from this phone when the phone is locked. There is nothing to connect.</P>
            {Platform.OS !== 'web' && <Button kind="secondary" icon="notifications" label={tested ? 'Sent. Lock your phone now' : 'Test a reminder on my watch'} onPress={() => run(async () => { await sendTestNotification(); setTested(true); })} />}</Card>
      ))}
      <Problem text={failed} />
      {device && <History id={device.id} />}
      {device && <Button kind="secondary" label={`Remove ${device.name}`} onPress={remove} />}
    </Screen>
  );
}

const WORDS: Record<string, string> = {
  SOS_ACTIVATED: 'SOS sent', FALL_DETECTED: 'Fall reported', DEVICE_CONNECTED: 'Connected', DEVICE_DISCONNECTED: 'Disconnected', DEVICE_BATTERY_LOW: 'Battery low', DEVICE_SYNC_FAILED: 'Could not sync', HEALTH_MEASUREMENT_RECEIVED: 'Reading received',
};
function History({ id }: { id: string }) {
  const { data } = useLoad<{ id: string; type: string; at: number; detail: string }[]>(`/devices/${id}/history`, 15_000);
  if (!data?.length) return null;
  return <Card><H2>Recent activity</H2>{data.slice(0, 15).map((e) => <Row key={e.id} title={WORDS[e.type] ?? e.detail.split(', ')[0]!} detail={when(e.at)} />)}</Card>;
}
