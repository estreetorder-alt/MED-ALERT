/** Days are a bitmask: bit 0 = Sunday ... bit 6 = Saturday. */
export const EVERY_DAY = 0b1111111;
export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export const hasDay = (mask: number, day: number) => (mask & (1 << day)) !== 0;
export const toggleDay = (mask: number, day: number) => mask ^ (1 << day);

export function describeDays(mask: number): string {
  if (mask === EVERY_DAY) return 'Every day';
  if (mask === 0b0111110) return 'Weekdays';
  if (mask === 0b1000001) return 'Weekends';
  return DAY_NAMES.filter((_, i) => hasDay(mask, i)).join(', ');
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function wallClock(ms: number, tz: string) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric',
      day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formatters.set(tz, f);
  }
  const p: Record<string, number> = {};
  for (const part of f.formatToParts(ms)) if (part.type !== 'literal') p[part.type] = Number(part.value);
  return p as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}

/** Minutes the zone is ahead of UTC at an instant. */
function offsetMs(ms: number, tz: string): number {
  const w = wallClock(ms, tz);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - Math.floor(ms / 1000) * 1000;
}

/**
 * Convert a wall-clock time to an instant. A time that occurs twice (clocks go
 * back) resolves to the first one; a time that does not exist (clocks go
 * forward) moves later by the size of the gap, so a reminder is never lost.
 */
export function zonedToUtc(y: number, m: number, d: number, hh: number, mm: number, tz: string): number {
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  const before = offsetMs(wall - 86_400_000, tz);
  const after = offsetMs(wall + 86_400_000, tz);
  const a = wall - before;
  if (offsetMs(a, tz) === before) return a;
  const b = wall - after;
  if (offsetMs(b, tz) === after) return b;
  return a;
}

/** First instant strictly after `after` at which the schedule is due, or null. */
export function nextOccurrence(time: string, daysMask: number, tz: string, after: number): number | null {
  if ((daysMask & EVERY_DAY) === 0) return null;
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const w = wallClock(after, tz);
  for (let i = 0; i <= 8; i++) {
    const date = new Date(Date.UTC(w.year, w.month - 1, w.day + i));
    if (!hasDay(daysMask, date.getUTCDay())) continue;
    const at = zonedToUtc(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), hh, mm, tz);
    if (at > after) return at;
  }
  return null;
}
