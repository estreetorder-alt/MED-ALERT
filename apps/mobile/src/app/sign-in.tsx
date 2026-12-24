import { APP_NAME, colors as k, type LoginDevice } from '@medalert/shared';
import * as Device from 'expo-device';
import { getCalendars } from 'expo-localization';
import { useState } from 'react';
import { Image, Platform, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, installId } from '../lib/api';
import { useSession } from '../lib/session';
import { Button, Card, Field, H1, P, Problem, Row, Screen, useAction, when } from '../lib/ui';

export const deviceTimeZone = () => getCalendars()[0]?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
const deviceName = () => (Platform.OS === 'web' ? 'Web browser' : Device.deviceName ?? Device.modelName ?? 'Phone');

export default function SignIn() {
  const { signIn } = useSession();
  const { busy, error, run } = useAction();
  const [destination, setDestination] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'who' | 'code' | 'devices'>('who');
  const [devices, setDevices] = useState<LoginDevice[]>([]);
  const [testCode, setTestCode] = useState<string | null>(null);
  const [invited, setInvited] = useState(false);

  const ask = () => run(async () => {
    const r = await api<{ devCode?: string; useTestCode?: boolean }>('POST', '/auth/code', { destination });
    setTestCode(r.devCode ?? null);
    setInvited(!!r.useTestCode);
    setCode('');
    setStep('code');
  });
  const verify = (replaceDeviceId?: string) => run(async () => {
    const r = await api<{ token?: string; devices?: LoginDevice[] }>('POST', '/auth/verify', {
      destination, code, installId: await installId(), deviceName: deviceName(), platform: Platform.OS, timeZone: deviceTimeZone(), replaceDeviceId,
    });
    if (r.token) await signIn(r.token);
    else { setDevices(r.devices ?? []); setStep('devices'); }
  });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: k.sky }}>
      <Screen>
        <View style={{ alignItems: 'center', gap: 10, marginVertical: 18 }}>
          <Image source={require('../../assets/icon.png')} style={{ width: 88, height: 88, borderRadius: 20 }} accessibilityIgnoresInvertColors />
          <Text style={{ fontSize: 28, fontWeight: '800', color: k.navy }}>{APP_NAME}</Text>
        </View>
        {step === 'who' && <>
          <H1>Sign in or create an account</H1>
          <P>We will send you a code. There is no password to remember.</P>
          <Field label="Email or phone number" value={destination} onChangeText={setDestination} autoCapitalize="none" autoCorrect={false} inputMode="email" autoComplete="email" onSubmitEditing={ask} />
          <Problem text={error} />
          <Button label="Continue" busy={busy} disabled={!destination.trim()} onPress={ask} />
        </>}
        {step === 'code' && <>
          <H1>Enter your code</H1>
          <P>{invited ? 'This is a test version, so no message was sent. Enter the test code you were given.' : `We sent a code to ${destination}.`}</P>
          {testCode && <Card tone="amber"><P bold>Test mode</P><P>No message was sent. Your code is {testCode}.</P></Card>}
          <Field label={invited ? 'Test code' : '6-digit code'} value={code} onChangeText={(t) => setCode(t.replace(/\D/g, ''))} inputMode="numeric" maxLength={invited ? 12 : 6} autoComplete="one-time-code" textContentType="oneTimeCode" onSubmitEditing={() => verify()} />
          <Problem text={error} />
          <Button label="Continue" busy={busy} disabled={invited ? code.length < 8 : code.length !== 6} onPress={() => verify()} />
          {!invited && <Button kind="secondary" label="Send a new code" disabled={busy} onPress={ask} />}
          <Button kind="secondary" label="Use a different email or phone" disabled={busy} onPress={() => setStep('who')} />
        </>}
        {step === 'devices' && <>
          <H1>You are signed in on 5 devices</H1>
          <P>That is the most allowed. Choose one to sign out, and we will add this one.</P>
          <Problem text={error} />
          {devices.map((d) => (
            <Card key={d.id}><Row icon={d.platform === 'web' ? 'desktop-outline' : 'phone-portrait-outline'} title={d.name} detail={`Last used ${when(d.lastSeenAt)}`} />
              <Button kind="secondary" label={`Sign out ${d.name}`} disabled={busy} onPress={() => verify(d.id)} /></Card>
          ))}
        </>}
      </Screen>
    </SafeAreaView>
  );
}
