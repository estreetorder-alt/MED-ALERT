import { open } from './crypto';
import { all, fail, isDev, type Env } from './env';
import { checkGmail, SmtpError } from './smtp';

/**
 * Email and text services an administrator connects in the staff dashboard.
 * Each one checks the key with the service, lists the numbers or addresses on
 * that account, and says which settings the rest of the server should use.
 */
export interface Sender { value: string; label: string; usable: boolean; note: string }
export interface Checked { senders: Sender[]; note: string }
type Fields = Record<string, string>;
interface Provider {
  name: string; channel: 'sms' | 'email'; help: string;
  fields: { key: string; label: string; secret: boolean; pattern: RegExp }[];
  check(f: Fields): Promise<Checked>;
  settings(f: Fields, sender: string): Partial<Env>;
}

async function ask(url: string, authorization: string): Promise<any> {
  const r = await fetch(url, { headers: { authorization }, signal: AbortSignal.timeout(10_000) })
    .catch(() => fail(400, 'provider_down', 'The service did not answer. Please try again.'));
  if (r.status === 401 || r.status === 403) fail(400, 'bad_key', 'The service did not accept this key. Check that you copied all of it.');
  if (!r.ok) fail(400, 'provider_error', `The service answered with an error (${r.status}). Please try again.`);
  return r.json();
}
export const basic = (user: string, password: string) => `Basic ${btoa(`${user}:${password}`)}`;

export const PROVIDERS: Record<string, Provider> = {
  twilio: {
    name: 'Twilio', channel: 'sms', help: 'In the Twilio Console, copy the Account SID and Auth Token from the home page.',
    fields: [
      { key: 'accountSid', label: 'Account SID', secret: false, pattern: /^AC[0-9a-f]{32}$/i },
      { key: 'authToken', label: 'Auth Token', secret: true, pattern: /^[0-9a-f]{32}$/i },
    ],
    async check(f) {
      const url = `https://api.twilio.com/2010-04-01/Accounts/${f.accountSid}`;
      const [account, numbers] = await Promise.all([ask(`${url}.json`, basic(f.accountSid!, f.authToken!)), ask(`${url}/IncomingPhoneNumbers.json?PageSize=200`, basic(f.accountSid!, f.authToken!))]);
      return {
        note: account.type === 'Trial' ? 'This is a trial account. Twilio only sends to phone numbers you have verified with them.' : '',
        senders: numbers.incoming_phone_numbers.map((n: any) => ({
          value: n.phone_number, label: n.friendly_name && n.friendly_name !== n.phone_number ? `${n.phone_number} (${n.friendly_name})` : n.phone_number,
          usable: !!n.capabilities?.sms, note: n.capabilities?.sms ? '' : 'Cannot send texts',
        })),
      };
    },
    settings: (f, sender) => ({ TWILIO_ACCOUNT_SID: f.accountSid, TWILIO_AUTH_TOKEN: f.authToken, TWILIO_FROM: sender }),
  },
  telnyx: {
    name: 'Telnyx', channel: 'sms', help: 'In the Telnyx portal, open API Keys and create a V2 key.',
    fields: [{ key: 'apiKey', label: 'API key', secret: true, pattern: /^KEY[\w-]{20,200}$/ }],
    async check(f) {
      const { data } = await ask('https://api.telnyx.com/v2/phone_numbers?page[size]=200', `Bearer ${f.apiKey}`);
      return { note: '', senders: data.map((n: any) => ({
        value: n.phone_number, label: n.phone_number, usable: n.status === 'active' && !!n.messaging_profile_id,
        note: n.status !== 'active' ? 'Not active' : n.messaging_profile_id ? '' : 'Add it to a messaging profile in Telnyx first',
      })) };
    },
    settings: (f, sender) => ({ TELNYX_API_KEY: f.apiKey, TELNYX_FROM: sender }),
  },
  gmail: {
    name: 'Gmail', channel: 'email', help: 'Turn on 2-Step Verification for the Google account, then create an app password at myaccount.google.com/apppasswords. Sends about 500 emails a day.',
    fields: [
      { key: 'address', label: 'Gmail address', secret: false, pattern: /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/ },
      { key: 'appPassword', label: 'App password (16 letters)', secret: true, pattern: /^[a-z]{4} ?[a-z]{4} ?[a-z]{4} ?[a-z]{4}$/i },
    ],
    async check(f) {
      await checkGmail({ user: f.address!, password: f.appPassword!.replace(/\s/g, '') }).catch((e) =>
        fail(400, 'bad_key', e instanceof SmtpError && e.code === 535 ? 'Google did not accept this app password. Create a new one and try again.' : 'Google did not answer. Please try again.'));
      return { note: '', senders: [{ value: f.address!, label: f.address!, usable: true, note: '' }] };
    },
    settings: (f) => ({ GMAIL_ADDRESS: f.address, GMAIL_APP_PASSWORD: f.appPassword }),
  },
  resend: {
    name: 'Resend', channel: 'email', help: 'Verify your domain in Resend, then create an API key with full access.',
    fields: [{ key: 'apiKey', label: 'API key', secret: true, pattern: /^re_\w{10,100}$/ }],
    async check(f) {
      const { data } = await ask('https://api.resend.com/domains', `Bearer ${f.apiKey}`);
      return { note: data.length ? '' : 'Add and verify a domain in Resend before you can choose an address.', senders: data.map((d: any) => ({
        value: `MED ALERT <alerts@${d.name}>`, label: `alerts@${d.name}`, usable: d.status === 'verified', note: d.status === 'verified' ? '' : 'Domain not verified yet',
      })) };
    },
    settings: (f, sender) => ({ RESEND_API_KEY: f.apiKey, EMAIL_FROM: sender }),
  },
};
/** Clears a channel, so keys from two providers are never mixed. */
export const NONE = {
  sms: { TWILIO_ACCOUNT_SID: undefined, TWILIO_AUTH_TOKEN: undefined, TWILIO_FROM: undefined, TELNYX_API_KEY: undefined, TELNYX_FROM: undefined },
  email: { RESEND_API_KEY: undefined, EMAIL_FROM: undefined, GMAIL_ADDRESS: undefined, GMAIL_APP_PASSWORD: undefined },
};

export const readKeys = (env: Env, row: { data_enc: string }) => open<Fields>(env, 'providers', row.data_enc);

let cached: { at: number; settings: Partial<Env> } | undefined;
export const forgetProviders = () => { cached = undefined; };

/** The server settings with the providers from the dashboard on top. Read again every 30 seconds. */
export async function withProviders(env: Env): Promise<Env> {
  const now = Date.now();
  if (!cached || now - cached.at > 30_000 || isDev(env)) {
    const settings: Partial<Env> = {};
    try {
      for (const row of await all(env, 'SELECT * FROM providers WHERE active = 1')) {
        const p = PROVIDERS[row.kind];
        if (p) Object.assign(settings, NONE[p.channel], p.settings(await readKeys(env, row), row.sender));
      }
      cached = { at: now, settings };
    } catch (e) {
      // Alerts matter more than a fresh copy, so the last good one stays in use.
      console.error('providers', e);
    }
  }
  return { ...env, ...cached?.settings };
}
