import { DEFAULT_TIMES, MAX_CHECKINS, timesBetween } from '@medalert/shared';
import { useState } from 'react';
import { Button, Card, Choice, clock, P, TimePicker } from './ui';

export type Mode = 1 | 2 | 3 | 'hours' | 'own';
export interface PlanValue { mode: Mode; times: string[]; every: number; from: string; until: string }
export const NEW_PLAN: PlanValue = { mode: 3, times: DEFAULT_TIMES[3], every: 1, from: '08:00', until: '20:00' };

/** Recognize how the saved times were chosen, so the screen opens the way it was left. */
export function planFrom(times: string[]): PlanValue {
  const base = { ...NEW_PLAN, times };
  if (!times.length) return NEW_PLAN;
  if (times.length <= 3) return { ...base, mode: times.length as 1 | 2 | 3 };
  for (const every of [1, 2, 3, 4]) {
    for (const from of times) {
      const until = times[(times.indexOf(from) + times.length - 1) % times.length]!;
      const same = timesBetween(from, until, every);
      if (same.length === times.length && same.every((t) => times.includes(t))) return { ...base, mode: 'hours', every, from, until };
    }
  }
  return { ...base, mode: 'own' };
}
export const planTimes = (p: PlanValue) => [...new Set(p.mode === 'hours' ? timesBetween(p.from, p.until, p.every) : p.times)].sort();
/** With hourly questions the reminders must finish before the next one starts. */
export const planBody = (p: PlanValue) => ({ times: planTimes(p), ...(p.mode === 'hours' ? { reminderIntervalMin: 10 } : {}) });

export function PlanPicker({ value: p, onChange, short }: { value: PlanValue; onChange: (p: PlanValue) => void; short?: boolean }) {
  const [adding, setAdding] = useState('12:00');
  const times = planTimes(p);
  const choose = (mode: Mode) => onChange({ ...p, mode, times: typeof mode === 'number' ? DEFAULT_TIMES[mode] : p.times });
  const setTime = (i: number, t: string) => onChange({ ...p, times: p.times.map((x, n) => (n === i ? t : x)) });
  return (
    <>
      <Choice<Mode> label="How often" value={p.mode} onChange={choose} options={[
        { value: 1, label: 'Once a day' }, { value: 2, label: 'Twice' }, { value: 3, label: '3 times' }, { value: 'hours', label: 'Every hour or so' }, ...(short ? [] : [{ value: 'own' as const, label: 'My own times' }]),
      ]} />
      {p.mode === 'hours' ? (
        <>
          <Choice label="Ask me every" value={p.every} onChange={(every) => onChange({ ...p, every })} options={[1, 2, 3, 4].map((n) => ({ value: n, label: n === 1 ? 'Hour' : `${n} hours` }))} />
          <TimePicker label="First one" value={p.from} onChange={(from) => onChange({ ...p, from })} />
          <TimePicker label="Last one, no later than" value={p.until} onChange={(until) => onChange({ ...p, until })} />
        </>
      ) : !short && p.times.map((t, i) => (
        <Card key={i}>
          <TimePicker label={p.times.length === 1 ? 'Time' : `Time ${i + 1}`} value={t} onChange={(v) => setTime(i, v)} />
          {p.mode === 'own' && p.times.length > 1 && <Button kind="secondary" label={`Remove ${clock(t)}`} onPress={() => onChange({ ...p, times: p.times.filter((_, n) => n !== i) })} />}
        </Card>
      ))}
      {p.mode === 'own' && !short && p.times.length < MAX_CHECKINS && (
        <Card><TimePicker label="Another time" value={adding} onChange={setAdding} />
          <Button kind="secondary" icon="add" label={`Add ${clock(adding)}`} disabled={p.times.includes(adding)} onPress={() => onChange({ ...p, times: [...p.times, adding].sort() })} /></Card>
      )}
      <P bold>{times.length === 1 ? 'One check-in a day' : `${times.length} check-ins a day`}</P>
      <P muted>{times.map(clock).join(', ')}</P>
    </>
  );
}
