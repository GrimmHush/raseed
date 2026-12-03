import ExcelJS from 'exceljs';
import { bilingualCustomHeader, bilingualHeader, IMPORT_TEMPLATES, ISSUES_HEADER, parseImportDate, type ImportCell, type ImportIssue } from '@raseed/shared';
import type { ParsedRow } from '../pipeline/types';
import { loadWorkbook, readWorkbook } from './read-workbook';
import { FILE_ISSUES_SHEET, issuesFileName, writeIssuesWorkbook } from './write-issues';

const OB = IMPORT_TEMPLATES.OPENING_BALANCES;
const ITEMS = IMPORT_TEMPLATES.ITEMS;
const s = (v: string): ImportCell => ({ t: 's', v });
const n = (v: number): ImportCell => ({ t: 'n', v });
const d = (v: string): ImportCell => ({ t: 'd', v });

const obRow = (row: number, cells: Record<string, ImportCell>): ParsedRow => ({
  row,
  cells: Object.fromEntries(OB.columns.map((c) => [c.key, cells[c.key] ?? null])),
  custom: {},
});

// Mixed cell types on purpose: text, numbers, a real date, an ambiguous date as text, a formula.
const rows: ParsedRow[] = [
  obRow(3, { itemCode: s('CEM-001'), qty: n(12.5), unitCost: s('١٢٠٠'), date: d('2026-08-21') }),
  obRow(4, { itemCode: s('TIL-002'), qty: n(4), unitCost: n(30), date: s('1/2/3/4') }),
  obRow(5, { itemCode: s('001'), qty: { t: 'f' }, unitCost: n(5), date: null }),
];
const issues: ImportIssue[] = [
  { row: 4, column: 'date', code: 'AMBIGUOUS_DATE', severity: 'ERROR', value: '1/2/3/4' },
  { row: 5, column: 'qty', code: 'FORMULA_NOT_ALLOWED', severity: 'ERROR' },
  { row: 5, column: 'itemCode', code: 'DUPLICATE_IN_FILE', severity: 'WARNING', value: '001', detail: { firstRow: 3 } },
  { row: 0, column: null, code: 'UNKNOWN_COLUMN', severity: 'WARNING', value: 'Colour', detail: { column: 'F' } },
];

async function open(buf: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  return wb;
}

