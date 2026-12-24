import '@fontsource-variable/public-sans';
import './globals.css';
import { APP_NAME, EMERGENCY_NUMBER } from '@medalert/shared';
import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import icon from './icon.png';
import { APP_URL, NAV, SITE_URL } from './config';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: `${APP_NAME}: daily safety check-ins, SOS and medication reminders`, template: `%s | ${APP_NAME}` },
  description: 'A simple app that checks you are okay each day, reminds you about medication, and alerts the people you choose when you need help.',
  openGraph: { type: 'website', siteName: APP_NAME, images: ['/icon.png'] },
};
export const viewport: Viewport = { themeColor: '#12325B' };

const FOOTER: [string, [string, string][]][] = [
  ['Product', [['/safety/', 'Personal safety'], ['/check-ins/', 'Safety check-ins'], ['/sos/', 'Emergency SOS'], ['/medications/', 'Medication reminders'], ['/devices/', 'Connected devices'], ['/compatibility/', 'Device compatibility']]],
  ['Company', [['/about/', 'About'], ['/how-it-works/', 'How it works'], ['/pricing/', 'Pricing']]],
  ['Help', [['/faq/', 'Questions'], ['/support/', 'Contact and support'], ['/privacy/', 'Privacy'], ['/terms/', 'Terms']]],
];

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en"><body>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top"><div className="wrap">
        <Link className="brand" href="/"><img src={icon.src} width={36} height={36} alt="" />{APP_NAME}</Link>
        <nav aria-label="Main">{NAV.map((n) => <Link key={n.href} href={n.href}>{n.label}</Link>)}</nav>
        <details className="menu"><summary>Menu</summary><div>{NAV.map((n) => <Link key={n.href} href={n.href}>{n.label}</Link>)}<a href={APP_URL}><strong>Open the app</strong></a></div></details>
        <a className="btn" href={APP_URL}>Open the app</a>
      </div></header>
      <main id="main">{children}</main>
      <footer><div className="wrap"><div className="cols">
        <div><strong>{APP_NAME}</strong><p style={{ marginTop: 10, maxWidth: '34ch' }}>{APP_NAME} does not contact emergency services. In an emergency, call {EMERGENCY_NUMBER}.</p></div>
        {FOOTER.map(([title, links]) => <div key={title}><strong>{title}</strong><ul>{links.map(([href, label]) => <li key={href}><Link href={href}>{label}</Link></li>)}</ul></div>)}
      </div></div></footer>
    </body></html>
  );
}
