import { describe, expect, it } from 'vitest';
import { formatInt, formatMoney, formatQty } from './format';

describe('formatMoney', () => {
  it('uses Western digits and separators in Arabic', () => {
    expect(formatMoney('123000', 'ar')).toBe('123,000.00');
  });
  it('uses Western digits and separators in English', () => {
    expect(formatMoney('123000', 'en')).toBe('123,000.00');
  });
  it('contains no Eastern Arabic digits in Arabic', () => {
    expect(formatMoney('1234.5', 'ar')).not.toMatch(/[\u0660-\u0669\u06F0-\u06F9]/);
  });
  it('rounds to 2 places half-up', () => {
    expect(formatMoney('0.005', 'en')).toBe('0.01');
  });
});

describe('formatQty', () => {
  it('shows up to 3 places and drops trailing zeros', () => {
    expect(formatQty('90', 'en')).toBe('90');
    expect(formatQty('90.5', 'en')).toBe('90.5');
    expect(formatQty('0.125', 'ar')).toBe('0.125');
  });
});

describe('formatInt', () => {
  it('formats a seat counter in Arabic with Western digits', () => {
    expect(formatInt(3, 'ar')).toBe('3');
  });
});
