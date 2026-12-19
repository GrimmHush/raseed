import { describe, expect, it, vi } from 'vitest';
import { nextSort, parseSort, sortRows, type SortKind, type SortState } from './sorting';

type Row = { id: number; v: string | null };
const cellOf = (kind: SortKind) => (row: Row) => ({ value: row.v, kind });
const rowsOf = (values: (string | null)[]): Row[] => values.map((v, id) => ({ id, v }));
const values = (rows: Row[]) => rows.map((r) => r.v);
const asc: SortState = { key: 'v', dir: 'asc' };
const desc: SortState = { key: 'v', dir: 'desc' };

describe('sorting', () => {
  it('nextSort starts ascending and flips the same key', () => {
    expect(nextSort(null, 'a')).toEqual({ key: 'a', dir: 'asc' });
    expect(nextSort({ key: 'a', dir: 'asc' }, 'a')).toEqual({ key: 'a', dir: 'desc' });
    expect(nextSort({ key: 'a', dir: 'desc' }, 'a')).toEqual({ key: 'a', dir: 'asc' });
    expect(nextSort({ key: 'a', dir: 'desc' }, 'b')).toEqual({ key: 'b', dir: 'asc' });
  });

  it('parseSort ignores an unknown key and reads a bad dir as asc', () => {
    expect(parseSort('nope', 'desc', ['a', 'b'])).toBeNull();
    expect(parseSort(null, 'desc', ['a'])).toBeNull();
    expect(parseSort('a', 'sideways', ['a'])).toEqual({ key: 'a', dir: 'asc' });
    expect(parseSort('a', null, ['a'])).toEqual({ key: 'a', dir: 'asc' });
    expect(parseSort('a', 'desc', ['a'])).toEqual({ key: 'a', dir: 'desc' });
  });

  it('sorts Decimal strings as numbers', () => {
    expect(values(sortRows(rowsOf(['10', '9', '100.5', '0.25']), asc, cellOf('number'), 'en'))).toEqual(['0.25', '9', '10', '100.5']);
    expect(values(sortRows(rowsOf(['10', '9', '100.5', '0.25']), desc, cellOf('number'), 'en'))).toEqual(['100.5', '10', '9', '0.25']);
  });

  it('puts empty values last in both directions', () => {
    for (const state of [asc, desc]) {
      const out = values(sortRows(rowsOf(['3', '', null, '1']), state, cellOf('number'), 'en'));
      expect(out.slice(2).sort()).toEqual(['', null].sort());
      expect(out.slice(0, 2)).toEqual(state.dir === 'asc' ? ['1', '3'] : ['3', '1']);
    }
  });

  it('puts unparseable numbers last', () => {
    expect(values(sortRows(rowsOf(['x', '2', '1']), asc, cellOf('number'), 'en'))).toEqual(['1', '2', 'x']);
  });

  it('is stable for equal values', () => {
    const rows = rowsOf(['b', 'a', 'B', 'a']);
    expect(sortRows(rows, asc, cellOf('text'), 'en').map((r) => r.id)).toEqual([1, 3, 0, 2]);
    expect(sortRows(rows, desc, cellOf('text'), 'en').map((r) => r.id)).toEqual([0, 2, 1, 3]);
  });

  it('sorts dates as ISO strings', () => {
    expect(values(sortRows(rowsOf(['2026-03-01', '2025-12-31', '2026-01-15']), asc, cellOf('date'), 'en'))).toEqual(['2025-12-31', '2026-01-15', '2026-03-01']);
  });

  it('sorts Arabic names with the Arabic collator', () => {
    expect(values(sortRows(rowsOf(['يوسف', 'أحمد', 'باب']), asc, cellOf('text'), 'ar'))).toEqual(['أحمد', 'باب', 'يوسف']);
  });

  it('builds its collator for the given locale', () => {
    // The en and ar collators order these three names alike, so the output alone cannot tell them apart.
    const spy = vi.spyOn(Intl, 'Collator');
    sortRows(rowsOf(['b', 'a']), asc, cellOf('text'), 'ar');
    expect(spy).toHaveBeenCalledWith('ar', { numeric: true, sensitivity: 'base' });
    spy.mockRestore();
  });

  it('sorts text numerically', () => {
    expect(values(sortRows(rowsOf(['Item 10', 'Item 2']), asc, cellOf('text'), 'en'))).toEqual(['Item 2', 'Item 10']);
  });

  it('returns the input order when no sort is set, as a new array', () => {
    const rows = rowsOf(['b', 'a']);
    const out = sortRows(rows, null, cellOf('text'), 'en');
    expect(out).toEqual(rows);
    expect(out).not.toBe(rows);
  });
});
