import { describe, expect, it } from 'vitest';
import { formatClock, formatDay, formatInstant, formatRelative } from './relativeTime';

const NOW = Date.UTC(2026, 11, 13, 12, 0, 0);
const MIN = 60_000;
const HOUR = 60 * MIN;

describe('formatRelative', () => {
  it.each([
    [10_000, 'now'],
    [5 * MIN, '5 minutes ago'],
    [2 * HOUR + 59 * MIN, '2 hours ago'],
    [3 * 24 * HOUR, '3 days ago'],
    [-HOUR, 'now'],
  ])('%d ms ago reads %s', (age, text) => {
    expect(formatRelative(NOW - age, NOW, 'en')).toBe(text);
  });

  it('uses Western digits in Arabic', () => {
    const text = formatRelative(NOW - 11 * HOUR, NOW, 'ar');
    expect(text).toContain('11');
    expect(text).not.toMatch(/[٠-٩۰-۹]/);
  });
});

describe('formatDay and formatClock', () => {
  // 22:30 UTC on the 18th is 01:30 on the 19th in Nairobi.
  const late = Date.UTC(2026, 10, 18, 22, 30);
  it('read the instant in the given zone', () => {
    expect(formatDay(late, 'Africa/Nairobi', 'en')).toBe('Nov 19, 2026');
    expect(formatClock(late, 'Africa/Nairobi', 'en')).toBe('1:30 AM');
    expect(formatDay(late, 'UTC', 'en')).toBe('Nov 18, 2026');
  });
  it('use Western digits in Arabic', () => {
    expect(formatDay(late, 'Africa/Nairobi', 'ar')).toMatch(/19/);
    expect(formatClock(late, 'Africa/Nairobi', 'ar')).toMatch(/1:30/);
    expect(formatDay(late, 'Africa/Nairobi', 'ar') + formatClock(late, 'Africa/Nairobi', 'ar')).not.toMatch(/[٠-٩۰-۹]/);
  });
});

describe('formatInstant', () => {
  it('reads the instant in the given zone, with Western digits in Arabic', () => {
    // 22:30 UTC on the 18th is 01:30 on the 19th in Nairobi.
    const late = Date.UTC(2026, 10, 18, 22, 30);
    expect(formatInstant(late, 'Africa/Nairobi', 'en')).toBe('Nov 19, 2026, 1:30 AM');
    expect(formatInstant(late, 'Africa/Nairobi', 'ar')).not.toMatch(/[٠-٩۰-۹]/);
  });
});
