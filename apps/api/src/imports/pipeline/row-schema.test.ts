import {
  createAssetSchema,
  CustomFieldEntity,
  CustomFieldType,
  IMPORT_TEMPLATES,
  type CustomFieldTypeValue,
  type FieldDefinitionDto,
  type ImportCell,
  type ImportColumn,
} from '@raseed/shared';
import { matchTag } from '../../project-lists/project-lists.service';
import { planLineKey } from '../../plans/plans.service';
import { splitSerials } from './assets.pipeline';
import { cellText, chunks, numberText, readCell, readCustomFields, readRow, swappedCustomDateIssues, swappedDateIssues, zodIssues } from './row-schema';

const opts = { date1904: false };
const column = (kind: keyof typeof IMPORT_TEMPLATES, key: string): ImportColumn =>
  IMPORT_TEMPLATES[kind].columns.find((c) => c.key === key)!;

const s = (v: string): ImportCell => ({ t: 's', v });
const n = (v: number): ImportCell => ({ t: 'n', v });

describe('readCell', () => {
  const code = column('ITEMS', 'code');
  const nameEn = column('ITEMS', 'nameEn');
  const minQty = column('ITEMS', 'minQty');
  const pcs = column('ITEMS', 'pcsPerBox');
  const expiry = column('ITEMS', 'tracksExpiry');
  const date = column('MOVEMENTS', 'date');

  it('refuses a formula in any column, required or not', () => {
    for (const c of [code, minQty, expiry]) {
      expect(readCell(3, c, { t: 'f' }, opts)).toEqual({
        ok: false,
        issue: { row: 3, column: c.key, code: 'FORMULA_NOT_ALLOWED', severity: 'ERROR' },
      });
    }
  });

  it('a blank cell is REQUIRED on a required column, undefined otherwise; whitespace is blank', () => {
    expect(readCell(4, code, null, opts)).toMatchObject({ ok: false, issue: { code: 'REQUIRED', column: 'code' } });
    expect(readCell(4, code, s('   '), opts)).toMatchObject({ ok: false, issue: { code: 'REQUIRED' } });
    expect(readCell(4, nameEn, null, opts)).toEqual({ ok: true, value: undefined });
    expect(readCell(4, expiry, null, opts)).toEqual({ ok: true, value: undefined });
  });

  it('text: a number cell is its plain decimal text, a Date cell is refused, over max is TOO_LONG', () => {
    expect(readCell(2, code, n(1001), opts)).toEqual({ ok: true, value: '1001' });
    expect(readCell(2, code, n(0.1 + 0.2), opts)).toEqual({ ok: true, value: '0.3' });
    expect(readCell(2, code, { t: 'd', v: '2026-08-21' }, opts)).toMatchObject({
      ok: false,
      issue: { code: 'INVALID_VALUE', value: '2026-08-21', detail: { expected: 'text' } },
    });
    expect(readCell(2, code, s('x'.repeat(50)), opts)).toEqual({ ok: true, value: 'x'.repeat(50) });
    expect(readCell(2, code, s('x'.repeat(51)), opts)).toMatchObject({ ok: false, issue: { code: 'TOO_LONG', detail: { max: 50 } } });
    // Characters, not UTF-16 units: an Arabic name of 120 letters fits.
    expect(readCell(2, nameEn, s('ب'.repeat(120)), opts)).toMatchObject({ ok: true });
  });

  it('decimal and int: number cells, text, Eastern digits and thousands groups; anything else is INVALID_NUMBER', () => {
    expect(readCell(2, minQty, n(20), opts)).toEqual({ ok: true, value: '20' });
    expect(readCell(2, minQty, s('١٢٠٠'), opts)).toEqual({ ok: true, value: '1200' });
    expect(readCell(2, minQty, s('1,250.5'), opts)).toEqual({ ok: true, value: '1250.5' });
    expect(readCell(2, minQty, s('1.200,5'), opts)).toMatchObject({ ok: false, issue: { code: 'INVALID_NUMBER', value: '1.200,5' } });
    expect(readCell(2, minQty, s('1.2345'), opts)).toMatchObject({ ok: false, issue: { code: 'INVALID_NUMBER', detail: { dp: 3 } } });
    expect(readCell(2, pcs, s('4'), opts)).toEqual({ ok: true, value: 4 });
    expect(readCell(2, pcs, n(4), opts)).toEqual({ ok: true, value: 4 });
    expect(readCell(2, pcs, s('2.5'), opts)).toMatchObject({ ok: false, issue: { code: 'INVALID_NUMBER', detail: { integer: true } } });
    // The sign is the schema's to judge, not the cell reader's.
    expect(readCell(2, minQty, s('-1'), opts)).toEqual({ ok: true, value: '-1' });
  });

  it('bool: the D-040 words; anything else is INVALID_VALUE', () => {
    expect(readCell(2, expiry, s('نعم'), opts)).toEqual({ ok: true, value: true });
    expect(readCell(2, expiry, n(0), opts)).toEqual({ ok: true, value: false });
    expect(readCell(2, expiry, s('maybe'), opts)).toMatchObject({ ok: false, issue: { code: 'INVALID_VALUE', value: 'maybe' } });
  });

  it('date: day first, ambiguous shapes flagged', () => {
    expect(readCell(2, date, s('21/8/26'), opts)).toEqual({ ok: true, value: '2026-08-21' });
    expect(readCell(2, date, s('21/8.26'), opts)).toMatchObject({ ok: false, issue: { code: 'AMBIGUOUS_DATE' } });
    expect(readCell(2, date, s('31/2/26'), opts)).toMatchObject({ ok: false, issue: { code: 'INVALID_DATE' } });
  });
});

