import { Platform, Share } from 'react-native';
import { SITE_URL } from './api';

/** Share a short text with the place to get the app. A desktop browser without sharing copies it instead. */
export async function shareText(text: string) {
  const message = `${text}\n${SITE_URL}/download/`;
  if (Platform.OS !== 'web') { await Share.share({ message }); return; }
  if (navigator.share) { await navigator.share({ text: message }).catch(() => {}); return; }
  await navigator.clipboard.writeText(message);
  window.alert('Copied. You can now paste it into a message.');
}
