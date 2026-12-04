import { describe, expect, it } from 'vitest';
import type { ImportCell } from './cell';
import { parseImportDate } from './parse-date';

const s = (v: string): ImportCell => ({ t: 's', v });
const n = (v: number): ImportCell => ({ t: 'n', v });
const d = (v: string): ImportCell => ({ t: 'd', v });
const day = (cell: ImportCell | null, date1904 = false) => parseImportDate(cell, { date1904 });

describe('parseImportDate', () => {
  it.each([
    ['21/8/26'],
    ['21/8/2026'],
    ['21\\8\\26'],
    ['21.8.26'],
    ['21-8-26'],
    ['2026-08-21'],
    ['  21/08/2026  '],
    ['٢١/٨/٢٦'],
    ['\u200F21/8/2026\u00A0'],
  ])('accepts text %s as 2026-08-21', (text) => {
    expect(day(s(text))).toEqual({ ok: true, day: '2026-08-21' });
  });

  it('reads Excel serials in the 1900 and 1904 systems', () => {
    expect(day(n(46255))).toEqual({ ok: true, day: '2026-08-21' });
    expect(day(n(46255.75))).toEqual({ ok: true, day: '2026-08-21' });
    expect(day(n(44793), true)).toEqual({ ok: true, day: '2026-08-21' });
  });

  it('takes a Date-typed cell (already a day) as it is', () => {
    expect(day(d('2026-08-21'))).toEqual({ ok: true, day: '2026-08-21' });
    expect(day(d('1999-01-01'))).toEqual({ ok: false, reason: 'INVALID' });
  });

  it.each([['21/8//26'], ['21\\8\\\\26'], ['18/8/8/26'], ['21/8.26'], ['45500'], ['2026-8-21']])(
    'flags %s as AMBIGUOUS',
    (text) => {
      expect(day(s(text))).toEqual({ ok: false, reason: 'AMBIGUOUS' });
    },
  );

  it.each([['RETURN'], ['31/2/26'], ['21/13/26'], [''], ['1/1/1999'], ['1/1/2100'], ['21 Aug 2026']])(
    'flags %s as INVALID',
    (text) => {
      expect(day(s(text))).toEqual({ ok: false, reason: 'INVALID' });
    },
  );

  it('returns frozen results', () => {
    expect(Object.isFrozen(day(s('RETURN')))).toBe(true);
    expect(Object.isFrozen(day(s('21/8//26')))).toBe(true);
  });

  it('refuses formulas, blanks and serials out of range', () => {
    expect(day({ t: 'f' })).toEqual({ ok: false, reason: 'INVALID' });
    expect(day(null)).toEqual({ ok: false, reason: 'INVALID' });
    expect(day(n(0))).toEqual({ ok: false, reason: 'INVALID' });
    expect(day(n(2958466))).toEqual({ ok: false, reason: 'INVALID' });
    expect(day(n(Number.NaN))).toEqual({ ok: false, reason: 'INVALID' });
    expect(day(n(30000))).toEqual({ ok: false, reason: 'INVALID' }); // 1982, outside 2000-2099
  });
});