describe('readRow', () => {
  it('reads every column and names the ones that failed', () => {
    const cols = IMPORT_TEMPLATES.PLAN_LINES.columns;
    const out = readRow({ row: 5, cells: { itemCode: s('CEM-001'), block: null, element: s('Slab'), plannedQty: s('x') }, custom: {} }, cols, opts);
    expect(out.values).toEqual({ itemCode: 'CEM-001', block: undefined, element: 'Slab' });
    expect([...out.failed]).toEqual(['plannedQty']);
    expect(out.issues).toEqual([{ row: 5, column: 'plannedQty', code: 'INVALID_NUMBER', severity: 'ERROR', value: 'x', detail: { dp: 3 } }]);
  });
});

describe('zodIssues', () => {
  it('one INVALID_VALUE per column with the first zod message; skipped columns are not reported twice', () => {
    const parsed = createAssetSchema.safeParse({ name: '', unitPrice: '-5', totalQty: -1 });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const issues = zodIssues(9, parsed.error, { skip: new Set(['totalQty']), values: { unitPrice: '-5' } });
    expect(issues).toEqual([
      { row: 9, column: 'name', code: 'INVALID_VALUE', severity: 'ERROR', detail: { message: expect.any(String), zodCode: 'too_small' } },
      {
        row: 9,
        column: 'unitPrice',
        code: 'INVALID_VALUE',
        severity: 'ERROR',
        value: '-5',
        detail: { message: 'Expected a decimal with at most 4 places', zodCode: 'custom' },
      },
    ]);
  });

  it('gives no value for a column the row does not hold, "constructor" included', () => {
    const parsed = createAssetSchema.safeParse({ name: '', unitPrice: '1', totalQty: 1 });
    if (parsed.success) throw new Error('expected a refusal');
    expect(zodIssues(2, parsed.error, { columnOf: () => 'constructor', values: {} })[0]!.value).toBeUndefined();
  });

  it('renames columns through columnOf', () => {
    const parsed = createAssetSchema.safeParse({ name: 'x', unitPrice: '1', totalQty: 1, serialNumbers: ['ok', ''] });
    if (parsed.success) throw new Error('expected a refusal');
    expect(zodIssues(2, parsed.error, { columnOf: (p) => (p[0] === 'serialNumbers' ? 'serials' : null) })[0]).toMatchObject({ column: 'serials' });
  });
});

