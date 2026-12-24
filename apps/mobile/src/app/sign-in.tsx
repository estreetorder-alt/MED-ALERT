import { APP_NAME, colors as k, type LoginDevice } from '@medalert/shared';
import * as Device from 'expo-device';
import { getCalendars } from 'expo-localization';
import { useState } from 'react';
import { Image, Platform, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, ApiError, installId, setToken } from '../lib/api';
import { needsHomeScreen } from '../lib/browser';
import { HomeScreenSteps } from '../lib/reminder-card';
import { useSession } from '../lib/session';
import { Button, Card, Field, H1, H2, P, PasswordField, Problem, Row, Screen, Toggle, useAction, when } from '../lib/ui';

export const deviceTimeZone = () => getCalendars()[0]?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
const deviceName = () => (Platform.OS === 'web' ? 'Web browser' : Device.deviceName ?? Device.modelName ?? 'Phone');

type Step = 'in' | 'up' | 'forgot' | 'code' | 'password' | 'devices';
interface Reply { token?: string; devices?: LoginDevice[]; needCode?: boolean; devCode?: string }
type Request = { path: string; body: Record<string, unknown>; then: 'open' | 'password' };

export default function SignIn() {
  const { signIn } = useSession();
  const { busy, error, run, clear } = useAction();
  const [step, setStep] = useState<Step>('in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [code, setCode] = useState('');
  const [codeInfo, setCodeInfo] = useState({ text: '', signingUp: false });
  const [devices, setDevices] = useState<LoginDevice[]>([]);
  const [last, setLast] = useState<Request | null>(null);
  const [token, keepToken] = useState('');
  const go = (s: Step) => { clear(); setStep(s); };

  /** Every way in ends here: open the app, or first ask which old device to sign out. */
  const send = async (r: Request, replaceDeviceId?: string) => {
    const reply = await api<Reply>('POST', r.path, { ...r.body, remember, installId: await installId(), deviceName: deviceName(), platform: Platform.OS, timeZone: deviceTimeZone(), replaceDeviceId });
    if (reply.devices) { setLast(r); setDevices(reply.devices); go('devices'); return; }
    if (reply.needCode) { setCode(''); setCodeInfo({ text: `We sent a 6-digit code to ${email.trim()}.`, signingUp: true }); go('code'); return; }
    if (r.then === 'password') { keepToken(reply.token!); setPassword(''); go('password'); return; }
    await signIn(reply.token!, remember, r.path === '/auth/sign-up');
  };
  const enter = () => run(() => send({ path: '/auth/sign-in', body: { email, password }, then: 'open' }));
  const create = (withCode?: string) => run(() => send({ path: '/auth/sign-up', body: { name, email, password, ...(withCode ? { code: withCode } : {}) }, then: 'open' }));
  const askCode = () => run(async () => {
    let text = `We sent a 6-digit code to ${email.trim()}.`;
    try {
      const r = await api<{ devCode?: string; fixedCode?: boolean }>('POST', '/auth/code', { destination: email });
      if (r.fixedCode) text = 'Enter your administrator code.';
      if (r.devCode) text = `No message was sent. Your code is ${r.devCode}.`;
    } catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'channel_unavailable') throw e;
      text = `${e.message} Ask the person who manages ${APP_NAME} for a reset code, then enter it here.`;
    }
    setCode('');
    setCodeInfo({ text, signingUp: false });
    go('code');
  });
  const isPhone = !email.includes('@');
  const useCode = () => (codeInfo.signingUp ? create(code) : run(() => send({ path: '/auth/verify', body: { destination: email, code }, then: isPhone ? 'open' : 'password' })));
  const savePassword = () => run(async () => { await setToken(token, remember); await api('PUT', '/auth/password', { password }); await signIn(token, remember); });

  const Remember = <Toggle label="Remember me" hint="Keep this on so reminders and alerts work when the app is closed." value={remember} onChange={setRemember} />;
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: k.sky }}>
      <Screen>
        <View style={{ alignItems: 'center', gap: 10, marginVertical: 14 }}>
          <Image source={require('../../assets/icon.png')} style={{ width: 84, height: 84, borderRadius: 20 }} accessibilityIgnoresInvertColors />
          <Text style={{ fontSize: 28, fontWeight: '800', color: k.navy }}>{APP_NAME}</Text>
        </View>
        {(step === 'in' || step === 'up') && needsHomeScreen() && <Card tone="blue"><H2>On an iPhone, start here</H2><HomeScreenSteps /></Card>}
        {step === 'in' && <>
          <H1>Sign in</H1>
          <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} inputMode="email" autoComplete="email" />
          <PasswordField label="Password" value={password} onChangeText={setPassword} autoComplete="current-password" onSubmitEditing={enter} />
          {Remember}
          <Problem text={error} />
          <Button label="Sign in" busy={busy} disabled={!email.trim() || !password} onPress={enter} />
          <Button kind="secondary" label="Create an account" disabled={busy} onPress={() => go('up')} />
          <Button kind="secondary" label="Forgot password" disabled={busy} onPress={() => go('forgot')} />
        </>}
        {step === 'up' && <>
          <H1>Create your account</H1>
          <Field label="Full name" value={name} onChangeText={setName} autoComplete="name" hint="Your emergency contacts will see this name." />
          <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} inputMode="email" autoComplete="email" />
          <PasswordField label="Password" value={password} onChangeText={setPassword} autoComplete="new-password" hint="At least 8 characters. A few words are easier to remember." />
          {Remember}
          <Problem text={error} />
          <Button label="Create account" busy={busy} disabled={!name.trim() || !email.trim() || password.length < 8} onPress={() => create()} />
          <Button kind="secondary" label="I already have an account" disabled={busy} onPress={() => go('in')} />
        </>}
        {step === 'forgot' && <>
          <H1>Forgot your password?</H1>
          <P>Enter your email. You will use a code to choose a new password.</P>
          <Field label="Email or phone number" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} inputMode="email" autoComplete="email" onSubmitEditing={askCode} />
          <Problem text={error} />
          <Button label="Continue" busy={busy} disabled={!email.trim()} onPress={askCode} />
          <Button kind="secondary" label="Back to sign in" disabled={busy} onPress={() => go('in')} />
        </>}
        {step === 'code' && <>
          <H1>Enter your code</H1>
          <P>{codeInfo.text}</P>
          <Field label="Code" value={code} onChangeText={(t) => setCode(t.replace(/\D/g, ''))} inputMode="numeric" maxLength={12} autoComplete="one-time-code" textContentType="oneTimeCode" onSubmitEditing={useCode} />
          <Problem text={error} />
          <Button label="Continue" busy={busy} disabled={code.length < 6} onPress={useCode} />
          <Button kind="secondary" label="Go back" disabled={busy} onPress={() => go(codeInfo.signingUp ? 'up' : 'forgot')} />
        </>}
        {step === 'password' && <>
          <H1>Choose a new password</H1>
          <P>Your other devices will be signed out.</P>
          <PasswordField label="New password" value={password} onChangeText={setPassword} autoComplete="new-password" hint="At least 8 characters. A few words are easier to remember." onSubmitEditing={savePassword} />
          <Problem text={error} />
          <Button label="Save and continue" busy={busy} disabled={password.length < 8} onPress={savePassword} />
        </>}
        {step === 'devices' && <>
          <H1>You are signed in on 5 devices</H1>
          <P>That is the most allowed. Choose one to sign out, and we will add this one.</P>
          <Problem text={error} />
          {devices.map((d) => (
            <Card key={d.id}><Row icon={d.platform === 'web' ? 'desktop-outline' : 'phone-portrait-outline'} title={d.name} detail={`Last used ${when(d.lastSeenAt)}`} />
              <Button kind="secondary" label={`Sign out ${d.name}`} disabled={busy} onPress={() => run(() => send(last!, d.id))} /></Card>
          ))}
        </>}
      </Screen>
    </SafeAreaView>
  );
}
