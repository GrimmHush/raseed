import fc from 'fast-check';
import {
  CustomFieldEntity,
  CustomFieldType,
  IMPORT_TEMPLATES,
  MOVEMENT_IMPORT_TYPE_LABELS,
  ReturnReason,
  type CustomFieldTypeValue,
  type FieldDefinitionDto,
  type ImportCell,
  type ImportColumn,
  type ImportIssue,
  type ImportKindValue,
} from '@raseed/shared';
import { judgeItemRows, readItemRows } from './items.pipeline';
import { judgeMovementRow, type MovementRowEnv } from './movements.pipeline';
import { readRow } from './row-schema';
import type { ParsedRow } from './types';

/**
 * Properties of the import row parser (M16 Task 15, audit-18 B1), each checked on 10,000 generated files.
 *
 * The cells are the reader's own `ImportCell` shapes, generated the way a hand-filled workbook arrives: text (Arabic,
 * Eastern digits, whitespace, very long, a formula typed as text "=SUM(..)"), numbers (integers, fractions, Excel date
 * serials inside and outside 2000 to 2099, huge, negative, NaN and infinities), stored Date cells, formula cells and
 * blanks; and, seven times in eight, a value that fits the column (its template example, a known code, a type label),
 * so rows that pass every rule are generated too and both outcomes are exercised.
 *
 * The parser is the real one: `readRow` over every template's columns, and the two pure row judges, ITEMS
 * (`readItemRows` + `judgeItemRows`) and MOVEMENTS (`judgeMovementRow`), with custom fields of every type. The other
 * three kinds have no pure judge (their rules read the database inside `validate`), so they are covered at the cell
 * level only.
 *
 * The seed is fixed: a red run is reproduced by running this file again; fast-check's report adds the shrunk
 * counterexample and its path.
 */
const SEED = 20_261_215;
const RUNS = 10_000;
const params = { seed: SEED, numRuns: RUNS };
/** Per property. Each takes a few seconds; the unit suite's 15 s backstop is too tight on a loaded machine. */
const TIMEOUT_MS = 300_000;

/** Runs `property` under the fixed seed; fails with fast-check's report, and unless exactly RUNS cases ran. */
function holds<Ts>(property: fc.IProperty<Ts>): void {
  const details = fc.check(property, params);
  if (details.failed) throw new Error(fc.defaultReportMessage(details));
  expect(details.numRuns).toBe(RUNS);
}

const s = (v: string): ImportCell => ({ t: 's', v });
const n = (v: number): ImportCell => ({ t: 'n', v });
const d = (v: string): ImportCell => ({ t: 'd', v });

const arabicChar = fc.integer({ min: 0x0600, max: 0x06ff }).map((c) => String.fromCharCode(c));
const easternDigit = fc.integer({ min: 0x0660, max: 0x0669 }).map((c) => String.fromCharCode(c));

/** Any text a person might type into a cell. */
const anyText: fc.Arbitrary<string> = fc.oneof(
  fc.string(),
  fc.string({ unit: 'grapheme', maxLength: 40 }),
  fc.string({ unit: arabicChar, minLength: 1, maxLength: 40 }),
  fc.string({ unit: easternDigit, minLength: 1, maxLength: 12 }),
  fc.string({ unit: fc.constantFrom(' ', '\t', ' ', '‏', '\n'), maxLength: 6 }),
  // Very long: past every column's `max` (the longest is 2000).
  fc.string({ minLength: 2_001, maxLength: 2_100 }),
  fc.string({ unit: arabicChar, minLength: 2_001, maxLength: 2_050 }),
  // A formula typed as text, which the reader keeps as text.
  fc.string({ maxLength: 20 }).map((t) => `=${t}`),
  fc.constantFrom('=SUM(A1:A9)', '=1/0', '=HYPERLINK("http://x")', '+1', '-1', '@A1'),
  // Number-, bool- and date-like text.
  fc.constantFrom('1,000', '1.000,5', '١٢٣', '۱۲٫۵', '0.0001', '-5', '1e5', 'NaN', 'Infinity', 'yes', 'لا', 'TRUE'),
  fc.constantFrom('21/8/2026', '8/21/2026', '2026-08-21', '31/2/2026', '1/1/1999', '21.8.26', '٢١/٨/٢٦', '5/6/26'),
);

