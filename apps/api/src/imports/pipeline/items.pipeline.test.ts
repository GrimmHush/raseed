import type { ImportCell } from '@raseed/shared';
import { judgeItemRows, readItemRows, type ItemRowsEnv } from './items.pipeline';
import type { ParsedRow } from './types';

/** M37 (D-235): automatic codes and the same-name warning of an ITEMS file. Row numbers start at 3, as in a sheet. */
const CEMENT = { id: '11111111-1111-4111-8111-111111111111', nameEn: 'Cement', nameAr: 'أسمنت' };
const env = (over: Partial<ItemRowsEnv> = {}): ItemRowsEnv => ({
  date1904: false, defs: [], existingCategories: [CEMENT], existingItems: [], autoCodes: true, ...over,
});
const s = (v: string): ImportCell => (v === '' ? null : { t: 's', v });
const file = (...rows: { code?: string; nameEn?: string; nameAr?: string; category?: string }[]): ParsedRow[] =>
  rows.map((r, i) => ({
    row: i + 3,
    cells: { code: s(r.code ?? ''), nameEn: s(r.nameEn ?? ''), nameAr: s(r.nameAr ?? ''), category: s(r.category ?? 'Cement'), unit: s('bag') },
    custom: {},
  }));
const judge = (rows: ParsedRow[], over: Partial<ItemRowsEnv> = {}) => judgeItemRows(readItemRows(rows, { date1904: false }), env(over));
const codes = (result: ReturnType<typeof judge>) => result.plan.items.map((i) => i.input.code);

describe('ITEMS import: automatic codes', () => {
  it('refuses a blank code while the setting is off', () => {
    const { issues, plan } = judge(file({ nameEn: 'Portland' }), { autoCodes: false });
    expect(issues).toEqual([{ row: 3, column: 'code', code: 'REQUIRED', severity: 'ERROR' }]);
    expect(plan.items).toEqual([]);
  });

  it('makes the blank ones, keeps the typed ones, and never takes a code typed further down', () => {
    const result = judge(file({ nameEn: 'A' }, { nameEn: 'B' }, { code: 'cem-002', nameEn: 'C' }, { nameEn: 'D' }));
    expect(result.issues).toEqual([]);
    expect(codes(result)).toEqual(['CEM-001', 'CEM-003', 'CEM-002', 'CEM-004']);
  });

  it("carries on the catalog's numbering, and codes a category the file creates", () => {
    const existingItems = [1, 2].map((n) => ({ code: `CMT/${n}`, nameEn: `Old ${n}`, nameAr: null, categoryId: CEMENT.id }));
    const result = judge(file({ nameEn: 'A' }, { nameEn: 'B', category: 'Steel bars' }, { nameEn: 'C', category: 'steel bars' }), { existingItems });
    expect(codes(result)).toEqual(['CMT/3', 'STE-001', 'STE-002']);
    expect(result.issues.map((i) => i.code)).toEqual(['NEW_CATEGORY']);
  });

  it('a row with no category is refused for the category alone', () => {
    const row = file({ nameEn: 'A' });
    row[0]!.cells['category'] = null;
    expect(judge(row).issues.map((i) => [i.column, i.code])).toEqual([['category', 'REQUIRED']]);
  });
});

describe('ITEMS import: the same name', () => {
  const existingItems = [{ code: 'CEM-01', nameEn: 'Cement 50kg', nameAr: 'أسمنت', categoryId: CEMENT.id }];

  it('warns once per row, whatever the case, spaces, hamza or language, and still plans the row', () => {
    const result = judge(
      file({ code: 'A', nameEn: 'CEMENT 50 KG' }, { code: 'B', nameAr: 'اسمنت' }, { code: 'C', nameEn: 'Gypsum' }, { code: 'D', nameEn: 'gypsum', nameAr: 'أسمنت' }),
      { existingItems },
    );
    expect(result.issues).toEqual([
      { row: 3, column: 'nameEn', code: 'DUPLICATE_NAME', severity: 'WARNING', value: 'CEMENT 50 KG', detail: { itemCode: 'CEM-01' } },
      { row: 4, column: 'nameAr', code: 'DUPLICATE_NAME', severity: 'WARNING', value: 'اسمنت', detail: { itemCode: 'CEM-01' } },
      { row: 6, column: 'nameEn', code: 'DUPLICATE_NAME', severity: 'WARNING', value: 'gypsum', detail: { firstRow: 5 } },
    ]);
    expect(codes(result)).toEqual(['A', 'B', 'C', 'D']);
  });

  it('a code that already exists is the only thing said about its row', () => {
    expect(judge(file({ code: 'CEM-01', nameEn: 'Cement 50kg' }), { existingItems }).issues.map((i) => i.code)).toEqual(['ALREADY_EXISTS']);
  });
});
