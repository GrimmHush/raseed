import type { LocaleValue } from '@raseed/shared';

// HANDOVER section 12: Western digits in both languages, chosen at the source (as packages/shared format.ts).
const INTL_LOCALE: Record<LocaleValue, string> = { en: 'en-u-nu-latn', ar: 'ar-u-nu-latn' };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * How long ago `then` was, as "2 hours ago" / «قبل ساعتين», through Intl.RelativeTimeFormat with Western
 * digits. Both instants are on the same clock (the device's). Under a minute, or a clock that went
 * backwards, reads as "now".
 */
export function formatRelative(then: number, now: number, locale: LocaleValue): string {
  // ECMA-402 takes numberingSystem here too; TypeScript's ES2023 lib does not list it yet. The locale tag says the same.
  const options: Intl.RelativeTimeFormatOptions & { numberingSystem: string } = { numeric: 'auto', numberingSystem: 'latn' };
  const format = new Intl.RelativeTimeFormat(INTL_LOCALE[locale], options);
  const age = Math.max(now - then, 0);
  if (age < MINUTE) return format.format(0, 'second');
  if (age < HOUR) return format.format(-Math.floor(age / MINUTE), 'minute');
  if (age < DAY) return format.format(-Math.floor(age / HOUR), 'hour');
  return format.format(-Math.floor(age / DAY), 'day');
}

/** An instant's day, or its clock time, in `timeZone` (the maintenance notice names a day and two times). */
export function formatDay(ms: number, timeZone: string, locale: LocaleValue): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: 'medium', timeZone, numberingSystem: 'latn' }).format(ms);
}
/** A calendar day with its month in words, in Arabic too, where the medium form is all digits (D-217: a swapped day and month must show). */
export function formatDayInWords(day: string, locale: LocaleValue): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: 'long', timeZone: 'UTC', numberingSystem: 'latn' }).format(Date.parse(day));
}
export function formatClock(ms: number, timeZone: string, locale: LocaleValue): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { timeStyle: 'short', timeZone, numberingSystem: 'latn' }).format(ms);
}

/** An instant as a date and time in `timeZone` (D-024: the company's zone, never the device's). */
export function formatInstant(ms: number, timeZone: string, locale: LocaleValue): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { dateStyle: 'medium', timeStyle: 'short', timeZone, numberingSystem: 'latn' }).format(ms);
}
