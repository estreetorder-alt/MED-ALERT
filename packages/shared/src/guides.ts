/** Short how-tos, shown in the app under Help and on the website under Guides. */
export interface Guide { id: string; title: string; intro: string; steps: string[]; note?: string }

export const GUIDES: Guide[] = [
  { id: 'contacts', title: 'Add an emergency contact', intro: 'This is the most important step. Without a contact nobody is told when you need help.', steps: [
    'Open More, then Emergency Contacts, and choose Add a contact.',
    'Type their details, or choose them from your phone.',
    'If they have the app, open their name and choose Get a code. They enter it under More, People I Look After.',
    'Choose Send a test alert and ask them if it arrived.' ], note: 'Tell them first, so a message from us is not a surprise.' },
  { id: 'check-ins', title: 'Set your check-in times', intro: 'We ask if you are okay three times a day until you change it.', steps: [
    'Open Check-ins and choose Change how often or when.',
    'Pick once a day, twice, 3 times, every hour or so, or your own times.',
    'When we ask, tap I\'m okay. You can do it from the notification.' ], note: 'If you do not answer the last reminder, we tell your first contact, then the next one.' },
  { id: 'sos', title: 'Send an SOS', intro: 'An SOS goes to all your SOS contacts at the same time.', steps: [
    'Press the red SOS button. It is on every main screen.',
    'You have three seconds to cancel. Send now skips the wait.',
    'You see who has opened the alert and who is responding. You can add photos for them.',
    'When it is over, choose I\'m safe now.' ], note: 'MED ALERT does not call 911. If you are in danger, use the Call 911 button first.' },
  { id: 'location', title: 'Share your live location', intro: 'Let someone see where you are on a walk, a trip, or all the time. You choose who and for how long.', steps: [
    'Connect their app first. See Add an emergency contact.',
    'Open More, then Share My Location.',
    'Turn on the people who may see you and choose for how long.',
    'Choose Start sharing. Home shows it for as long as it is on, and you can stop at any time.' ], note: 'The Android app keeps sharing with the screen off. In a browser, or on an iPhone from the Home Screen, it shares only while MED ALERT is open.' },
  { id: 'battery', title: 'Share your phone battery', intro: 'If your phone runs out you cannot answer a check-in. People you choose can see your battery and are told when it reaches 15%.', steps: [
    'Open More, then Share My Location.',
    'Under Battery, turn on the people who may see it.' ], note: 'Phones share this through the Android app. An iPhone browser does not let us read the battery.' },
  { id: 'medications', title: 'Add a medication', intro: 'We remind you when each dose is due and keep a record.', steps: [
    'Open Medications and choose Add a medication.',
    'Copy the name and amount from the label, and set the times.',
    'Add a photo of the box or pill, so you can see which one to take.',
    'When we remind you, choose Taken, Remind me later or Skip.' ], note: 'Follow your doctor or pharmacist. MED ALERT only reminds and records.' },
  { id: 'medical', title: 'Fill in your medical profile', intro: 'Helpers can see your allergies and conditions in an emergency, if you allow it.', steps: [
    'Open More, then Medical Profile, and fill in what matters.',
    'Open a contact and turn on Share my medical profile in an SOS.' ], note: 'It is visible only while an SOS is open, and you can see who looked at it.' },
  { id: 'lock', title: 'Lock the app with your face or fingerprint', intro: 'This keeps your health information private if someone else holds your phone.', steps: [
    'Open Settings, then Security.',
    'Turn on Unlock with face or fingerprint.' ], note: 'SOS stays reachable while the app is locked.' },
  { id: 'reminders', title: 'If reminders do not ring', intro: 'Your phone may be holding them back.', steps: [
    'Open Settings in MED ALERT, then Reminders, and follow what it says there.',
    'Check that your phone is not on silent or Do Not Disturb.',
    'On an iPhone, open MED ALERT from the Home Screen, not from Safari.',
    'On some Android phones, open the phone\'s own settings, then Apps, MED ALERT, Battery, and choose Unrestricted.' ] },
];

/** United States. Change together with EMERGENCY_NUMBER. */
export const HELP_NUMBERS: { name: string; number: string; about: string }[] = [
  { name: 'Emergency', number: '911', about: 'Police, fire and ambulance.' },
  { name: 'Suicide and Crisis Lifeline', number: '988', about: 'Call or text, day and night.' },
  { name: 'Poison Control', number: '1-800-222-1222', about: 'For example, after too much medicine. Day and night.' },
  { name: 'Eldercare Locator', number: '1-800-677-1116', about: 'Local services for older adults.' },
  { name: 'Local services', number: '211', about: 'Food, housing, transport and care near you.' },
];
