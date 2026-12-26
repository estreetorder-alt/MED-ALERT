import type { ReactNode } from 'react';
import Link from 'next/link';
import { APP_NAME, EMERGENCY_NUMBER, GUIDES, HELP_NUMBERS } from '@medalert/shared';
import { Body, Phone, Start, Timeline } from '../components/ui';
import { Compatibility } from '../components/compatibility';
import { Download } from '../components/download';
import { SupportForm } from '../components/support-form';

interface PageDef { title: string; lead: string; description: string; body: ReactNode }
const Split = ({ shot, alt, children }: { shot: string; alt: string; children: ReactNode }) => <section><div className="wrap split"><div className="prose">{children}</div><Phone src={shot} alt={alt} /></div></section>;
const Draft = () => <div className="note warn"><strong>Draft.</strong> A lawyer must review this page before {APP_NAME} opens to the public.</div>;

export const PAGES: Record<string, PageDef> = {
  download: {
    title: 'Get the app', lead: 'Free for Android and iPhone.', description: `Install ${APP_NAME} on Android or iPhone.`, body: <Download />,
  },
  about: {
    title: `About ${APP_NAME}`, lead: 'Living alone should not mean that nobody would notice.', description: `Why ${APP_NAME} exists and who it is for.`,
    body: <><Body>
      <p>{APP_NAME} is for older adults, people who live alone, people managing a health condition, and the family and friends who care about them.</p>
      <p>It does a few things and tries to do them clearly: it asks if you are okay, reminds you about medication, and gets a message to the right people when you need help.</p>
      <h2>What we will not do</h2>
      <ul><li>Say you are safe because a watch is connected or sent a heart rate. Only your own answer counts.</li><li>Treat a missed check-in as an emergency. Your contacts are told what we know and what we do not.</li><li>Call an old location a live one. Every location shows its time.</li><li>List a device as supported before it has been tested.</li></ul>
      <h2>Planned for professionals</h2><p>Accounts for doctors, caregivers, nursing agencies and care homes are planned. They are not available yet. <Link href="/support/">Tell us</Link> if you would like to hear when they are.</p></Body><Start /></>,
  },
  'how-it-works': {
    title: 'How it works', lead: 'Three things to set up, then one tap each time we ask.', description: 'Set up contacts and check-in times, then answer with one tap.',
    body: <><Body><h2 style={{ marginTop: 0 }}>1. Add the people you trust</h2><p>Enter a phone number, an email, or both. If they have the app, connect it so your alerts ring there. Tell them you have added them so our message is not a surprise.</p>
      <h2>2. Choose when to check in</h2><p>Three times a day to begin with. Change it to once, twice, every hour or your own times, on the days you want.</p>
      <h2>3. Answer with one tap</h2><p>I&apos;m okay, Snooze, or I need help. You can answer from the notification without opening the app.</p></Body>
      <section className="tint"><div className="wrap stack" style={{ gap: 40 }}><h2>If you do not answer</h2><Timeline /></div></section><Start /></>,
  },
  safety: {
    title: 'Personal safety', lead: 'You decide who is told, what they see, and when.', description: 'Emergency contacts, private medical profile and location sharing you control.',
    body: <><Split shot="home" alt="Home screen with the last check-in, the SOS button and what is coming up">
      <h2 style={{ marginTop: 0 }}>Emergency contacts</h2><p>For each person you choose whether they hear about an SOS, a missed check-in, or both.</p>
      <h2>Alerts in their app</h2><p>If your contact also has the app, give them a one-time code. After they enter it, your alerts ring on their phone too.</p>
      <h2>App lock</h2><p>You can ask for your face, fingerprint or phone PIN before the app opens. SOS stays reachable without it.</p>
      <h2>Location</h2><p>It is shared during an SOS, with contacts you allow, or while you turn on <Link href="/location-sharing/">live sharing</Link>. It always shows the time it was recorded.</p>
      <h2>Medical profile</h2><p>It is encrypted. A contact sees it only if you allow it, and only during an SOS. Every view is listed in your app.</p>
      <h2>My Circle</h2><p>A separate place to stay in touch with people you know. People there are never told about your check-ins or SOS, and being found by people nearby is off unless you turn it on.</p></Split><Start /></>,
  },
  'location-sharing': {
    title: 'Live location and battery', lead: 'Let someone see you home. You choose who, and for how long.', description: 'Share your live location and phone battery with the people you choose.',
    body: <><Split shot="sharing" alt="Share My Location with a person turned on, a choice of time and a Start sharing button">
      <h2 style={{ marginTop: 0 }}>For an hour, a day, or always</h2><p>Pick the people and the time. Your Home screen shows who can see you for as long as it is on, and you can stop at any time.</p>
      <h2>Your battery too</h2><p>A dead phone cannot answer a check-in. If you allow it, your people see how full your phone is and hear from us when it reaches 15%.</p>
      <h2>What we keep</h2><p>Only your newest position, encrypted, and only while you are sharing. There is no history of where you have been.</p>
      <div className="note">The Android app keeps sharing with the screen off. On an iPhone, or in a browser, it shares only while {APP_NAME} is open. iPhones do not let a browser read the battery.</div></Split><Start /></>,
  },
  guides: {
    title: 'Guides', lead: 'Step by step, one thing at a time.', description: `How to use each part of ${APP_NAME}.`,
    body: <><section><div className="wrap">{GUIDES.map((g) => <details key={g.id} id={g.id}><summary>{g.title}</summary><div className="prose guide"><p>{g.intro}</p><ol>{g.steps.map((s) => <li key={s}>{s}</li>)}</ol>{g.note && <p>{g.note}</p>}</div></details>)}</div></section>
      <section className="tint"><div className="wrap"><div className="prose"><h2 style={{ marginTop: 0 }}>Numbers that can help</h2><p>In the United States.</p>
        <ul>{HELP_NUMBERS.map((h) => <li key={h.number}><strong>{h.name}:</strong> <a href={`tel:${h.number.replaceAll('-', '')}`}>{h.number}</a>. {h.about}</li>)}</ul>
        <p>Still stuck? <Link href="/support/">Write to us</Link>.</p></div></div></section></>,
  },
  'check-ins': {
    title: 'Safety check-ins', lead: 'A short question at the time you choose.', description: 'Daily safety check-ins with reminders, snooze and contact alerts you control.',
    body: <><Split shot="checkin" alt="Are you okay? with three large buttons">
      <h2 style={{ marginTop: 0 }}>Your schedule</h2><p>We start with three check-ins a day: 9:00 AM, 2:00 PM and 8:00 PM. Change that to one, two, every hour, or any times you like. Each time can have its own reminders and snooze.</p>
      <h2>If you answer late</h2><p>Tap I&apos;m okay and everyone who was told gets a message saying so.</p>
      <h2>What your contacts are told</h2><p>That you did not answer, and that this does not mean there is an emergency. If we can see a likely cause, such as notifications being off or a phone that has been offline for days, we say that too.</p></Split>
      <section className="tint"><div className="wrap stack" style={{ gap: 40 }}><h2>The standard timing</h2><Timeline /></div></section><Start /></>,
  },
  medications: {
    title: 'Medication reminders', lead: 'Know what to take, and whether you already took it.', description: 'Medication reminders with a clear dose history.',
    body: <><Split shot="meds" alt="A medication due now with buttons Taken, Remind me later and Skip this dose">
      <h2 style={{ marginTop: 0 }}>Clear choices</h2><p>Taken, Remind me later, or Skip. You can turn Skip off for a medication that should never be skipped.</p>
      <h2>A photo of each medicine</h2><p>Take a picture of the box or the pill, and see it when the dose is due.</p>
      <h2>An honest record</h2><p>Swiping a reminder away does not count as taken. If you do not answer, the dose is listed as not confirmed.</p>
      <h2>Private on your lock screen</h2><p>Reminders do not name the medicine unless you ask them to.</p>
      <div className="note">{APP_NAME} reminds and records. It does not give medical advice or change your prescription. Ask your doctor or pharmacist.</div></Split><Start /></>,
  },
  sos: {
    title: 'Emergency SOS', lead: 'One button, on every main screen.', description: 'Send an SOS to all your emergency contacts at once and see who is responding.',
    body: <><Split shot="sos" alt="A screen counting down before contacts are alerted, with Send now, Cancel and Call 911 buttons">
      <h2 style={{ marginTop: 0 }}>What happens</h2><ol><li>You press SOS. You have three seconds to cancel, or you can send it right away.</li><li>All your SOS contacts are messaged at the same time.</li><li>They open a private link, see your location if you allow it, and can say they are responding.</li><li>You see each answer on your screen. If nobody is responding we message them again.</li></ol>
      <h2>Show what is happening</h2><p>Add photos while the SOS is open. Your contacts see them next to your location until you close the SOS.</p>
      <h2>No internet?</h2><p>The app tells you straight away that the SOS was not sent, and gives you buttons to call or text using your phone&apos;s own signal.</p>
      <div className="note warn"><strong>{APP_NAME} does not call {EMERGENCY_NUMBER} for you.</strong> A Call {EMERGENCY_NUMBER} button is always on the SOS screen. If you are in danger, use it first.</div></Split><Start /></>,
  },
  devices: {
    title: 'Connected devices', lead: 'The app works fully without any device. Here is how each kind connects.', description: 'Smartwatches, health monitors, rings, trackers and emergency buttons.',
    body: <><Body><h2 style={{ marginTop: 0 }}>Smartwatches</h2><p>Reminders on your phone can also appear on an Apple Watch or Wear OS watch, with the same buttons. On an Apple Watch you can also add an SOS button with the Shortcuts app. Heart rate and other readings from Fitbit, Pixel Watch, Garmin and Samsung watches can arrive through Health Connect on Android. Automatic fall detection from a watch is not available yet.</p>
      <h2>Blood pressure, glucose, oxygen, temperature and weight</h2><p>Many monitors share readings using a common Bluetooth standard. The Android app, and Chrome or Edge on a computer, can connect to those monitors and show readings as they are taken. Monitors that work only with their maker's own app cannot connect this way, though many share with Health Connect. You can always enter readings by hand.</p>
      <h2>Emergency buttons and home sensors</h2><p>The Android app listens for Bluetooth buttons and door and motion sensors that use the open BTHome format, also while it is closed. A press sends an SOS. The phone must be on, online and nearby. Home hubs can connect with a private link.</p>
      <h2>Rings and pendants</h2><p>Oura and Galaxy Ring readings can arrive through Health Connect. GPS pendants that work with the free Traccar server can send SOS, falls and position. Pendants locked to one monitoring company cannot connect unless that company agrees.</p>
      <h2>Still being tested</h2><p>These connections are built, but we have not yet tried them with real devices. We call them experimental until we have. Do not rely on one as your only way to call for help.</p>
      <h2>A device is never proof that you are safe</h2><p>A connected watch or a normal heart rate does not answer your check-in. Only you can.</p><p><Link href="/compatibility/">See the full compatibility list</Link></p></Body><Start /></>,
  },
  compatibility: {
    title: 'Device compatibility', lead: 'We mark a device as supported only after testing the real thing.', description: `Which devices work with ${APP_NAME} today.`,
    body: <section><div className="wrap stack"><div className="note">Having Bluetooth does not mean a device will work with {APP_NAME}. Please check this list before you buy anything.</div><Compatibility /></div></section>,
  },
  pricing: {
    title: 'Pricing', lead: 'Free during early access.', description: `What ${APP_NAME} costs.`,
    body: <Body><p>There is nothing to pay today, and we do not ask for a card.</p><p>We have not set prices for later. Text messages cost us money to send, so some plans may be paid. We will tell you well before anything changes, and you will be able to download your information and leave.</p><p><Link className="btn" href="/download/">Get the app</Link></p></Body>,
  },
  faq: {
    title: 'Questions', lead: 'Short answers to what people ask first.', description: 'Frequently asked questions.',
    body: <section><div className="wrap">{([
      [`Does ${APP_NAME} call ${EMERGENCY_NUMBER}?`, `No. It messages the people you chose. The SOS screen has a button that lets you call ${EMERGENCY_NUMBER} yourself.`],
      ['Do my contacts need the app?', 'We recommend it, because then your alerts can ring on their phone. We also send a text or an email with a link that opens in any browser, when those services are connected. Use Send a test alert on a contact to see what reaches them.'],
      ['What if my phone has no internet?', 'In the Android app reminders still ring, and your answer is saved and sent later. We cannot receive it until you are back online, so your contacts may be told you missed a check-in. Your SOS screen will offer to call or text using your phone signal.'],
      ['What if my phone battery runs out?', 'You will not be able to answer, so after the last reminder time your contacts are told. If your phone reported a nearly empty battery, we mention it. You can also let people see your battery, and we tell them when it reaches 15%.'],
      ['Can my family track where I am?', 'Only if you turn it on. You can share your live location with people you choose, for an hour, 8 hours or until you stop. Home shows it the whole time. Otherwise location is shared only while an SOS is open, and you can turn that off too.'],
      ['Who can see my medical profile?', 'You, and any contact you allow during an SOS. Our staff tools have no way to open it.'],
      ['Is this a medical device?', 'No. It does not diagnose, treat or interpret readings.'],
      ['How do I sign in?', 'With your email and a password. You can stay signed in, and unlock the app with your face or fingerprint. If you forget your password, choose Forgot password on the sign-in screen.'],
      ['How do I delete my account?', 'Open Settings, then Your data. Deleting erases your information straight away.'],
    ] as [string, string][]).map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div></section>,
  },
  support: {
    title: 'Contact and support', lead: 'Tell us what is wrong or what you need.', description: 'Contact the support team.',
    body: <section><div className="wrap stack"><div className="note warn">This form is not for emergencies. If someone is in danger, call {EMERGENCY_NUMBER}.</div><SupportForm /></div></section>,
  },
  privacy: {
    title: 'Privacy', lead: 'What we keep, why, and how to remove it.', description: 'Privacy policy.',
    body: <Body><Draft />
      <h2>What we keep</h2><ul><li>Your email or phone number, name and time zone. We store your password only in a scrambled form that cannot be read back.</li><li>Your check-in times and answers, SOS events, and which contacts answered.</li><li>Your emergency contacts&apos; names, phone numbers and email addresses.</li><li>Medications, health readings and medical profile, if you enter them. We encrypt your medical profile, medication details and readings before storing them.</li><li>Your location during an SOS, if you allow it. We erase exact SOS locations 30 days after the SOS ends.</li><li>Your live location, only while you share it. We keep the newest position, encrypted, and erase it when sharing ends.</li><li>Your phone&apos;s battery level, so we can explain a missed check-in. Other people see it only if you allow it.</li><li>Photos you add: of yourself, a medicine, or during an SOS. We encrypt them, and erase SOS photos 30 days after the SOS ends.</li><li>If you choose a contact from your phone, only that person&apos;s name, number and email. We never read the rest of your address book.</li><li>If you turn on nearby discovery, a rough area about 11 km (7 miles) wide. We do not store the exact point, and we erase the area when you turn it off.</li></ul>
      <h2>Who we share it with</h2><p>Your emergency contacts, as you set in the app. The companies that run our servers and deliver our messages, only to do that work. We do not sell your information or use it for advertising.</p>
      <h2>Our staff</h2><p>Staff can see account and message status to help you. Staff tools do not show medical information, readings, photos or locations, and staff activity is recorded.</p>
      <h2>Your choices</h2><p>In Settings you can download everything we hold, change what is shared, and delete your account.</p>
      <h2>If you are someone&apos;s emergency contact</h2><p>Someone gave us your details so we can reach you if they need help. We use them only for that. Ask that person to remove you, or <Link href="/support/">contact us</Link>.</p></Body>,
  },
  terms: {
    title: 'Terms', lead: 'What you can expect from us, and what you cannot.', description: 'Terms and conditions.',
    body: <Body><Draft />
      <h2>Not an emergency service</h2><p>{APP_NAME} does not contact police, fire or medical services. In an emergency call {EMERGENCY_NUMBER}.</p>
      <h2>Messages can fail</h2><p>Phones run out of battery, lose signal or silence alerts, and networks go down. We cannot promise that every reminder or alert will arrive. Do not rely on {APP_NAME} as your only way to get help.</p>
      <h2>Not medical advice</h2><p>{APP_NAME} records what you enter. It does not diagnose, treat or recommend. Follow your doctor or pharmacist.</p>
      <h2>Your contacts</h2><p>Add people only if they are willing to be contacted.</p>
      <h2>Your account</h2><p>Keep your password to yourself, and use one you do not use anywhere else. Do not use {APP_NAME} to track or harass anyone. We may suspend accounts that do.</p></Body>,
  },
};
