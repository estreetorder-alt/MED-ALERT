import { colors as k } from '@medalert/shared';
import { Tabs } from 'expo-router/tabs';
import { Icon, SosButton, type IconName } from '../../lib/ui';

const tab = (title: string, icon: IconName) => ({ title, tabBarIcon: ({ focused }: { focused: boolean }) => <Icon name={icon} color={focused ? k.blueDark : k.textMuted} size={28} /> });

export default function TabLayout() {
  return (
    <Tabs screenOptions={{
      headerStyle: { backgroundColor: k.blue }, headerTintColor: k.white, headerTitleAlign: 'left', headerTitleStyle: { fontSize: 22, fontWeight: '700' }, headerRight: () => <SosButton />,
      tabBarActiveTintColor: k.blueDark, tabBarInactiveTintColor: k.textMuted, tabBarLabelStyle: { fontSize: 14, fontWeight: '600' }, tabBarLabelPosition: 'below-icon',
      tabBarStyle: { backgroundColor: k.white, borderTopColor: k.border, minHeight: 68 },
    }}>
      <Tabs.Screen name="index" options={{ ...tab('Home', 'home'), headerTitle: 'MED ALERT' }} />
      <Tabs.Screen name="checkins" options={tab('Check-ins', 'checkmark-circle')} />
      <Tabs.Screen name="medications" options={tab('Medications', 'medkit')} />
      <Tabs.Screen name="more" options={tab('More', 'menu')} />
    </Tabs>
  );
}
