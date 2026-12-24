import * as Contacts from 'expo-contacts/legacy';
import { Platform } from 'react-native';

export interface Picked { name: string; phone: string; email: string }
interface BrowserContacts { select(fields: string[]): Promise<{ name?: string[]; tel?: string[]; email?: string[] }[]> }
const browser = () => (navigator as { contacts?: BrowserContacts }).contacts;

/** Chrome on Android can open the address book. iPhone and desktop browsers cannot. */
export const canPickContact = Platform.OS !== 'web' || (typeof navigator !== 'undefined' && !!browser()?.select);

/** One person from the phone's address book. Nobody else in it is read or sent. */
export async function pickContact(): Promise<Picked | null> {
  if (Platform.OS === 'web') {
    const [c] = await browser()!.select(['name', 'tel', 'email']);
    return c ? { name: c.name?.[0] ?? '', phone: c.tel?.[0] ?? '', email: c.email?.[0] ?? '' } : null;
  }
  if (Platform.OS === 'android' && !(await Contacts.requestPermissionsAsync()).granted) {
    throw new Error('Allow contacts for MED ALERT in your phone settings, or type the details here.');
  }
  const c = await Contacts.presentContactPickerAsync();
  if (!c) return null;
  const phones = c.phoneNumbers ?? [];
  const phone = phones.find((p) => /mobile|cell/i.test(p.label ?? '')) ?? phones[0];
  return { name: c.name ?? '', phone: phone?.number ?? '', email: c.emails?.[0]?.email ?? '' };
}
