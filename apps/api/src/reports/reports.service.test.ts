import { ERROR_CODES, dec } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { assertWithinLimit, rankMovers, withCategorySubtotals, withRunSubtotals } from './reports.service';

const mover = (code: string, issues: number, issuedQty = issues) => ({
  itemId: code,
  code,
  issues,
  issuedQty: dec(issuedQty),
  issuedValue: dec(issuedQty * 10),
});

describe('rankMovers', () => {
  it('ranks by issue count, then issued qty, then code; zero-issue items follow, all SLOW', () => {
    const ranked = rankMovers([mover('Z0', 0), mover('B2', 2, 5), mover('A2', 2, 9), mover('C9', 9), mover('Y0', 0), mover('D1', 1)]);
    expect(ranked.map((r) => [r.rank, r.code, r.section])).toEqual([
      [1, 'C9', 'FAST'],
      [2, 'A2', 'FAST'],
      [3, 'B2', 'SLOW'],
      [4, 'D1', 'SLOW'],
      [5, 'Y0', 'SLOW'],
      [6, 'Z0', 'SLOW'],
    ]);
  });

  it('puts a single issued item in FAST and an odd middle in FAST (the top half rounds up)', () => {
    expect(rankMovers([mover('A', 1)]).map((r) => r.section)).toEqual(['FAST']);
    expect(rankMovers([mover('A', 3), mover('B', 2), mover('C', 1)]).map((r) => r.section)).toEqual(['FAST', 'FAST', 'SLOW']);
    expect(rankMovers([])).toEqual([]);
  });
});

describe('withCategorySubtotals', () => {
  it('closes each category with a subtotal row and returns the grand total', () => {
    const rows = [
      { categoryId: 'c1', category: 'Cement', value: dec('100.50') },
      { categoryId: 'c1', category: 'Cement', value: dec('0.25') },
      { categoryId: 'c2', category: 'Tiles', value: dec('7') },
    ];
    const { rows: out, total } = withCategorySubtotals(
      rows,
      (r) => ({ kind: 'item', ...r }),
      (category, categoryId, value) => ({ kind: 'sub', category, categoryId, value }),
    );
    expect(out).toEqual([
      { kind: 'item', ...rows[0] },
      { kind: 'item', ...rows[1] },
      {
        kind: 'sub',
        category: 'Cement',
        categoryId: 'c1',
        value: dec('100.75'),
      },
      { kind: 'item', ...rows[2] },
      { kind: 'sub', category: 'Tiles', categoryId: 'c2', value: dec('7') },
    ]);
    expect(total.toString()).toBe('107.75');
  });

  it('has no rows and a zero total when empty', () => {
    const { rows, total } = withCategorySubtotals(
      [],
      (r) => r,
      () => ({}),
    );
    expect(rows).toEqual([]);
    expect(total.toString()).toBe('0');
  });
});

describe('withRunSubtotals', () => {
  it('closes every run of one key, including a final run, and a key that comes back starts a new run', () => {
    const rows = [
      { k: 'a', v: 1 },
      { k: 'a', v: 2 },
      { k: 'b', v: 3 },
      { k: 'a', v: 4 },
    ];
    const out = withRunSubtotals(
      rows,
      (r) => r.k,
      (r) => `${r.k}${r.v}`,
      (run) => `sub ${run[0]!.k}=${run.reduce((s, r) => s + r.v, 0)}`,
    );
    expect(out).toEqual(['a1', 'a2', 'sub a=3', 'b3', 'sub b=3', 'a4', 'sub a=4']);
    expect(withRunSubtotals([], String, String, () => 'x')).toEqual([]);
  });
});

describe('assertWithinLimit', () => {
  it('passes at the limit and refuses above it with the count and the limit', () => {
    expect(() => assertWithinLimit(5, 5)).not.toThrow();
    try {
      assertWithinLimit(6, 5);
      throw new Error('expected a refusal');
    } catch (e) {
      expect(e).toBeInstanceOf(DomainException);
      const d = e as DomainException;
      expect(d.code).toBe(ERROR_CODES.REPORT_TOO_LARGE);
      expect(d.getStatus()).toBe(422);
      expect(d.details).toEqual({ count: 6, limit: 5 });
    }
  });
});