describe('writeIssuesWorkbook (Task 5)', () => {
  it('writes the template header, every stored row at its own sheet row, and the Issues cell in words with the value', async () => {
    const wb = await open(await writeIssuesWorkbook({ kind: 'OPENING_BALANCES', rows, issues }, OB, 'en'));
    const ws = wb.worksheets[0]!;
    expect(ws.name).toBe('data');
    const header = (ws.getRow(1).values as unknown[]).slice(1);
    expect(header).toEqual([...OB.columns.map((c) => bilingualHeader(c)), ISSUES_HEADER]);
    expect(ws.getRow(1).getCell(1).font?.bold).toBe(true);
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
    const issuesCol = OB.columns.length + 1;

    // Row 3 has no issues: still included, typed as stored. Row 2 holds the example row.
    expect(ws.getRow(3).getCell(1).value).toBe('CEM-001');
    expect(ws.getRow(3).getCell(2).value).toBe(12.5);
    expect(ws.getRow(3).getCell(4).value).toEqual(new Date('2026-08-21T00:00:00.000Z'));
    expect(ws.getRow(3).getCell(issuesCol).value).toBeNull();
    expect(String(ws.getRow(2).getCell(1).value)).toContain('EXAMPLE');

    const row4 = String(ws.getRow(4).getCell(issuesCol).value);
    expect(row4).toContain('Error');
    expect(row4).toContain('Ambiguous date');
    expect(row4).toContain('"1/2/3/4"');
    expect(row4).toContain('Date');

    // A formula has no stored value: blank cell, issue kept. Errors before warnings; text keeps leading zeros.
    expect(ws.getRow(5).getCell(1).value).toBe('001');
    expect(ws.getRow(5).getCell(2).value).toBeNull();
    const row5 = String(ws.getRow(5).getCell(issuesCol).value).split('\n');
    expect(row5).toHaveLength(2);
    expect(row5[0]).toContain('Formulas are not allowed');
    expect(row5[1]).toContain('Warning');
    expect(row5[1]).toContain('row 3');
  });

  it('writes the Arabic words for the Arabic locale, right-to-left, with the bilingual header', async () => {
    const wb = await open(await writeIssuesWorkbook({ kind: 'OPENING_BALANCES', rows, issues }, OB, 'ar'));
    const ws = wb.worksheets[0]!;
    expect(ws.views[0]).toMatchObject({ rightToLeft: true });
    expect(String(ws.getRow(1).getCell(OB.columns.length + 1).value)).toBe('Issues / المشاكل');
    const row4 = String(ws.getRow(4).getCell(OB.columns.length + 1).value);
    expect(row4).toContain('خطأ');
    expect(row4).toContain('تاريخ غير واضح');
    expect(row4).toContain('التاريخ');
  });

  it('puts file-level (row 0) issues on a second sheet, only when there are any', async () => {
    const wb = await open(await writeIssuesWorkbook({ kind: 'OPENING_BALANCES', rows, issues }, OB, 'en'));
    expect(wb.worksheets).toHaveLength(2);
    const sheet = wb.getWorksheet(FILE_ISSUES_SHEET)!;
    expect(sheet.getRow(2).values).toEqual([undefined, 'Warning', 'Column not recognised and ignored', 'Colour']);
    const none = await open(await writeIssuesWorkbook({ kind: 'OPENING_BALANCES', rows, issues: issues.filter((i) => i.row !== 0) }, OB, 'en'));
    expect(none.worksheets).toHaveLength(1);
  });

  it('re-uploading unchanged re-reads the same rows and the same issues (apart from the formula, written blank)', async () => {
    const buf = await writeIssuesWorkbook({ kind: 'OPENING_BALANCES', rows, issues }, OB, 'en');
    const out = await readWorkbook(buf, OB, []);
    expect(out.unknownColumns).toEqual([]);
    expect(out.issues).toEqual([]); // no UNKNOWN_COLUMN, no EXAMPLE_ROW_EDITED
    expect(out.rows.map((r) => r.row)).toEqual([3, 4, 5]);
    expect(out.rows[0]).toEqual(rows[0]);
    expect(out.rows[1]).toEqual(rows[1]);
    // The formula cell comes back blank: the user fills it in; its FORMULA_NOT_ALLOWED is in the Issues text.
    expect(out.rows[2]).toEqual({ ...rows[2], cells: { ...rows[2]!.cells, qty: null } });
  });

  it('writes custom columns the rows carry, in the company\'s order, and they re-read', async () => {
    const brand = { key: 'brand', labelEn: 'Brand', labelAr: 'العلامة' };
    const size = { key: 'size_mm', labelEn: 'Size', labelAr: '' };
    const itemRows: ParsedRow[] = [
      { row: 3, cells: { ...Object.fromEntries(ITEMS.columns.map((c) => [c.key, null])), code: s('A-1'), nameEn: s('One'), category: s('Cat'), unit: s('pcs') }, custom: { brand: s('Lafarge'), size_mm: n(50) } },
      { row: 4, cells: { ...Object.fromEntries(ITEMS.columns.map((c) => [c.key, null])), code: s('A-2'), nameEn: s('Two'), category: s('Cat'), unit: s('pcs') }, custom: { brand: null, size_mm: null } },
    ];
    const buf = await writeIssuesWorkbook({ kind: 'ITEMS', rows: itemRows, issues: [], customDefs: [size, brand, { key: 'unused', labelEn: 'U', labelAr: 'U' }] }, ITEMS, 'en');
    const ws = (await open(buf)).worksheets[0]!;
    const header = (ws.getRow(1).values as unknown[]).slice(1) as string[];
    expect(header.slice(ITEMS.columns.length)).toEqual([bilingualCustomHeader(size), bilingualCustomHeader(brand), ISSUES_HEADER]);
    const out = await readWorkbook(buf, ITEMS, [size, brand]);
    expect(out.issues).toEqual([]);
    expect(out.rows).toEqual(itemRows);
  });

  it('keeps the 1904 date system: a numeric date serial re-reads as the same serial and day', async () => {
    const serial = 44000; // a 1904-system serial; the same number means a different day in the 1900 system
    const job = { kind: 'OPENING_BALANCES' as const, date1904: true, rows: [obRow(3, { itemCode: s('A'), qty: n(1), unitCost: n(1), date: n(serial) })], issues: [] };
    const buf = await writeIssuesWorkbook(job, OB, 'en');
    const loaded = await loadWorkbook(buf);
    expect(loaded.date1904).toBe(true);
    const out = await readWorkbook(buf, OB, []);
    expect(out.date1904).toBe(true);
    expect(out.rows[0]!.cells['date']).toEqual(n(serial));
    expect(parseImportDate(out.rows[0]!.cells['date']!, { date1904: out.date1904 })).toEqual(parseImportDate(n(serial), { date1904: true }));
    const dflt = await loadWorkbook(await writeIssuesWorkbook({ ...job, date1904: false }, OB, 'en'));
    expect(dflt.date1904).toBe(false);
  });

  it('names both readings of a Date cell that may be swapped, in each language (Ruling T8-b)', async () => {
    const swapped: ImportIssue[] = [
      { row: 3, column: 'date', code: 'DATE_MAY_BE_SWAPPED', severity: 'WARNING', value: '2026-08-21', detail: { asStored: '2026-08-03', ifSwapped: '2026-03-08' } },
    ];
    const cellOf = async (locale: 'en' | 'ar') => {
      const wb = await open(await writeIssuesWorkbook({ kind: 'OPENING_BALANCES', rows, issues: swapped }, OB, locale));
      return String(wb.worksheets[0]!.getRow(3).getCell(OB.columns.length + 1).value);
    };
    expect(await cellOf('en')).toContain('could be swapped: check it (if day and month were swapped: 2026-03-08)');
    expect(await cellOf('ar')).toContain('(إن كان اليوم والشهر مقلوبين: 2026-03-08)');
  });

  it('names the file import-issues-<kind>-<company day>.xlsx', () => {
    expect(issuesFileName('ITEMS', '2026-12-03')).toBe('import-issues-items-2026-12-03.xlsx');
    expect(issuesFileName('OPENING_BALANCES', '2026-12-03')).toBe('import-issues-opening-balances-2026-12-03.xlsx');
  });
});
