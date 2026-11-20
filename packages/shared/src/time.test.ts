import { describe, expect, it } from 'vitest';
import { addDays, dayInZone, isValidTimeZone, zonedDayBounds } from './time';

describe('time helpers', () => {
  it('zonedDayBounds covers a Nairobi day', () => {
    const { start, end } = zonedDayBounds('2026-11-19', 'Africa/Nairobi');
    expect(start.toISOString()).toBe('2026-11-18T21:00:00.000Z');
    expect(end.toISOString()).toBe('2026-11-19T20:59:59.999Z');
  });
  it('zonedDayBounds handles a DST spring-forward day', () => {
    const { start, end } = zonedDayBounds('2026-03-29', 'Europe/London');
    expect(end.getTime() - start.getTime()).toBe(23 * 3600_000 - 1);
  });
  it('zonedDayBounds handles a DST fall-back day', () => {
    const { start, end } = zonedDayBounds('2026-10-25', 'Europe/London');
    expect(end.getTime() - start.getTime()).toBe(25 * 3600_000 - 1);
  });
  it('zonedDayBounds starts a day whose local midnight is in a DST gap on that day', () => {
    for (const [day, tz] of [
      ['2026-03-29', 'Asia/Beirut'],
      ['2026-03-08', 'America/Havana'],
    ] as const) {
      const { start, end } = zonedDayBounds(day, tz);
      expect(dayInZone(start, tz)).toBe(day);
      expect(dayInZone(new Date(start.getTime() - 1), tz)).toBe(addDays(day, -1));
      expect(dayInZone(end, tz)).toBe(day);
      expect(dayInZone(new Date(end.getTime() + 1), tz)).toBe(addDays(day, 1));
    }
    expect(zonedDayBounds('2026-03-29', 'Asia/Beirut').start.toISOString()).toBe('2026-03-28T22:00:00.000Z');
  });
  it('zonedDayBounds: Kolkata starts 18:30Z the previous day; New York DST days are 23h and 25h', () => {
    expect(zonedDayBounds('2026-11-19', 'Asia/Kolkata').start.toISOString()).toBe('2026-11-18T18:30:00.000Z');
    const len = (day: string) => {
      const { start, end } = zonedDayBounds(day, 'America/New_York');
      return end.getTime() - start.getTime() + 1;
    };
    expect(len('2026-03-08')).toBe(23 * 3600_000);
    expect(len('2026-11-01')).toBe(25 * 3600_000);
  });
  it('parseDay-backed helpers refuse impossible days', () => {
    expect(() => addDays('2026-02-30', 0)).toThrow(RangeError);
    expect(() => addDays('2026-13-01', 0)).toThrow(RangeError);
    expect(() => zonedDayBounds('2026-04-31', 'UTC')).toThrow(RangeError);
    expect(addDays('2028-02-29', 0)).toBe('2028-02-29');
  });
  it('dayInZone uses the zone calendar', () => {
    expect(dayInZone('2026-11-18T22:30:00Z', 'Africa/Nairobi')).toBe('2026-11-19');
    expect(dayInZone('2026-11-18T22:30:00Z', 'UTC')).toBe('2026-11-18');
    expect(dayInZone(new Date('2026-11-18T22:30:00Z'), 'UTC')).toBe('2026-11-18');
  });
  it('addDays is calendar arithmetic', () => {
    expect(addDays('2026-02-27', 2)).toBe('2026-03-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('isValidTimeZone', () => {
    expect(isValidTimeZone('Mars/Base')).toBe(false);
    expect(isValidTimeZone('Africa/Nairobi')).toBe(true);
  });
});
