/** How often someone is asked if they are okay. Three times a day unless they change it. */
export const DEFAULT_TIMES: Record<1 | 2 | 3, string[]> = { 1: ['09:00'], 2: ['09:00', '20:00'], 3: ['09:00', '14:00', '20:00'] };
export const MAX_CHECKINS = 24;

const toMinutes = (time: string) => { const [h, m] = time.split(':').map(Number) as [number, number]; return h * 60 + m; };
const toTime = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

/** Every `hours` hours from the first time up to and including the last. The last may be after midnight. */
export function timesBetween(first: string, last: string, hours: number): string[] {
  const start = toMinutes(first);
  const length = (toMinutes(last) - start + 1440) % 1440;
  const out: string[] = [];
  for (let n = 0; n <= length; n += hours * 60) out.push(toTime((start + n) % 1440));
  return out;
}

export function partOfDay(time: string): string {
  const h = Number(time.slice(0, 2));
  return h >= 5 && h < 12 ? 'Morning' : h >= 12 && h < 17 ? 'Afternoon' : h >= 17 && h < 21 ? 'Evening' : 'Night';
}
