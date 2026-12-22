import { describe, expect, it } from 'vitest';
import { minorAmount } from './money';

describe('minorAmount', () => {
  it.each([
    [0, 'USD', '0.00'],
    [5, 'USD', '0.05'],
    [1990, 'USD', '19.90'],
    [123456789, 'USD', '1,234,567.89'],
    [-705, 'USD', '\u200e-7.05'],
    [1500, 'JPY', '1,500'],
  ])('%i %s', (minor, currency, text) => {
    expect(minorAmount(minor, currency, 'en')).toBe(text);
  });

  it('keeps Western digits in Arabic', () => {
    expect(minorAmount(5226, 'USD', 'ar')).toBe('52.26');
  });
});
