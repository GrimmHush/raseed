import { dec, type LocaleValue } from '@raseed/shared';

type Decimal = ReturnType<typeof dec>;

export type SortDir = 'asc' | 'desc';
export type SortKind = 'text' | 'number' | 'date';
export interface SortState {
  key: string;
  dir: SortDir;
}

/** A new column sorts ascending; the same column flips. */
export function nextSort(current: SortState | null, key: string): SortState {
  if (current !== null && current.key === key) return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
  return { key, dir: 'asc' };
}

/** Reads a sort from an address: null for a key that is not sortable; any `dir` but `desc` is ascending. */
export function parseSort(key: string | null, dir: string | null, allowed: readonly string[]): SortState | null {
  if (key === null || !allowed.includes(key)) return null;
  return { key, dir: dir === 'desc' ? 'desc' : 'asc' };
}

type Cell = { value: string | null | undefined; kind: SortKind };

/**
 * A sorted copy of `rows`. Numbers compare as Decimal strings, dates as ISO strings, text with the locale's
 * collator (numeric, accent and case folded). Empty, null and unparseable values go last in both directions.
 * Stable: equal values keep their input order. No state returns the rows in their order.
 */
export function sortRows<T>(
  rows: readonly T[],
  state: SortState | null,
  cell: (row: T, key: string) => Cell,
  locale: LocaleValue,
): T[] {
  if (state === null) return [...rows];
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const sign = state.dir === 'asc' ? 1 : -1;
  const keyed = rows.map((row, index) => {
    // A key has one kind for every row, so comparing two rows never mixes kinds.
    const { value, kind } = cell(row, state.key);
    let parsed: string | Decimal | null = null;
    if (value !== null && value !== undefined && value.trim() !== '') {
      if (kind === 'number') {
        try {
          parsed = dec(value);
        } catch {
          parsed = null;
        }
      } else {
        parsed = value;
      }
    }
    return { row, index, kind, parsed };
  });
  keyed.sort((a, b) => {
    if (a.parsed === null || b.parsed === null) {
      if (a.parsed === b.parsed) return a.index - b.index;
      return a.parsed === null ? 1 : -1;
    }
    let order: number;
    if (a.kind === 'number') order = (a.parsed as Decimal).cmp(b.parsed as Decimal);
    else if (a.kind === 'date') order = a.parsed < b.parsed ? -1 : a.parsed > b.parsed ? 1 : 0;
    else order = collator.compare(a.parsed as string, b.parsed as string);
    return order === 0 ? a.index - b.index : order * sign;
  });
  return keyed.map((k) => k.row);
}
