import { describe, expect, it } from 'vitest';
import type { ImportCell } from './cell';
import { parseImportDecimal } from './parse-decimal';
import { parseImportBool } from './parse-bool';

const s = (v: string): ImportCell => ({ t: 's', v });
const n = (v: number): ImportCell => ({ t: 'n', v });

describe('parseImportDecimal', () => {
  it.each([
    [s('١٢٠٠'), 3, '1200'],
    [s('1,200.5'), 3, '1200.5'],
    [s('1,200'), 3, '1200'],
    [s('١,٢٠٠'), 3, '1200'],
    [s('-3'), 3, '-3'],
    [s(' 12.50 '), 3, '12.5'],
    [s('007'), 3, '7'],
    [s('0.125'), 3, '0.125'],
    [n(1200.5), 3, '1200.5'],
    [n(0.1 + 0.2), 3, '0.3'], // float noise is rounded to 15 significant digits
    [n(1e-7), 8, '0.0000001'],
  ] as const)('parses %j (dp %d)', (cell, dp, expected) => {
    const r = parseImportDecimal(cell, dp);
    expect(r).toEqual({ ok: true, value: expected });
  });

  it.each([
    [s('1,20')],
    [s('1.200,5')],
    [s('12a')],
    [s('')],
    [s('1,2,3')],
    [s('1e3')],
    [s('+5')],
    [s('0,500')],
    [s('00,500')],
    [s('1,0500')],
    [s('--5')],
    [s('.5')],
    [{ t: 'f' } as ImportCell],
    [{ t: 'd', v: '2026-08-21' } as ImportCell],
    [n(Number.POSITIVE_INFINITY)],
    [null],
  ])('refuses %j', (cell) => {
    expect(parseImportDecimal(cell, 3)).toEqual({ ok: false });
  });

  it('refuses more decimals than dp', () => {
    expect(parseImportDecimal(s('1.2345'), 3)).toEqual({ ok: false });
    expect(parseImportDecimal(s('1.2340'), 3)).toEqual({ ok: true, value: '1.234' });
    expect(parseImportDecimal(n(1.2345), 3)).toEqual({ ok: false });
  });

  it('refuses a fraction when dp is 0', () => {
    expect(parseImportDecimal(n(2.5), 0)).toEqual({ ok: false });
    expect(parseImportDecimal(n(2), 0)).toEqual({ ok: true, value: '2' });
  });

  it('returns results that cannot be mutated by a caller', () => {
    const r = parseImportDecimal(s('x'), 3) as { ok: boolean };
    expect(Object.isFrozen(r)).toBe(true);
  });

  it('writes negative zero as 0', () => {
    expect(parseImportDecimal(s('-0'), 3)).toEqual({ ok: true, value: '0' });
  });
});

describe('parseImportBool', () => {
  it.each([
    ['نعم', true],
    ['No', false],
    ['YES', true],
    ['true', true],
    ['False', false],
    ['1', true],
    ['0', false],
    ['لا', false],
    ['', false],
    ['maybe', null],
    ['١', true],
    ['٠', false],
  ])('reads %j as %s', (text, expected) => {
    expect(parseImportBool({ t: 's', v: text })).toBe(expected);
  });

  it('reads blanks and number cells', () => {
    expect(parseImportBool(null)).toBe(false);
    expect(parseImportBool(n(1))).toBe(true);
    expect(parseImportBool(n(0))).toBe(false);
    expect(parseImportBool(n(2))).toBe(null);
    expect(parseImportBool({ t: 'f' })).toBe(null);
  });
});
