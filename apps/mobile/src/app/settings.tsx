import type { LoginDevice, User } from '@medalert/shared';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Fragment, useState, type ReactNode } from 'react';
import { Platform, Share, View } from 'react-native';
import { api } from '../lib/api';
import { useLock } from '../lib/lock';
import { Avatar, PhotoButtons, savePhoto } from '../lib/photos';
import { ReminderCard } from '../lib/reminder-card';
import { sendTestNotification } from '../lib/reminders';
import { useLoad, useSession } from '../lib/session';
import { Button, Card, confirm, Divider, Field, H2, Loading, P, PasswordField, Problem, Row, Screen, Toggle, useAction, when, type IconName } from '../lib/ui';
import { deviceTimeZone } from './sign-in';

export default function Settings() {
  const { part } = useLocalSearchParams<{ part?: string }>();
  const { data: user, error, reload } = useLoad<User>('/me');
  const { data: devices, reload: reloadDevices } = useLoad<LoginDevice[]>('/auth/devices');
  const { signOut, changed } = useSession();
  const { busy, error: failed, run } = useAction();
  const [name, setName] = useState<string | null>(null);
  const [username, setUsername] = useState<string | null>(null);
  const lock = useLock();
  const [pass, setPass] = useState({ open: false, current: '', next: '' });
  const [word, setWord] = useState('');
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
  const PARTS: Record<string, [string, IconName, string, ReactNode]> = {
    you: ['About you', 'person', 'Photo, name and time zone', <>
      <Card>
        <H2>Your photo</H2>
        <View style={{ alignItems: 'center' }}><Avatar id={user.photoId} name={user.name} size={140} /></View>
        <P muted>People you are connected to see it, and so do your contacts when you ask for help.</P>
        <PhotoButtons has={!!user.photoId} onPhoto={async (jpeg) => { await savePhoto('profile', jpeg); await reload(); }} onRemove={async () => { await api('DELETE', `/photos/${user.photoId}`); await reload(); }} />
      </Card>
      <Card>
        <Field label="Name" value={name ?? user.name} onChangeText={setName} />
        <Field label="Username (for My Circle)" value={username ?? user.username ?? ''} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} />
        <Button label="Save" busy={busy} onPress={() => save({ name: name ?? user.name, username: (username ?? user.username ?? '').trim() || null })} />
      </Card>
      <Card>
        <Row title="Signed in as" detail={user.email ?? user.phone ?? ''} />
        <Row title="Time zone" detail={user.timeZone.replaceAll('_', ' ')} />
        {zone !== user.timeZone && <Button kind="secondary" label={`Change to ${zone.replaceAll('_', ' ')}`} disabled={busy} onPress={() => save({ timeZone: zone })} />}
      </Card></>],
    reminders: ['Reminders', 'notifications', 'Notifications and email',
      <Card>
        <ReminderCard />
        {Platform.OS !== 'web' && <Button kind="secondary" label="Ring a test reminder" onPress={() => run(sendTestNotification)} />}
        <Toggle label="Phone reminders" value={user.pushEnabled} onChange={(pushEnabled) => save({ pushEnabled })} />
        <Toggle label="Email me the last reminder" value={user.emailEnabled} onChange={(emailEnabled) => save({ emailEnabled })} />
        <Toggle label="Show medicine names in reminders" hint="Others may see them on your locked phone." value={user.showMedicationNames} onChange={(showMedicationNames) => save({ showMedicationNames })} />
      </Card>],
    security: ['Security', 'lock-closed', 'App lock and password',
      <Card>
        {lock.available
          ? <Toggle label="Unlock with face or fingerprint" hint="Asks when you open the app or come back after a minute. SOS always stays reachable." value={lock.on} onChange={(on) => run(() => (on ? lock.turnOn(user.name) : lock.turnOff()))} />
          : <P muted>To lock the app with your face or fingerprint, first set that up in this device's own settings.</P>}
        {pass.open ? <>
          {user.hasPassword && <PasswordField label="Current password" value={pass.current} onChangeText={(current) => setPass({ ...pass, current })} autoComplete="current-password" />}
          <PasswordField label="New password" value={pass.next} onChangeText={(next) => setPass({ ...pass, next })} autoComplete="new-password" hint="At least 8 characters. Your other devices will be signed out." />
          <Button label="Save password" busy={busy} disabled={pass.next.length < 8} onPress={() => run(async () => { await api('PUT', '/auth/password', { password: pass.next, current: pass.current }); setPass({ open: false, current: '', next: '' }); await Promise.all([reload(), reloadDevices()]); })} />
        </> : <Button kind="secondary" label={user.hasPassword ? 'Change password' : 'Set a password'} onPress={() => setPass({ ...pass, open: true })} />}
      </Card>],
    privacy: ['Privacy', 'eye-off', 'What others can see',
      <Card>
        <Toggle label="Share my location in an SOS" hint="Used only while an SOS is open." value={user.shareLocationInSos} onChange={(shareLocationInSos) => save({ shareLocationInSos })} />
        <Divider />
        <Row icon="navigate" title="Live location and battery" detail="Choose who can see them" onPress={() => router.push('/sharing')} />
        <Divider />
        <Row icon="document-text" title="Medical profile views" detail="See who has opened it" onPress={() => router.push('/medical')} />
      </Card>],
    devices: ['Signed-in devices', 'phone-portrait', 'Phones and browsers you use',
      <Card>
        <P muted>You can use up to 5 at a time.</P>
        {devices?.map((d) => (
          <Card key={d.id}><Row icon={d.platform === 'web' ? 'desktop-outline' : 'phone-portrait-outline'} title={d.current ? `${d.name} (this one)` : d.name} detail={`Last used ${when(d.lastSeenAt)}`} />
            {!d.current && <Button kind="secondary" label={`Sign out ${d.name}`} disabled={busy} onPress={() => run(async () => { await api('DELETE', `/auth/devices/${d.id}`); await reloadDevices(); })} />}</Card>
        ))}
      </Card>],
    data: ['Your data', 'download', 'Download or delete everything',
      <Card>
        <Button kind="secondary" icon="download-outline" label="Download my data" busy={busy} onPress={exportData} />
        <Field label="To delete your account, type DELETE" value={word} onChangeText={setWord} autoCapitalize="characters" autoCorrect={false} />
        <Button kind="danger" label="Delete my account" disabled={word !== 'DELETE' || busy}
          onPress={() => confirm('Delete your account?', 'All your information, check-ins and contacts are erased. This cannot be undone.', 'Delete', () => run(async () => { await api('DELETE', '/me?confirm=DELETE'); await signOut(); }))} />
      </Card>],
  };
  const shown = part ? PARTS[part] : undefined;
  if (shown) return <Screen><Stack.Screen options={{ title: shown[0] }} /><Problem text={failed} />{shown[3]}</Screen>;
  return (
    <Screen>
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}><Avatar id={user.photoId} name={user.name} size={72} /><View style={{ flex: 1 }}><H2>{user.name}</H2><P muted>{user.email ?? user.phone}</P></View></View>
      </Card>
      <Card>
        {Object.entries(PARTS).map(([key, [title, icon, detail]], i) => (
          <Fragment key={key}>{i > 0 && <Divider />}<Row icon={icon} title={title} detail={detail} onPress={() => router.push({ pathname: '/settings', params: { part: key } })} /></Fragment>
        ))}
      </Card>
      <Button kind="secondary" icon="log-out-outline" label="Sign out" onPress={signOut} />
    </Screen>
  );
}
