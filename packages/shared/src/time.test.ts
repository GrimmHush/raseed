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
