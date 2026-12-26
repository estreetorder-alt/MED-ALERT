import { formatReading, MEASUREMENTS, type CloudOption, type CloudRoute, type DeviceModel, type HealthDevice, type Reading } from '@medalert/shared';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, PermissionsAndroid, Platform, Share, Text } from 'react-native';
import { deviceWatch } from '../../modules/device-watch';
import { answer, api } from './api';
import { bluetoothSupported, findButtons, findMonitors, isSimpleButton, listen } from './bluetooth';
import { MONITORS, type Found, type MonitorType, type Stop } from './bluetooth-types';
import { connectHealthConnect, healthConnectState, openHealthConnect, syncHealthConnect, type HealthConnectState } from './health-connect';
import { useLoad } from './session';
import { Button, Card, Choice, H2, P, Problem, Row, s, timeOf, useAction } from './ui';

/** One part per way of connecting. `onDone` gets the id of the device that was added. */
interface Props { model: DeviceModel; device?: HealthDevice; onDone: (id: string) => void }
export const shortName = (m: DeviceModel) => (m.manufacturer === 'Various' ? m.model.split(' with ')[0]! : m.model);

// ------------------------------------------------------------- Bluetooth monitors

const BEFORE: Record<MonitorType, string> = {
  blood_pressure: 'Put the cuff on and take a reading as usual. It is sent when the cuff is finished.', blood_glucose: 'Take a reading, then leave the meter on. The newest reading is sent.',
  oxygen_saturation: 'Turn it on and put your finger in.', temperature: 'Turn it on and take your temperature.', weight: 'Step on the scale and stand still.', heart_rate: 'Put the monitor on. Most start when they touch your skin.',
};
/** A streaming monitor sends a value every second. One a minute is saved. */
const SAVE_EVERY = 60_000;

