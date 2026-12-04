import path from 'node:path';
import ExcelJS from 'exceljs';
import { bilingualHeader, EXAMPLE_MARKER, IMPORT_TEMPLATES, type ImportKindValue } from '@raseed/shared';

/**
 * Workbook reading for the pilot migration (HANDOVER section 14). Every cell is copied as the raw
 * exceljs value (a Date cell stays a Date cell, text stays text, a formula stays a formula), so the
 * template parser meets the real formats and reports them.
 */

export type Raw = ExcelJS.CellValue;
/** A template row keyed by column key, with the source sheet row it came from. */
export type SourcedRow = Record<string, Raw> & { sourceRow: number };

export const isBlank = (v: Raw): boolean => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

/** The cell's value as exceljs reads it; a shared formula becomes a plain formula so it survives the copy. */
export function raw(cell: ExcelJS.Cell): Raw {
  const v = cell.value;
  if (v !== null && typeof v === 'object' && !(v instanceof Date) && ('formula' in v || 'sharedFormula' in v)) {
    return { formula: cell.formula ?? 'NA()', result: cell.result } as ExcelJS.CellFormulaValue;
  }
  return v;
}

/** A raw value as report text: a Date cell as its stored day `YYYY-MM-DD`, a formula as `=…`, rich text as its text, blank as ''. */
export function show(v: Raw | undefined): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('formula' in v || 'sharedFormula' in v) return `=${(v as ExcelJS.CellFormulaValue).formula ?? ''}`;
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return String(v.text);
    if ('error' in v) return String(v.error);
    return JSON.stringify(v);
  }
  return String(v);
}

/** Row 1's headers, trimmed and lower-cased with spaces collapsed, to their column numbers (the first of a repeated header wins). */
export function headerColumns(ws: ExcelJS.Worksheet): Map<string, number> {
  const out = new Map<string, number>();
  ws.getRow(1).eachCell((cell, n) => {
    const key = show(cell.value).trim().replace(/\s+/g, ' ').toLowerCase();
    if (key !== '' && !out.has(key)) out.set(key, n);
  });
  return out;
}

export async function readBook(file: string): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  return wb;
}

export function sheetOf(wb: ExcelJS.Workbook, sheet: string, file: string): ExcelJS.Worksheet {
  const ws = wb.getWorksheet(sheet);
  if (!ws) throw new Error(`${path.basename(file)} has no sheet ${sheet}`);
  return ws;
}

export async function readSheet(file: string, sheet: string): Promise<ExcelJS.Worksheet> {
  return sheetOf(await readBook(file), sheet, file);
}

/** A template workbook (header and example row as the template writer makes them) holding `rows`, keyed by column key. */
export async function templateWorkbook(kind: ImportKindValue, rows: Record<string, Raw>[], created?: Date): Promise<Buffer> {
  const columns = IMPORT_TEMPLATES[kind].columns;
  const wb = new ExcelJS.Workbook();
  if (created) {
    wb.created = created;
    wb.modified = created;
  }
  const ws = wb.addWorksheet('data');
  ws.addRow(columns.map((c) => bilingualHeader(c)));
  ws.addRow([EXAMPLE_MARKER, ...columns.slice(1).map((c) => c.example)]);
  for (const r of rows) ws.addRow(columns.map((c) => r[c.key] ?? null));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Strips the bookkeeping `sourceRow` before the rows go into a template. */
export const cellsOf = (rows: SourcedRow[]): Record<string, Raw>[] => rows.map(({ sourceRow: _s, ...cells }) => cells);
