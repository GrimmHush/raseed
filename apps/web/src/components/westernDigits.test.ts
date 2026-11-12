import { describe, expect, it } from 'vitest';
import { westernDigits } from './westernDigits';

describe('westernDigits', () => {
  it('converts every Arabic-Indic digit', () => {
    expect(westernDigits('٠١٢٣٤٥٦٧٨٩')).toBe('0123456789');
  });

  it('converts every Eastern Arabic-Indic digit', () => {
    expect(westernDigits('۰۱۲۳۴۵۶۷۸۹')).toBe('0123456789');
  });

  it('converts the Arabic decimal separator and leaves Western text alone', () => {
    expect(westernDigits('١٢٫٥')).toBe('12.5');
    expect(westernDigits('12.5 abc')).toBe('12.5 abc');
  });

  it('keeps the length, so a caret in the middle of the text does not move', () => {
    const typed = '١٢٫٥۶';
    expect(westernDigits(typed)).toHaveLength(typed.length);
  });

  it('is idempotent', () => {
    expect(westernDigits(westernDigits('٧٢٥٫٥'))).toBe('725.5');
  });
});
