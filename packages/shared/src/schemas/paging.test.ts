import { describe, expect, it } from 'vitest';
import { PAGE_LIMIT_DEFAULT, pageQuerySchema, pageSize } from './paging';
import { assetPageSchema, invoicePageSchema, itemSchema, platformCompanyPageSchema } from './responses';

describe('pageQuerySchema (M15 Task 13, D-129)', () => {
  it('has no default: neither key means the unpaged, old answer', () => {
    const query = pageQuerySchema.parse({});
    expect(query).toEqual({});
    expect(pageSize(query)).toBeNull();
  });

  it('limit 101 is refused; 1 and 100 are the bounds', () => {
    for (const limit of ['101', '0', '-1', '1.5', 'abc']) expect(pageQuerySchema.safeParse({ limit }).success).toBe(false);
    expect(pageSize(pageQuerySchema.parse({ limit: '1' }))).toBe(1);
    expect(pageSize(pageQuerySchema.parse({ limit: '100' }))).toBe(100);
  });

  it('a cursor alone pages at the default size; an empty cursor is refused', () => {
    expect(pageSize(pageQuerySchema.parse({ cursor: 'abc' }))).toBe(PAGE_LIMIT_DEFAULT);
    expect(pageQuerySchema.safeParse({ cursor: '' }).success).toBe(false);
  });

  it('ignores unknown keys, as the routes always have', () => {
    expect(pageQuerySchema.parse({ limit: '5', other: 'x' })).toEqual({ limit: 5 });
  });
});

describe('the page schemas are strict', () => {
  it('each needs nextCursor and refuses a key it does not name', () => {
    for (const [schema, key] of [
      [assetPageSchema, 'assets'],
      [invoicePageSchema, 'invoices'],
      [platformCompanyPageSchema, 'companies'],
    ] as const) {
      expect(schema.safeParse({ [key]: [] }).success).toBe(false);
      expect(schema.safeParse({ [key]: [], nextCursor: null }).success).toBe(true);
      expect(schema.safeParse({ [key]: [], nextCursor: null, extra: 1 }).success).toBe(false);
    }
  });

  it('an item without its edit version does not parse', () => {
    const item = {
      id: '11111111-1111-4111-8111-111111111111', code: 'C', nameEn: 'n', nameAr: null, categoryId: '11111111-1111-4111-8111-111111111111',
      unit: 'bag', minQty: null, tracksExpiry: false, dimensions: null, pcsPerBox: null, m2PerBox: null, imageUrl: null, notes: null,
      customFields: null, active: true, version: 0, createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
    };
    expect(itemSchema.safeParse(item).success).toBe(true);
    const { version: _version, ...old } = item;
    expect(itemSchema.safeParse(old).success).toBe(false);
  });
});