export function MonitorPart({ model, device, onDone }: Props) {
  const type = MONITORS[model.id]!;
  const { busy, error, run } = useAction();
  const [found, setFound] = useState<Found[] | null>(null);
  const [state, setState] = useState<'off' | 'searching' | 'connected'>('off');
  const [now, setNow] = useState<{ reading: Reading; saved: boolean; at: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const stop = useRef<Stop>(() => {});
  const saved = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  useEffect(() => () => stop.current(), []);
  if (!bluetoothSupported()) return <Card><H2>Bluetooth</H2><P>This browser cannot use Bluetooth. Use the Android app, or Chrome or Edge on a computer.</P></Card>;

  const search = () => run(async () => { stop.current(); setFound([]); stop.current = await findMonitors(type, (f) => setFound((l) => [...(l ?? []), f])); });
  const choose = (f: Found) => run(async () => {
    stop.current();
    onDone((await api<HealthDevice>('POST', '/devices', { modelId: model.id, name: f.name || shortName(model), hardwareId: f.id })).id);
  });
  const save = async (d: HealthDevice, reading: Reading) => {
    const at = Date.now();
    // With a time on it, a reading that the monitor sends again is the same reading.
    const key = reading.measuredAt !== null ? `${reading.measuredAt}-${Object.values(reading.values).join('-')}` : '';
    if (key ? key === saved.current.key : at - saved.current.at < SAVE_EVERY) { setNow((n) => ({ reading, at, saved: !!key || !!n?.saved })); return; }
    saved.current = { key, at };
    setNow({ reading, at, saved: false });
    const r = await answer(`/devices/${d.id}/events`, { ...(key ? { eventId: `ble-${type}-${key}`.replace(/[^\w:.-]/g, '-') } : {}), type: 'HEALTH_MEASUREMENT_RECEIVED', reading: { ...reading, measuredAt: reading.measuredAt ?? at } });
    if (r.sent) setNow((n) => n && { ...n, saved: true }); else setProblem('You are offline. The reading is kept on this phone and sent later.');
  };
  const start = () => run(async () => {
    setProblem(null);
    stop.current();
    stop.current = await listen(type, device!.hardwareId!, {
      onState: setState, onProblem: setProblem, onReading: (r) => { save(device!, r).catch((e) => setProblem(e.message)); },
      onBattery: (battery) => { answer(`/devices/${device!.id}/events`, { type: battery <= 20 ? 'DEVICE_BATTERY_LOW' : 'DEVICE_CONNECTED', battery }).catch(() => {}); },
    });
  });
  if (!device?.hardwareId) {
    return (
      <Card>
        <H2>Find your monitor</H2>
        <P>{BEFORE[type]} Keep it close to this {Platform.OS === 'web' ? 'computer or phone' : 'phone'}.</P>
        <Problem text={error} />
        {found?.map((f) => <Row key={f.id} icon="bluetooth" title={f.name || 'Monitor without a name'} detail="Tap to connect" onPress={() => choose(f)} />)}
        {found && !found.length && !error && <P muted>Searching. A monitor shows up only while its Bluetooth is on, often just after a reading.</P>}
        <Button icon="search" label={found ? 'Search again' : 'Search'} busy={busy} onPress={search} />
      </Card>
    );
  }
  return (
    <Card>
      <H2>Take a reading</H2>
      <P>{BEFORE[type]}</P>
      {now && <>
        <Text accessibilityLiveRegion="polite" style={s.time}>{formatReading(now.reading)}</Text>
        <P muted>{MEASUREMENTS[type].label}, {timeOf(now.at)}. {now.saved ? 'Saved to Health Readings.' : 'Saving.'}</P>
      </>}
      {state !== 'off' && <P bold>{state === 'connected' ? 'Connected. Waiting for readings.' : 'Looking for your monitor. This goes on until you stop.'}</P>}
      <Problem text={error ?? problem} />
      {state === 'off' ? <Button icon="bluetooth" label="Start" busy={busy} onPress={start} />
        : <Button kind="secondary" label="Stop" onPress={() => { stop.current(); stop.current = () => {}; setState('off'); }} />}
    </Card>
  );
}

// ------------------------------------------------- emergency buttons and home sensors

/** Without these a press still sends an SOS, but without a place and without telling this phone. */
async function askToHelp() {
  const p = PermissionsAndroid.PERMISSIONS;
  await PermissionsAndroid.requestMultiple([p.ACCESS_COARSE_LOCATION, p.ACCESS_FINE_LOCATION, ...(Number(Platform.Version) >= 33 ? [p.POST_NOTIFICATIONS] : [])]);
}

export function WatchPart({ model, device, onDone }: Props) {
  const button = model.id === 'ble-button';
  const { busy, error, run } = useAction();
  const [found, setFound] = useState<Found[] | null>(null);
  const [testing, setTesting] = useState(false);
  const [limited, setLimited] = useState(() => deviceWatch?.batteryLimited() ?? false);
  const stop = useRef<Stop>(() => {});
  useEffect(() => () => stop.current(), []);
  if (!deviceWatch) {
    return <Card><H2>{button ? 'Bluetooth button' : 'Bluetooth sensor'}</H2><P>These connect through the Android app, because it can listen while it is closed. With an iPhone, use a home hub and the private link below.</P></Card>;
  }
  const watch = deviceWatch;
  const choose = (f: Found) => run(async () => {
    stop.current();
    if (f.encrypted) throw new Error('This device has encryption turned on. Turn it off in its own app, then search again.');
    if (!f.broadcasts && !await isSimpleButton(f.id).catch(() => { throw new Error('Could not connect. Hold it close to the phone and try again.'); })) throw new Error('This button only works with its own app, so your phone would not hear a press. Please choose another one.');
    const d = await api<HealthDevice>('POST', '/devices', { modelId: model.id, name: f.name || shortName(model), hardwareId: f.id });
    const { url } = await api<{ url: string }>('POST', `/devices/${d.id}/link`);
    await askToHelp();
    watch.add({ id: d.id, address: f.id, name: d.name, button, broadcasts: f.broadcasts, url });
    onDone(d.id);
  });
  if (!device?.hardwareId) {
    return (
      <Card>
        <H2>{button ? 'Find your button' : 'Find your sensor'}</H2>
        <P>{button ? 'Tap Search, then press your button a few times.' : 'Tap Search, then open the door or walk past the sensor.'} Keep it close to this phone.</P>
        <Problem text={error} />
        {found?.map((f) => <Row key={f.id} icon="bluetooth" title={f.name || 'Device without a name'} detail={f.encrypted ? 'Encryption is on. Turn it off in its own app' : `${f.id}. Tap to connect`} onPress={() => choose(f)} />)}
        <Button icon="search" label={found ? 'Search again' : 'Search'} busy={busy} onPress={() => run(async () => { stop.current(); setFound([]); stop.current = await findButtons((f) => setFound((l) => [...(l ?? []), f])); })} />
      </Card>
    );
  }
  if (!watch.list().includes(device.id)) return <Card tone="amber"><P bold>This phone is not listening to it.</P><P>It was connected on another phone, or before you signed out. Remove it below and connect it again to use it with this phone.</P></Card>;
  return (
    <Card tone={limited ? 'amber' : undefined}>
      <H2>This phone is listening</H2>
      <P>{button ? 'A press sends an SOS to all your emergency contacts, even when the app is closed. The phone must be on, online, and near the button.' : 'Movement and doors are recorded, also when the app is closed. They never answer a check-in for you.'}</P>
      {limited && <><P bold>Android may stop listening to save battery.</P><P>Open the battery settings, find MED ALERT, and choose Don&apos;t optimize or Unrestricted.</P>
        <Button icon="battery-charging" label="Open battery settings" onPress={() => { watch.openBatterySettings(); setLimited(false); }} /></>}
      {button && (testing
        ? <><P bold>Press your button now. A message on this phone says that the test worked. No SOS is sent for this one press, for up to two minutes.</P><Button kind="secondary" label="End the test" onPress={() => { watch.cancelTest(); setTesting(false); }} /></>
        : <Button kind="secondary" icon="checkmark-circle" label="Test without sending an SOS" onPress={() => { watch.test(); setTesting(true); }} />)}
    </Card>
  );
}

// ------------------------------------------------------------------ Health Connect

const SHARE_FROM: Record<string, string> = {
  'galaxy-ring': 'Samsung Health, under Settings, Health Connect', 'garmin-watch': 'Garmin Connect, under Settings, Connected apps, Health Connect', oura: 'the Oura app, under Settings, Health Connect', fitbit: 'the Fitbit app, under Settings, Health Connect',
};
export function HealthConnectPart({ model, device, onDone }: Props) {
  const { busy, error, run } = useAction();
  const [state, setState] = useState<HealthConnectState | null>(null);
  const [added, setAdded] = useState<number | null>(null);
  useEffect(() => { healthConnectState().then(setState, () => setState('unsupported')); }, []);
  if (state === null) return null;
  const from = SHARE_FROM[model.id] ?? "your device's own app, in its settings";
  return (
    <Card>
      <H2>Health Connect</H2>
      {state === 'unsupported' ? <P>{Platform.OS === 'android' ? 'This phone does not have Health Connect.' : 'This way works in the Android app only.'}</P>
        : state === 'missing' ? <><P>Install or update Health Connect first. It is free, from Google.</P><Button label="Get Health Connect" onPress={() => run(async () => openHealthConnect())} /></>
        : device ? <><P>We read new values when you open the app, and about every half hour if you allowed reading in the background.</P>
            {added !== null && <P bold>{added ? `${added} new readings.` : 'Nothing new.'}</P>}
            <Button kind="secondary" icon="refresh" label="Read now" busy={busy} onPress={() => run(async () => setAdded(await syncHealthConnect()))} /></>
        : <><P>1. Open {from}, and turn on sharing.</P><P>2. Tap Connect and choose what MED ALERT may read.</P>
            <Button icon="heart" label="Connect" busy={busy} onPress={() => run(async () => onDone(await connectHealthConnect(model.id, shortName(model))))} /></>}
      <Problem text={error} />
    </Card>
  );
}

// ----------------------------------------------------------------- maker accounts

export function CloudPart({ model, device, kind }: Props & { kind: CloudRoute }) {
  const { data } = useLoad<CloudOption[]>('/devices/cloud');
  const { busy, error, run } = useAction();
  const [added, setAdded] = useState<number | null>(null);
  const option = data?.find((c) => c.kind === kind);
  if (!option) return null;
  const signIn = () => run(async () => {
    const { url } = await api<{ url: string }>('POST', `/devices/cloud/${kind}`, { modelId: model.id });
    // A new tab would be blocked, because the tap was a moment ago.
    if (Platform.OS === 'web') window.location.href = url; else await Linking.openURL(url);
  });
  const broken = device?.lastError?.startsWith('Please connect');
  return (
    <Card tone={broken ? 'amber' : undefined}>
      <H2>{option.name} account</H2>
      {device && !broken ? <><P>New readings arrive about every 15 minutes after {option.name} has them.</P>
          {added !== null && <P bold>{added ? `${added} new readings.` : 'Nothing new.'}</P>}
          <Button kind="secondary" icon="refresh" label="Read now" busy={busy} onPress={() => run(async () => setAdded((await api<{ stored: number }>('POST', `/devices/${device.id}/sync`)).stored))} /></>
        : option.available ? <><P>You sign in on the {option.name} website. We never see your password there.</P><Button icon="log-in" label={`Sign in to ${option.name}`} busy={busy} onPress={signIn} /></>
        : <P>Not available yet. MED ALERT staff have to register with {option.name} first.</P>}
      <Problem text={error} />
    </Card>
  );
}

// ------------------------------------------------------------------- private link

type Guide = 'watch' | 'home' | 'pendant' | 'other';
const GUIDES: Record<Guide, { label: string; steps: (url: string) => string[] }> = {
  watch: { label: 'Apple Watch', steps: () => [
    'On your iPhone open the Shortcuts app and tap +.', 'Add the action Get Contents of URL and paste the link into it.', 'Open the arrow next to it. Set Method to POST and Request Body to JSON.',
    'Tap Add new field, choose Text. Key: event. Text: sos.', 'Name the shortcut SOS. Tap the i at the bottom and turn on Show on Apple Watch.',
    'On the watch, open Shortcuts and tap SOS. You can also put it on your watch face, or on the Action button of an Apple Watch Ultra.', 'The first run asks for permission to connect. Do that now, not in an emergency. It sends a real SOS, so tell your contacts first and cancel it in the app.'] },
  home: { label: 'Home hub', steps: (url) => [
    'In Home Assistant, add this to configuration.yaml and restart:', `rest_command:\n  med_alert:\n    url: "${url}"\n    method: POST\n    content_type: application/json\n    payload: '{"event":"{{ event }}"}'`,
    'In an automation, call rest_command.med_alert with event set to sos, motion, door_open, door_closed, bed_in or bed_out.', 'Other hubs work too if they can send a web request (POST).'] },
  pendant: { label: 'GPS pendant', steps: (url) => [
    'Many GPS pendants with a SIM card work with Traccar, a free tracking server. Set your pendant to report to your Traccar server.', 'Add this to traccar.xml and restart it:', `<entry key='event.forward.url'>${url}</entry>`,
    'SOS, fall, low battery and position then arrive here. Use one Traccar server for each person, because it forwards every pendant it knows.', 'If a monitoring company runs your pendant, ask if it can call a web address (webhook) on an alarm, and give them this link.'] },
  other: { label: 'Something else', steps: () => ['Send a POST request to the link with this JSON:', '{"event":"sos"}', 'Other events: fall, motion, door_open, door_closed, bed_in, bed_out, battery. You can add battery, lat, lng and accuracy.',
    'Readings look like this:', '{"event":"reading","type":"heart_rate","value":72,"unit":"bpm"}'] },
};
const START: Record<string, Guide> = { 'apple-watch': 'watch', pendant: 'pendant', 'home-sensors': 'home', 'ble-button': 'home' };

export function LinkPart({ model, device, onDone }: Props) {
  const { busy, error, run } = useAction();
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [guide, setGuide] = useState<Guide>(START[model.id] ?? 'other');
  const make = useCallback(async () => {
    const id = device?.id ?? (await api<HealthDevice>('POST', '/devices', { modelId: model.id, name: shortName(model) })).id;
    setUrl((await api<{ url: string }>('POST', `/devices/${id}/link`)).url);
    onDone(id);
  }, [device?.id, model, onDone]);
  const copy = () => run(async () => {
    if (Platform.OS === 'web') { await navigator.clipboard.writeText(url!); setCopied(true); } else await Share.share({ message: url! });
  });
  return (
    <Card>
      <H2>Private link</H2>
      <P>A web address for this one device. Whatever sends to it can raise an SOS or add readings, and can never see your information. Treat it like a key.</P>
      {url ? <>
        <Text selectable style={[s.p, { fontWeight: '700' }]}>{url}</Text>
        <Button icon="copy" label={copied ? 'Copied' : Platform.OS === 'web' ? 'Copy the link' : 'Share or copy the link'} busy={busy} onPress={copy} />
        <P muted>Set it up now. For safety the link is not shown again, but you can make a new one.</P>
        <Choice label="Connect it to" value={guide} onChange={setGuide} options={Object.entries(GUIDES).map(([value, g]) => ({ value: value as Guide, label: g.label }))} />
        {GUIDES[guide].steps(url).map((t) => <Text key={t} selectable style={[s.p, /^[{<]|^rest_/.test(t) && { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 15, lineHeight: 22 }]}>{t}</Text>)}
      </> : <>
        {device?.linked && <P bold>A link is in use. Making a new one turns the old one off.</P>}
        <Button kind={device?.linked ? 'secondary' : 'primary'} icon="link" label={device?.linked ? 'Make a new link' : 'Make a link'} busy={busy} onPress={() => run(make)} />
      </>}
      <Problem text={error} />
    </Card>
  );
}

export const openDevice = (p: { id: string } | { modelId: string }) => router.push({ pathname: '/device', params: p });