let id = 0;
function def(key: string, type: CustomFieldTypeValue, extra: Partial<FieldDefinitionDto> = {}): FieldDefinitionDto {
  return {
    id: `d${id++}`,
    entity: CustomFieldEntity.ITEM,
    key,
    labelEn: key,
    labelAr: null,
    type,
    required: false,
    options: [],
    active: true,
    sortOrder: 0,
    ...extra,
  };
}

describe('readCustomFields', () => {
  const defs = [
    def('brand', CustomFieldType.TEXT, { required: true }),
    def('weight', CustomFieldType.NUMBER),
    def('since', CustomFieldType.DATE),
    def('grade', CustomFieldType.SELECT, { options: ['A', 'B'] }),
  ];
  const row = (custom: Record<string, ImportCell>) => ({ row: 7, cells: {}, custom });

  it('a required field whose column is absent is CUSTOM_FIELD_INVALID REQUIRED', () => {
    expect(readCustomFields(row({}), defs, opts).issues).toEqual([
      { row: 7, column: 'brand', code: 'CUSTOM_FIELD_INVALID', severity: 'ERROR', detail: { reason: 'REQUIRED' } },
    ]);
  });

  it('a required field whose key is "constructor" is refused as missing too', () => {
    expect(readCustomFields(row({}), [def('constructor', CustomFieldType.TEXT, { required: true })], opts).issues).toEqual([
      { row: 7, column: 'constructor', code: 'CUSTOM_FIELD_INVALID', severity: 'ERROR', detail: { reason: 'REQUIRED' } },
    ]);
  });

  it('reads numbers and dates as template cells, then validateCustomFields judges them', () => {
    const out = readCustomFields(
      row({ brand: n(1001), weight: s('١,٢٥٠.٥'), since: s('21/8/2026'), grade: s('A') }),
      defs,
      opts,
    );
    expect(out).toEqual({ values: { brand: '1001', weight: '1250.5', since: '2026-08-21', grade: 'A' }, issues: [] });
  });

  it('a formula, a bad date, a bad number and an unlisted option are issues, each once', () => {
    const out = readCustomFields(row({ brand: { t: 'f' }, since: s('21/8.26'), weight: s('heavy'), grade: s('C') }), defs, opts);
    expect(out.issues.map((i) => [i.column, i.code, i.detail?.['reason']])).toEqual([
      ['brand', 'FORMULA_NOT_ALLOWED', undefined],
      ['since', 'AMBIGUOUS_DATE', undefined],
      ['weight', 'CUSTOM_FIELD_INVALID', 'TYPE'],
      ['grade', 'CUSTOM_FIELD_INVALID', 'OPTION'],
    ]);
  });

  it('a blank cell is no value', () => {
    expect(readCustomFields(row({ brand: s('x'), weight: null }), defs, opts)).toEqual({ values: { brand: 'x' }, issues: [] });
  });
});

describe('helpers', () => {
  it('cellText and numberText', () => {
    expect(cellText(null)).toBeUndefined();
    expect(cellText({ t: 'f' })).toBeUndefined();
    expect(cellText(n(1e21))).toBe('1000000000000000000000');
    expect(numberText(-0)).toBe('0');
  });

  it('splitSerials splits on commas and semicolons, trims and drops empties', () => {
    expect(splitSerials('SN1, SN2;SN3;; ,')).toEqual(['SN1', 'SN2', 'SN3']);
    expect(splitSerials(' ; ')).toBeUndefined();
    expect(splitSerials(undefined)).toBeUndefined();
    expect(splitSerials('١٢٣')).toEqual(['١٢٣']);
  });

  it('matchTag: an empty list passes through; a listed value gives its listed spelling; otherwise null', () => {
    expect(matchTag([], 'anything')).toBe('anything');
    expect(matchTag(['Slab'], 'slab')).toBe('Slab');
    expect(matchTag(['Slab'], 'Beam')).toBeNull();
  });

  it('planLineKey folds case and treats a missing tag as empty, as plan_lines_unique does', () => {
    expect(planLineKey('i', 'A', null)).toBe(planLineKey('i', 'a', undefined));
    expect(planLineKey('i', 'A', null)).not.toBe(planLineKey('i', null, 'A'));
  });

  it('chunks of 500', () => {
    expect(chunks(Array.from({ length: 1001 }, (_, i) => i)).map((c) => c.length)).toEqual([500, 500, 1]);
  });
});