/** Any number cell value: integers, fractions, Excel serials, out of range, and the non-finite ones. */
const anyNumber: fc.Arbitrary<number> = fc.oneof(
  fc.integer(),
  fc.double(),
  fc.integer({ min: 36_526, max: 73_050 }), // a serial between 2000 and 2099
  fc.double({ min: 36_526, max: 73_050, noNaN: true }),
  fc.integer({ min: -100, max: 3_000_000 }), // serials outside the range too
  fc.constantFrom(0, -0, 1, 0.1 + 0.2, 1e21, -1e21, Number.MAX_SAFE_INTEGER, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
);

/** A stored Excel Date cell: `YYYY-MM-DD`, any day from 1900 to 2200. */
const anyDate: fc.Arbitrary<string> = fc
  .date({ min: new Date(Date.UTC(1900, 0, 1)), max: new Date(Date.UTC(2200, 11, 31)), noInvalidDate: true })
  .map((x) => x.toISOString().slice(0, 10));

const anyCell: fc.Arbitrary<ImportCell> = fc.oneof(
  fc.constant(null),
  fc.constant<ImportCell>({ t: 'f' }),
  anyText.map(s),
  anyNumber.map(n),
  anyDate.map(d),
);

/** Item codes: one the catalog holds, one inactive, one unknown, and lower case (the schema uppercases). */
const CODES = ['CEM-001', 'cem-001', 'OLD-1', 'NEW-9', 'SND-01'];
/** Fresh codes, so most ITEMS files are not all repeats (DUPLICATE_IN_FILE). */
const freshCode = fc.integer({ min: 1, max: 1_000_000 }).map((v) => s(`IT-${v}`));

/** A value that fits `column`, as a person following the template would type it. */
function fitting(column: ImportColumn): fc.Arbitrary<ImportCell> {
  const examples: fc.Arbitrary<ImportCell>[] = [fc.constant(s(column.example))];
  if (column.key === 'code') examples.push(fc.constantFrom(...CODES).map(s), freshCode, freshCode);
  if (column.key === 'itemCode') examples.push(fc.constantFrom(...CODES).map(s));
  if (column.key === 'type') {
    const labels = Object.entries(MOVEMENT_IMPORT_TYPE_LABELS).flatMap(([code, l]) => [code, l.en, l.ar]);
    examples.push(fc.constantFrom(...labels).map(s));
  }
  if (column.key === 'returnReason') examples.push(fc.constantFrom(...Object.values(ReturnReason)).map(s));
  if (column.key === 'category') examples.push(fc.constantFrom('Cement', 'tools', 'دهانات', 'New category').map(s));
  if (column.key === 'floor') examples.push(fc.constantFrom('G', '1', 'roof').map(s));
  switch (column.type) {
    case 'decimal':
    case 'int':
      examples.push(fc.integer({ min: 0, max: 100_000 }).map(n), fc.integer({ min: 1, max: 999 }).map((v) => s(String(v))));
      break;
    case 'date':
      examples.push(fc.integer({ min: 44_000, max: 46_250 }).map(n), fc.constantFrom('1/8/2026', '20/8/2026').map(s));
      break;
    case 'bool':
      examples.push(fc.constantFrom('yes', 'no', 'نعم', '').map(s));
      break;
    default:
      if (!column.required) examples.push(fc.constant(null));
  }
  return fc.oneof(...examples);
}

/** A cell for `column`: seven times in eight one that fits, else anything (so a row of ten cells is often all fitting). */
const cellFor = (column: ImportColumn): fc.Arbitrary<ImportCell> =>
  fc.oneof({ arbitrary: fitting(column), weight: 7 }, { arbitrary: anyCell, weight: 1 });
/** Seven times in eight one of `fits`, else anything. */
const mostly = (...fits: ImportCell[]): fc.Arbitrary<ImportCell> =>
  fc.oneof({ arbitrary: fc.constantFrom(...fits), weight: 7 }, { arbitrary: anyCell, weight: 1 });

let defId = 0;
const def = (entity: FieldDefinitionDto['entity'], key: string, type: CustomFieldTypeValue, extra: Partial<FieldDefinitionDto> = {}): FieldDefinitionDto => ({
  id: `def-${defId++}`,
  entity,
  key,
  labelEn: key,
  labelAr: null,
  type,
  required: false,
  options: [],
  active: true,
  sortOrder: 0,
  ...extra,
});

/** Custom fields of every type, one sharing a built-in column's key (`notes`, as types.ts allows). */
const defsFor = (entity: FieldDefinitionDto['entity']): FieldDefinitionDto[] => [
  def(entity, 'brand', CustomFieldType.TEXT),
  def(entity, 'weight', CustomFieldType.NUMBER),
  def(entity, 'since', CustomFieldType.DATE),
  def(entity, 'grade', CustomFieldType.SELECT, { options: ['A', 'B'] }),
  def(entity, 'notes', CustomFieldType.TEXT),
];

/**
 * The custom cells a row may carry: any subset of the defined keys (a field whose column the file lacks is absent),
 * and now and then a column no definition names.
 */
const customCells: fc.Arbitrary<Record<string, ImportCell>> = fc
  .tuple(
    fc.record(
      {
        brand: mostly(s('Acme'), s('أكمي'), null),
        weight: mostly(s('12.5'), s('١٢٫٥'), n(3), null),
        since: mostly(s('1/8/2026'), n(45_000), d('2026-08-01'), d('2026-03-04'), null),
        grade: mostly(s('A'), s('b'), s('C'), null),
        notes: mostly(s('note'), null),
      },
      { requiredKeys: [] },
    ),
    fc.oneof({ arbitrary: fc.constant({}), weight: 9 }, { arbitrary: anyCell.map((c) => ({ unknownKey: c })), weight: 1 }),
  )
  .map(([known, extra]) => ({ ...known, ...extra }) as Record<string, ImportCell>);

/** A file of 1 to 6 data rows of `kind`: every template column present (null for a blank), the header on row 1. */
function fileOf(kind: ImportKindValue): fc.Arbitrary<ParsedRow[]> {
  const columns = IMPORT_TEMPLATES[kind].columns;
  // requiredKeys: [] so a key may be missing altogether (a column the sheet lacks), not only null (a blank cell).
  const cells = fc.record(Object.fromEntries(columns.map((c) => [c.key, cellFor(c)])), { requiredKeys: [] }) as fc.Arbitrary<
    Record<string, ImportCell>
  >;
  return fc
    .array(fc.record({ cells, custom: customCells }), { minLength: 1, maxLength: 6 })
    .map((rows) => rows.map((r, i) => ({ row: i + 2, cells: r.cells, custom: r.custom })));
}

const KINDS = Object.keys(IMPORT_TEMPLATES) as ImportKindValue[];
const OPTS = { date1904: false };

const isError = (i: ImportIssue) => i.severity === 'ERROR';

describe('import row parser, property-based (audit-18 B1, seed 20261215, 10,000 runs each)', () => {
  it.each(KINDS)('%s: readRow never throws and puts every column in exactly one of values or failed, one issue per failed cell', (kind) => {
    const columns = IMPORT_TEMPLATES[kind].columns;
    holds(
      fc.property(fileOf(kind), fc.boolean(), (rows, date1904) => {
        for (const parsed of rows) {
          const { values, issues, failed } = readRow(parsed, columns, { date1904 });
          for (const c of columns) {
            if (Object.prototype.hasOwnProperty.call(values, c.key) === failed.has(c.key)) return false;
          }
          if (Object.keys(values).length + failed.size !== columns.length) return false;
          if (issues.length !== failed.size) return false;
          if (!issues.every((i) => i.row === parsed.row && i.column !== null && failed.has(i.column) && isError(i))) return false;
        }
        return true;
      }),
    );
  }, TIMEOUT_MS);

  it('ITEMS: the full row rules never throw, and every row is valid (planned) or invalid (an ERROR), never both or neither', () => {
    const defs = defsFor(CustomFieldEntity.ITEM);
    const existingCategories = [
      { id: 'c-cement', nameEn: 'Cement', nameAr: 'إسمنت' },
      // Two categories one name points at: AMBIGUOUS_CATEGORY (Ruling T3-d).
      { id: 'c-tools-1', nameEn: 'Tools', nameAr: null },
      { id: 'c-tools-2', nameEn: null, nameAr: 'tools' },
    ];
    const seen = { valid: 0, invalid: 0 };
    holds(
      fc.property(fileOf('ITEMS'), (rows) => {
        const read = readItemRows(rows, OPTS);
        const { issues, plan } = judgeItemRows(read, { date1904: false, defs, existingCategories, existingItems: [{ code: 'SND-01', nameEn: 'Sand', nameAr: null, categoryId: 'c-cement' }], autoCodes: false });
        const rowNumbers = new Set(rows.map((r) => r.row));
        if (!issues.every((i) => rowNumbers.has(i.row))) return false;
        const invalid = new Set(issues.filter(isError).map((i) => i.row));
        const valid = read.filter((r) => !invalid.has(r.parsed.row));
        seen.valid += valid.length;
        seen.invalid += invalid.size;
        // The plan is exactly the rows with no ERROR, in file order: none dropped, none rejected yet planned.
        expect(plan.items.map((i) => i.input.code)).toEqual(valid.map((r) => r.code));
        return true;
      }),
    );
    // Both outcomes were really generated, so neither half of the property held vacuously.
    expect(seen.valid).toBeGreaterThan(100);
    expect(seen.invalid).toBeGreaterThan(100);
  }, TIMEOUT_MS);

  it('MOVEMENTS: the full row rules never throw, and every row is accepted or has an ERROR, never both or neither', () => {
    const env: MovementRowEnv = {
      projectId: '11111111-1111-4111-8111-111111111111',
      date1904: false,
      today: '2026-08-21',
      timezone: 'Asia/Riyadh',
      defs: defsFor(CustomFieldEntity.MOVEMENT),
      lists: { BLOCK: [], FLOOR: ['G', '1'], ELEMENT: [] },
      itemByCode: new Map([
        ['CEM-001', { id: '22222222-2222-4222-8222-222222222222', code: 'CEM-001', active: true }],
        ['OLD-1', { id: '33333333-3333-4333-8333-333333333333', code: 'OLD-1', active: false }],
      ]),
      // `lockedItemIds` stays unset: at upload there is no lock, and a commit without one throws on purpose.
    };
    const seen = { valid: 0, invalid: 0 };
    holds(
      fc.property(fileOf('MOVEMENTS'), fc.boolean(), (rows, date1904) => {
        rows.forEach((parsed, index) => {
          const { issues, accepted } = judgeMovementRow(parsed, index, { ...env, date1904 });
          const hasError = issues.some(isError);
          expect({ row: parsed.row, accepted: accepted !== undefined, hasError }).toEqual({ row: parsed.row, accepted: !hasError, hasError });
          if (accepted) expect(accepted.row).toBe(parsed.row);
          expect(issues.every((i) => i.row === parsed.row)).toBe(true);
          if (hasError) seen.invalid++;
          else seen.valid++;
        });
      }),
    );
    expect(seen.valid).toBeGreaterThan(100);
    expect(seen.invalid).toBeGreaterThan(100);
  }, TIMEOUT_MS);
});
