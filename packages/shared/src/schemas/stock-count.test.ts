import { describe, expect, it } from 'vitest';
import { countedQtySchema, saveStockCountLinesSchema, STOCK_COUNT_SAVE_MAX } from './stock-count';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const line = (n: number, countedQty: string | null = '1') => ({ lineId: id(n), version: 0, countedQty });

describe('stock count schemas (D-243)', () => {
  it('a count is zero or more, to three decimals', () => {
    for (const ok of ['0', '12', '12.345', '999999999.999']) expect(countedQtySchema.safeParse(ok).success, ok).toBe(true);
    for (const bad of ['', '-1', '1.2345', '1000000000', '1e3', 'ten', '١٢']) expect(countedQtySchema.safeParse(bad).success, bad).toBe(false);
  });

  it('a save clears with null, names each line once and is bounded', () => {
    expect(saveStockCountLinesSchema.safeParse({ lines: [line(1, null), line(2)] }).success).toBe(true);
    expect(saveStockCountLinesSchema.safeParse({ lines: [line(1), line(1)] }).success).toBe(false);
    expect(saveStockCountLinesSchema.safeParse({ lines: [] }).success).toBe(false);
    const many = (n: number) => ({ lines: Array.from({ length: n }, (_, i) => line(i)) });
    expect(saveStockCountLinesSchema.safeParse(many(STOCK_COUNT_SAVE_MAX)).success).toBe(true);
    expect(saveStockCountLinesSchema.safeParse(many(STOCK_COUNT_SAVE_MAX + 1)).success).toBe(false);
  });
});
