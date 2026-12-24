export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8787';
export const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:8081';
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';
/** Always the newest Android file. Served by worker.js. */
export const ANDROID_URL = '/med-alert.apk';
export const NAV = [
  { href: '/how-it-works/', label: 'How it works' }, { href: '/check-ins/', label: 'Check-ins' }, { href: '/sos/', label: 'SOS' },
  { href: '/medications/', label: 'Medications' }, { href: '/location-sharing/', label: 'Location' }, { href: '/guides/', label: 'Guides' },
];
