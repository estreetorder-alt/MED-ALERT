import { colors as k } from '@medalert/shared';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { navigationReady, setupNotifications } from '../lib/reminders';
import { LockProvider } from '../lib/lock';
import { SosButton } from '../lib/ui';
import { SessionProvider, useSession } from '../lib/session';

export default function Root() {
  return <SessionProvider><StatusBar style="light" /><LockProvider><Navigator /></LockProvider></SessionProvider>;
}

function Navigator() {
  const { status } = useSession();
  useEffect(() => { setupNotifications().catch((e) => console.warn(e)); }, []);
  useEffect(() => { if (status === 'in') navigationReady(); }, [status]);
  if (status === 'loading') return <View style={{ flex: 1, justifyContent: 'center', backgroundColor: k.sky }}><ActivityIndicator size="large" color={k.blue} /></View>;
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: k.blue }, headerTintColor: k.white, headerTitleStyle: { fontSize: 20, fontWeight: '700' }, headerBackTitle: 'Back', headerRight: () => <SosButton />, contentStyle: { backgroundColor: k.sky } }}>
      <Stack.Protected guard={status === 'out'}>
        <Stack.Screen name="sign-in" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={status === 'in'}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="welcome" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="sos" options={{ headerShown: false, presentation: 'fullScreenModal', gestureEnabled: false }} />
        <Stack.Screen name="checkin" options={{ title: 'Check-in' }} />
        <Stack.Screen name="plan" options={{ title: 'How often we ask' }} />
        <Stack.Screen name="watching" options={{ title: 'People I Look After' }} />
        <Stack.Screen name="sharing" options={{ title: 'Share My Location' }} />
        <Stack.Screen name="help" options={{ title: 'Help' }} />
        <Stack.Screen name="medication" options={{ title: 'Medication' }} />
        <Stack.Screen name="contacts" options={{ title: 'Emergency Contacts' }} />
        <Stack.Screen name="contact" options={{ title: 'Contact' }} />
        <Stack.Screen name="circle" options={{ title: 'My Circle' }} />
        <Stack.Screen name="medical" options={{ title: 'Medical Profile' }} />
        <Stack.Screen name="devices" options={{ title: 'Device Hub' }} />
        <Stack.Screen name="device" options={{ title: 'Device' }} />
        <Stack.Screen name="readings" options={{ title: 'Health Readings' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
      </Stack.Protected>
    </Stack>
  );
}
