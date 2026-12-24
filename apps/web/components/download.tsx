import { APP_NAME } from '@medalert/shared';
import QRCode from 'qrcode';
import { ANDROID_URL, APP_URL, SITE_URL } from '../app/config';

export async function Download() {
  const qr = await QRCode.toString(`${SITE_URL}/download/`, { type: 'svg', margin: 1, color: { dark: '#0B3F70', light: '#FFFFFF' } });
  return (
    <section><div className="wrap stack" style={{ gap: 44 }}>
      <div className="note scan"><div className="qr" dangerouslySetInnerHTML={{ __html: qr }} role="img" aria-label="QR code for this page" /><p><strong>On a computer?</strong> Point your phone&apos;s camera at this square to open this page on your phone.</p></div>
      <div className="get">
        <div className="stack" id="android">
          <h2>Android</h2>
          <a className="btn" href={ANDROID_URL}>Download for Android</a>
          <ol>
            <li>Tap the button. If your browser asks, choose to keep or download the file.</li>
            <li>Open the file from your downloads.</li>
            <li>If Android says your browser may not install apps, tap Settings, allow it, then go back.</li>
            <li>Tap Install, open {APP_NAME} and create your account.</li>
          </ol>
          <p className="small">Works on Android 7 and newer. Android shows a warning because the app does not come from the Play Store yet. Reminders ring even without internet. New versions do not install themselves, so come back here to update.</p>
        </div>
        <div className="stack" id="iphone">
          <h2>iPhone and iPad</h2>
          <a className="btn" href={APP_URL}>Open on iPhone</a>
          <ol>
            <li>Open it in Safari.</li>
            <li>Tap the Share button, the square with an arrow pointing up.</li>
            <li>Choose Add to Home Screen, then Add.</li>
            <li>Open {APP_NAME} from your Home Screen, create your account and turn on reminders.</li>
          </ol>
          <p className="small">Needs iOS 16.4 or newer. It opens full screen like any other app. Reminders need an internet connection. An App Store version is planned.</p>
        </div>
      </div>
      <p>You can also <a href={APP_URL}>use {APP_NAME} in a browser</a> on a computer.</p>
    </div></section>
  );
}
