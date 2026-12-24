import type { ReactNode } from 'react';
import { APP_URL } from '../app/config';

export const Head = ({ title, lead }: { title: string; lead: string }) => <div className="page"><div className="wrap"><h1>{title}</h1><p className="lead">{lead}</p></div></div>;
export const Phone = ({ src, alt }: { src: string; alt: string }) => <div className="phone"><img src={`/shots/${src}.jpg`} alt={alt} width={824} height={1784} /></div>;
export const Start = ({ title = 'Set it up in a few minutes', text = 'Add your name, one person to contact and a time to check in. You can change everything later.' }: { title?: string; text?: string }) => (
  <section className="deep"><div className="wrap stack"><h2>{title}</h2><p className="lead">{text}</p><div className="row"><a className="btn alt" href={APP_URL}>Open the app</a></div></div></section>
);
export const Body = ({ children }: { children: ReactNode }) => <section><div className="wrap prose">{children}</div></section>;
/** Real default timing: three reminders, 15 minutes apart, then the first contact. */
export const Timeline = () => (
  <ol className="line">
    <li><time>9:00</time><h3>First reminder</h3><p>Your phone rings and asks if you are okay.</p></li>
    <li><time>9:15</time><h3>Second reminder</h3><p>Only if you have not answered.</p></li>
    <li><time>9:30</time><h3>Last reminder</h3><p>We say clearly that your contacts are next.</p></li>
    <li><time>9:45</time><h3>Your first contact is told</h3><p>If they do not answer, we go to the next person 10 minutes later.</p></li>
  </ol>
);
