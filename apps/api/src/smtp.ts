import { connect } from 'cloudflare:sockets';
import { b64 } from './crypto';

/** Sends email through a Gmail account, which works without owning a domain. */
export interface Mail { id: string; from: string; to: string; subject: string; text: string }
export interface Login { user: string; password: string }
interface Pipe { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> }

export class SmtpError extends Error {
  constructor(public code: number, message: string) { super(`SMTP ${code}: ${message}`); }
  /** 4xx answers are temporary. */
  get retry() { return this.code < 500; }
}

const enc = new TextEncoder();
const base64 = (text: string) => b64(enc.encode(text));

/** Header words may hold 75 characters, so long text is split between characters, never inside one. */
function headerText(text: string): string {
  const words: string[] = [];
  let part = '';
  for (const ch of text) {
    if (enc.encode(part + ch).length > 42) { words.push(part); part = ''; }
    part += ch;
  }
  return [...words, part].map((w) => `=?UTF-8?B?${base64(w)}?=`).join('\r\n ');
}

export function message(m: Mail, now: Date): string {
  return [
    `From: ${headerText('MED ALERT')} <${m.from}>`, `To: <${m.to}>`, `Subject: ${headerText(m.subject)}`,
    `Date: ${now.toUTCString().replace('GMT', '+0000')}`, `Message-ID: <${m.id}@medalert>`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '',
    base64(m.text).replace(/.{76}/g, '$&\r\n'),
  ].join('\r\n');
}

/** Sign in, and send the message when there is one. */
export async function converse(pipe: Pipe, login: Login, m: Mail | null, now = new Date()) {
  const reader = pipe.readable.getReader();
  const writer = pipe.writable.getWriter();
  const dec = new TextDecoder();
  let buffer = '';
  const expect = async (...codes: number[]) => {
    for (;;) {
      // The last line of an answer has a space after the code; earlier ones have a dash.
      const end = /^(\d{3})(?: .*)?\r\n/m.exec(buffer);
      if (end) {
        const code = Number(end[1]);
        const text = end[0].slice(4).trim();
        buffer = buffer.slice(end.index + end[0].length);
        if (!codes.includes(code)) throw new SmtpError(code, text.slice(0, 150));
        return;
      }
      const { value, done } = await reader.read();
      if (done) throw new SmtpError(421, 'The mail server closed the connection');
      buffer += dec.decode(value, { stream: true });
    }
  };
  const say = (line: string) => writer.write(enc.encode(`${line}\r\n`));
  await expect(220);
  await say('EHLO medalert'); await expect(250);
  await say(`AUTH PLAIN ${base64(`\0${login.user}\0${login.password}`)}`); await expect(235);
  if (!m) { await say('QUIT').catch(() => {}); return; }
  await say(`MAIL FROM:<${m.from}>`); await expect(250);
  await say(`RCPT TO:<${m.to}>`); await expect(250, 251);
  await say('DATA'); await expect(354);
  await say(`${message(m, now)}\r\n.`); await expect(250);
  // Accepted. A failure while saying goodbye must not cause a second copy.
  await say('QUIT').catch(() => {});
}

async function withGmail(login: Login, m: Omit<Mail, 'from'> | null) {
  const socket = connect({ hostname: 'smtp.gmail.com', port: 465 }, { secureTransport: 'on', allowHalfOpen: false });
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new SmtpError(421, 'The mail server did not answer in time')), 15_000); });
  try {
    await Promise.race([converse(socket, login, m && { ...m, from: login.user }), timeout]);
  } finally {
    clearTimeout(timer!);
    socket.close().catch(() => {});
  }
}
export const sendGmail = (login: Login, m: Omit<Mail, 'from'>) => withGmail(login, m);
export const checkGmail = (login: Login) => withGmail(login, null);
