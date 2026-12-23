import type { LoginDevice, User } from '@medalert/shared';
import { useEffect, useState } from 'react';
import { Linking, Platform, Share } from 'react-native';
import { api } from '../lib/api';
import { askForExactAlarms, exactAlarmsAllowed, notificationsAllowed } from '../lib/reminders';
import { useLoad, useSession } from '../lib/session';
import { Button, Card, confirm, Field, H2, Loading, P, Problem, Row, Screen, Toggle, useAction, when } from '../lib/ui';
import { deviceTimeZone } from './sign-in';

export default function Settings() {
  const { data: user, error, reload } = useLoad<User>('/me');
  const { data: devices, reload: reloadDevices } = useLoad<LoginDevice[]>('/auth/devices');
  const { signOut, changed, version } = useSession();
  const { busy, error: failed, run } = useAction();
  const [name, setName] = useState<string | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const [phone, setPhone] = useState({ allowed: true, exact: true });
  const [word, setWord] = useState('');
  useEffect(() => { Promise.all([notificationsAllowed(), exactAlarmsAllowed()]).then(([allowed, exact]) => setPhone({ allowed: allowed !== false, exact }), () => {}); }, [version]);
  if (!user) return <Screen><Loading error={error} /></Screen>;
  const save = (p: Partial<User>) => run(async () => { await api('PATCH', '/me', p); await reload(); changed(); });
  const zone = deviceTimeZone();
  const exportData = () => run(async () => {
    const text = JSON.stringify(await api('GET', '/me/export'), null, 2);
    if (Platform.OS !== 'web') { await Share.share({ message: text, title: 'My MED ALERT data' }); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = 'medalert-export.json';
    a.click();
  });
  return (
    <Screen>
      <Problem text={failed} />
      <Card>
        <H2>About you</H2>
        <Field label="Name" value={name ?? user.name} onChangeText={setName} />
        <Field label="Username (for My Circle)" value={username ?? user.username ?? ''} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} />
        <Button label="Save" busy={busy} onPress={() => save({ name: name ?? user.name, username: (username ?? user.username ?? '').trim() || null })} />
        <Row title="Signed in as" detail={user.email ?? user.phone ?? ''} />
        <Row title="Time zone" detail={user.timeZone.replaceAll('_', ' ')} />
        {zone !== user.timeZone && <Button kind="secondary" label={`Change to ${zone.replaceAll('_', ' ')}`} disabled={busy} onPress={() => save({ timeZone: zone })} />}
      </Card>
      <Card>
        <H2>Notifications</H2>
        {!phone.allowed && <><P>Notifications are off for this phone.</P><Button label="Open phone settings" onPress={() => Linking.openSettings()} /></>}
        {!phone.exact && <><P>Your phone may delay reminders by several minutes.</P><Button label="Allow on-time reminders" onPress={() => { askForExactAlarms().catch(() => {}); }} /></>}
        <Toggle label="Phone reminders" value={user.pushEnabled} onChange={(pushEnabled) => save({ pushEnabled })} />
        <Toggle label="Email me the last reminder" value={user.emailEnabled} onChange={(emailEnabled) => save({ emailEnabled })} />
        <Toggle label="Show medicine names in reminders" hint="Others may see them on your locked phone." value={user.showMedicationNames} onChange={(showMedicationNames) => save({ showMedicationNames })} />
      </Card>
      <Card>
        <H2>Privacy</H2>
        <Toggle label="Share my location in an SOS" hint="Used only while an SOS is open." value={user.shareLocationInSos} onChange={(shareLocationInSos) => save({ shareLocationInSos })} />
      </Card>
      <Card>
        <H2>Signed-in devices</H2>
        <P muted>You can use up to 5 at a time.</P>
        {devices?.map((d) => (
          <Card key={d.id}><Row icon={d.platform === 'web' ? 'desktop-outline' : 'phone-portrait-outline'} title={d.current ? `${d.name} (this one)` : d.name} detail={`Last used ${when(d.lastSeenAt)}`} />
            {!d.current && <Button kind="secondary" label={`Sign out ${d.name}`} disabled={busy} onPress={() => run(async () => { await api('DELETE', `/auth/devices/${d.id}`); await reloadDevices(); })} />}</Card>
        ))}
        <Button kind="secondary" label="Sign out" onPress={signOut} />
      </Card>
      <Card>
        <H2>Your data</H2>
        <Button kind="secondary" icon="download-outline" label="Download my data" busy={busy} onPress={exportData} />
        <Field label="To delete your account, type DELETE" value={word} onChangeText={setWord} autoCapitalize="characters" autoCorrect={false} />
        <Button kind="danger" label="Delete my account" disabled={word !== 'DELETE' || busy}
          onPress={() => confirm('Delete your account?', 'All your information, check-ins and contacts are erased. This cannot be undone.', 'Delete', () => run(async () => { await api('DELETE', '/me?confirm=DELETE'); await signOut(); }))} />
      </Card>
    </Screen>
  );
}
