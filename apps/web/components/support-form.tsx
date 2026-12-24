'use client';
import { useState, type FormEvent } from 'react';
import { API_URL } from '../app/config';

export function SupportForm() {
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState('');
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setState('busy'); setError('');
    try {
      const r = await fetch(`${API_URL}/v1/support`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(e.currentTarget))) });
      if (!r.ok) throw new Error((await r.json()).error.message);
      setState('done');
    } catch (x) {
      setError(x instanceof TypeError ? 'We could not send your message. Check your connection and try again.' : (x as Error).message);
      setState('idle');
    }
  };
  if (state === 'done') return <p role="status" className="note"><strong>Thank you.</strong> We have your message and will reply by email.</p>;
  return (
    <form onSubmit={send}>
      <label>Your name<input name="name" required maxLength={80} autoComplete="name" /></label>
      <label>Your email<input name="email" type="email" required autoComplete="email" /></label>
      <label>How can we help?<textarea name="message" required rows={6} maxLength={4000} /></label>
      {error && <p role="alert" className="note warn">{error}</p>}
      <div><button className="btn" disabled={state === 'busy'}>{state === 'busy' ? 'Sending' : 'Send message'}</button></div>
    </form>
  );
}
