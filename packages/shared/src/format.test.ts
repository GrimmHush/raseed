import { describe, expect, it } from 'vitest';
import { formatInt, formatMoney, formatPercent, formatQty, formatQtyUnit } from './format';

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

describe('formatQtyUnit', () => {
  // U+202F narrow no-break space between the figure and the unit; the unit is isolated in FSI (U+2068) ... PDI (U+2069).
  it('joins the formatted quantity and the isolated unit in English', () => {
    expect(formatQtyUnit('1234.5', 'bags', 'en')).toBe('1,234.5\u202F\u2068bags\u2069');
  });
  it('keeps Western digits and isolates an Arabic unit in Arabic', () => {
    expect(formatQtyUnit('1234.5', '\u0643\u064A\u0633', 'ar')).toBe('1,234.5\u202F\u2068\u0643\u064A\u0633\u2069');
    expect(formatQtyUnit('1234.5', '\u0643\u064A\u0633', 'ar')).not.toMatch(/[\u0660-\u0669\u06F0-\u06F9]/);
  });
  it('isolates a Latin unit inside an Arabic sentence', () => {
    expect(formatQtyUnit('0.125', 'm3', 'ar')).toBe('0.125\u202F\u2068m3\u2069');
  });
  it('rounds like formatQty and defaults to English', () => {
    expect(formatQtyUnit('2.0005', 'kg')).toBe('2.001\u202F\u2068kg\u2069');
  });
});

describe('formatPercent', () => {
  it('uses the Latin percent sign in English and the Arabic one in Arabic, with Western digits', () => {
    expect(formatPercent('12.5', 'en')).toBe('12.5%');
    expect(formatPercent('1250', 'ar')).toBe('1,250\u066A');
  });
});
