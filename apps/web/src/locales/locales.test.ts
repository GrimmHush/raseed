import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '@raseed/shared';
import enCommon from './en/common.json';
import enAuth from './en/auth.json';
import enErrors from './en/errors.json';
import arCommon from './ar/common.json';
import arAuth from './ar/auth.json';
import arErrors from './ar/errors.json';

function flatten(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? flatten(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

const pairs = [
  ['common', enCommon, arCommon],
  ['auth', enAuth, arAuth],
  ['errors', enErrors, arErrors],
] as const;

describe('locale catalogues', () => {
  it.each(pairs)('%s has identical keys in both languages', (_name, en, ar) => {
    expect(flatten(ar as Record<string, unknown>).sort()).toEqual(flatten(en as Record<string, unknown>).sort());
  });

  it.each(pairs)('%s has no empty Arabic value', (_name, _en, ar) => {
    const empties = Object.entries(ar as Record<string, string>).filter(([, v]) => typeof v === 'string' && v.trim() === '');
    expect(empties).toEqual([]);
  });

  it('translates every API error code', () => {
    // A missing code would surface to the user as a raw SEAT_LIMIT string.
    const missing = Object.values(ERROR_CODES).filter((code) => !(code in enErrors));
    expect(missing).toEqual([]);
  });

  it('has Arabic text for every error code, not an English fallback', () => {
    const latinOnly = Object.entries(arErrors as Record<string, string>)
      .filter(([, v]) => !/[؀-ۿ]/.test(v))
      .map(([k]) => k);
    expect(latinOnly).toEqual([]);
  });
});