describe('swappedDateIssues (Ruling T8-b)', () => {
  const columns = IMPORT_TEMPLATES.MOVEMENTS.columns;
  const d = (v: string): ImportCell => ({ t: 'd', v });
  const row = (cells: Record<string, ImportCell>) => ({ row: 7, cells, custom: {} });

  it('warns on an Excel Date cell whose day could be its month, naming both readings', () => {
    expect(swappedDateIssues(row({ date: d('2026-10-08') }), columns, new Set())).toEqual([
      { row: 7, column: 'date', code: 'DATE_MAY_BE_SWAPPED', severity: 'WARNING', value: '2026-10-08', detail: { asStored: '2026-10-08', ifSwapped: '2026-08-10' } },
    ]);
    // Every date column of the template, the expiry date included.
    expect(swappedDateIssues(row({ date: d('2026-08-21'), expiryDate: d('2027-03-01') }), columns, new Set()).map((i) => [i.column, i.detail])).toEqual([
      ['expiryDate', { asStored: '2027-03-01', ifSwapped: '2027-01-03' }],
    ]);
  });

  it('leaves alone a day over 12, a day equal to its month, text dates, serials and cells that already failed', () => {
    const none = (cells: Record<string, ImportCell>, failed = new Set<string>()) => expect(swappedDateIssues(row(cells), columns, failed)).toEqual([]);
    none({ date: d('2026-08-21') });
    none({ date: d('2026-08-08') });
    none({ date: d('2026-12-12') });
    none({ date: s('10/8/26') });
    none({ date: n(46242) });
    none({ date: null });
    none({ date: d('2026-10-08') }, new Set(['date']));
    // Not a date column: a Date cell in a text column is that column's own INVALID_VALUE.
    none({ floor: d('2026-01-03') });
  });
});

describe('swappedCustomDateIssues (Ruling F-9)', () => {
  const d = (v: string): ImportCell => ({ t: 'd', v });
  const defs = [def('since', CustomFieldType.DATE), def('until', CustomFieldType.DATE), def('batch', CustomFieldType.TEXT)];
  const row = (custom: Record<string, ImportCell>) => ({ row: 9, cells: {}, custom });

  it('warns on an Excel Date cell of a DATE custom field whose day could be its month, naming both readings', () => {
    expect(swappedCustomDateIssues(row({ since: d('2026-10-08'), until: d('2026-08-21') }), defs, new Set())).toEqual([
      { row: 9, column: 'since', code: 'DATE_MAY_BE_SWAPPED', severity: 'WARNING', value: '2026-10-08', detail: { asStored: '2026-10-08', ifSwapped: '2026-08-10' } },
    ]);
  });

  it('leaves alone other field types, text and serial dates, a day equal to its month, unknown keys and fields already refused', () => {
    const none = (custom: Record<string, ImportCell>, failed = new Set<string>()) => expect(swappedCustomDateIssues(row(custom), defs, failed)).toEqual([]);
    none({ batch: d('2026-10-08') });
    none({ since: s('10/8/26') });
    none({ since: n(46242) });
    none({ since: d('2026-03-03') });
    none({ since: null });
    none({ other: d('2026-10-08') });
    none({ since: d('2026-10-08') }, new Set(['since']));
  });
});
