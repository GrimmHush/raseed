/**
 * Company-timezone day helpers. Pure and Intl-only: this package is bundled into the
 * browser, so no date library is allowed here. A "day" is a YYYY-MM-DD string read on
 * the company's wall clock; instants are real points in time.
 */

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDay(day: string): { y: number; m: number; d: number } {
  const match = DAY_RE.exec(day);
  if (!match) throw new RangeError(`Invalid day: ${day}`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  // Strict: 2026-02-30 and 2026-13-01 are not days (Date.UTC would silently roll them over).
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) {
    throw new RangeError(`Invalid day: ${day}`);
  }
  return { y, m, d };
}

/** True when the runtime's Intl database knows the IANA zone name. */
export function isValidTimeZone(tz: string): boolean {
  if (typeof tz !== 'string' || tz.length === 0) return false;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * One formatter per zone: constructing an Intl.DateTimeFormat is the expensive part, and the
 * zonedDayBounds bisection calls `dayInZone` ~27 times per bound. An unknown zone throws at
 * construction, before anything is cached.
 */
const dayFormatters = new Map<string, Intl.DateTimeFormat>();
function dayFormatter(tz: string): Intl.DateTimeFormat {
  let f = dayFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      numberingSystem: 'latn',
      calendar: 'gregory',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dayFormatters.set(tz, f);
  }
  return f;
}

/** `instant` as the time of day in `tz`, HH:mm on the 24-hour clock, always in Western digits. */
export function timeInZone(instant: Date | string, tz: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(instant));
}

/** The local calendar day (YYYY-MM-DD, Western digits) of an instant in a zone. */
export function dayInZone(instant: Date | string, tz: string): string {
  const date = typeof instant === 'string' ? new Date(instant) : instant;
  const parts = dayFormatter(tz).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Calendar arithmetic on a YYYY-MM-DD string; zone-free. */
export function addDays(day: string, n: number): string {
  const { y, m, d } = parseDay(day);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/**
 * The first instant whose local day is `day`. Found by bisection on "local day >= day" rather than by
 * correcting the naive midnight, because local midnight may not exist (a DST gap at 00:00, as in
 * Asia/Beirut and America/Havana: the day then starts at the first existing instant) or may occur twice.
 * Every zone offset lies within -12h..+14h, which brackets the answer.
 */
function startOfDay(day: string, tz: string): number {
  const { y, m, d } = parseDay(day);
  const naive = Date.UTC(y, m - 1, d);
  let before = naive - 15 * 3600_000; // local day is certainly earlier
  let from = naive + 13 * 3600_000; // local day is certainly this day or later
  while (from - before > 1) {
    const mid = before + Math.floor((from - before) / 2);
    if (dayInZone(new Date(mid), tz) >= day) from = mid;
    else before = mid;
  }
  return from;
}

/** First instant and last millisecond of a local day, so DST days have their true length. */
export function zonedDayBounds(day: string, tz: string): { start: Date; end: Date } {
  const start = startOfDay(day, tz);
  const nextStart = startOfDay(addDays(day, 1), tz);
  return { start: new Date(start), end: new Date(nextStart - 1) };
}
