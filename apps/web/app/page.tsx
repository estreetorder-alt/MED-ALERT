import Link from 'next/link';
import { Phone, Start, Timeline } from '../components/ui';

export default function Home() {
  return (
    <>
      <div className="hero"><div className="wrap split">
        <div className="stack">
          <h1>Someone will know if you are not okay.</h1>
          <p className="lead">MED ALERT asks if you are okay, three times a day or as often as you like. One tap says you are fine. If you do not answer, the people you chose are told.</p>
          <div className="row"><Link className="btn" href="/download/">Get the app</Link><Link className="btn alt" href="/how-it-works/">See how it works</Link></div>
          <p style={{ color: 'var(--muted)', fontSize: 16 }}>Free for Android and iPhone.</p>
        </div>
        <Phone src="checkin" alt="The app asking: Are you okay? with buttons I'm okay, Snooze and I need help" />
      </div></div>
      <section><div className="wrap stack" style={{ gap: 40 }}>
        <div className="stack"><h2>What happens if you miss a 9:00 check-in</h2><p className="lead">You choose the time, the number of reminders and who is told first.</p></div>
        <Timeline />
      </div></section>
      <section className="tint"><div className="wrap split">
        <Phone src="contact" alt="The page a contact sees: Rose Miller asked for help, with Call 911, I have seen this, and I am responding buttons" />
        <div className="stack">
          <h2>Press SOS and everyone hears at once</h2>
          <p className="lead">There are no reminders to wait through. Your contacts are alerted in their app, by text or by email, with a private link. They can see where you are, look at photos you add, and tell you they are on the way.</p>
          <p>Send a test alert to each contact first, so you know what reaches them.</p>
          <div><Link href="/sos/">How SOS works</Link></div>
        </div>
      </div></section>
      <section><div className="wrap stack" style={{ gap: 34 }}>
        <h2>Also in the app</h2>
        <div className="links">
          <Link href="/location-sharing/"><h3>Live location and battery</h3><p>Let someone see you home, for an hour or as long as you like.</p></Link>
          <Link href="/medications/"><h3>Medication reminders</h3><p>A photo of each medicine, and a clear record of each dose.</p></Link>
          <Link href="/safety/"><h3>A private medical profile</h3><p>Allergies and conditions, shown only to people you pick, only during an SOS.</p></Link>
          <Link href="/check-ins/"><h3>Check-ins your way</h3><p>Once a day, every hour, or at your own times.</p></Link>
          <Link href="/guides/"><h3>Step-by-step guides</h3><p>How to set up each part, in plain words.</p></Link>
          <Link href="/devices/"><h3>Watches and monitors</h3><p>See what we are testing, what is planned, and what does not work yet.</p></Link>
        </div>
      </div></section>
      <Start />
    </>
  );
}
