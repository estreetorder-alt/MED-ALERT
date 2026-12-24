import { router, type Href } from 'expo-router';
import { Fragment } from 'react';
import { Card, Divider, Row, Screen, type IconName } from '../../lib/ui';

const ITEMS: [Href, IconName, string, string][] = [
  ['/contacts', 'people', 'Emergency Contacts', 'Who we tell if you need help'],
  ['/watching', 'shield-checkmark', 'People I Look After', 'Get their alerts in your app'],
  ['/medical', 'document-text', 'Medical Profile', 'Allergies, conditions and your doctor'],
  ['/readings', 'pulse', 'Health Readings', 'Blood pressure, glucose and more'],
  ['/devices', 'watch', 'Device Hub', 'Watches, monitors and buttons'],
  ['/circle', 'heart-circle', 'My Circle', 'Connect with people you know'],
  ['/settings', 'settings', 'Settings', 'App lock, reminders, privacy and your account'],
];
export default function More() {
  return <Screen><Card>{ITEMS.map(([href, icon, title, detail], i) => <Fragment key={title}>{i > 0 && <Divider />}<Row icon={icon} title={title} detail={detail} onPress={() => router.push(href)} /></Fragment>)}</Card></Screen>;
}
