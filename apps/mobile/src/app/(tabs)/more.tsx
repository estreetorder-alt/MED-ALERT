import { router, type Href } from 'expo-router';
import { Fragment } from 'react';
import { Card, Divider, H2, Row, Screen, type IconName } from '../../lib/ui';

const GROUPS: [string, [Href, IconName, string, string][]][] = [
  ['Your people', [
    ['/contacts', 'people', 'Emergency Contacts', 'Who we tell if you need help'],
    ['/sharing', 'navigate', 'Share My Location', 'Live location and phone battery'],
    ['/watching', 'shield-checkmark', 'People I Look After', 'Their alerts, location and battery'],
    ['/circle', 'heart-circle', 'My Circle', 'Connect with people you know'],
  ]],
  ['Your health', [
    ['/medical', 'document-text', 'Medical Profile', 'Allergies, conditions and your doctor'],
    ['/readings', 'pulse', 'Health Readings', 'Blood pressure, glucose and more'],
    ['/devices', 'watch', 'Device Hub', 'Watches, monitors and buttons'],
  ]],
  ['The app', [
    ['/settings', 'settings', 'Settings', 'Your photo, reminders, app lock and account'],
    ['/help', 'help-circle', 'Help', 'How to use each part, and how to reach us'],
  ]],
];
export default function More() {
  return (
    <Screen>
      {GROUPS.map(([group, items]) => (
        <Card key={group}>
          <H2>{group}</H2>
          {items.map(([href, icon, title, detail], i) => <Fragment key={title}>{i > 0 && <Divider />}<Row icon={icon} title={title} detail={detail} onPress={() => router.push(href)} /></Fragment>)}
        </Card>
      ))}
    </Screen>
  );
}
