import { HttpStatus } from '@nestjs/common';
import ExcelJS from 'exceljs';
import {
  cleanCellText,
  ERROR_CODES,
  EXAMPLE_MARKER,
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_ROWS,
  IMPORT_TEMPLATE_VERSION,
  ImportIssueCode,
  ImportTooLargeReason,
  ISSUES_HEADER,
  matchHeader,
  TEMPLATE_VERSION_KEY,
  TEMPLATE_VERSION_SHEET,
  type ImportCell,
  type ImportCustomDef,
  type ImportIssue,
  type ImportTemplate,
} from '@raseed/shared';
import { DomainException } from '../../common/errors/domain.exception';
import { canonicalJson, sha256Hex } from '../canonical-json';
import type { ParsedRow } from '../pipeline/types';
import { checkZipLimits } from './zip-limits';

/**
 * Phase A of reading (A5): the first worksheet, loaded and normalised, with no knowledge of the
 * company. It needs no database, so the upload runs it before any transaction opens.
 */
export interface LoadedSheet {
  date1904: boolean;
  /** Row 1's texts by column, index 0 = column A. Blank headers are ''. */
  header: string[];
  /** Non-blank rows below the header, the example row included, in sheet order. */
  rows: { row: number; cells: ImportCell[] }[];
  /**
   * M17 (audit 11k): the text of the template-version cell, or null when the file has none (a template
   * written before M17, or a file made by hand). Absent counts as null.
   */
  templateVersion?: string | null;
}

/** Phase B: the sheet mapped onto a template and the company's custom fields. Pure. */
export interface ReadWorkbookResult {
  date1904: boolean;
  rows: ParsedRow[];
  /** Header texts the template does not know (a blank header with data under it is named by its column letter). */
  unknownColumns: string[];
  /** File-level warnings the reader alone can see: UNKNOWN_COLUMN and EXAMPLE_ROW_EDITED. */
  issues: ImportIssue[];
}

const unprocessable = (code: (typeof ERROR_CODES)[keyof typeof ERROR_CODES], details?: Record<string, unknown>) =>
  new DomainException(code, HttpStatus.UNPROCESSABLE_ENTITY, details);

const fileInvalid = () => unprocessable(ERROR_CODES.IMPORT_FILE_INVALID);

function text(raw: string): ImportCell {
  const v = cleanCellText(raw);
  return v === '' ? null : { t: 's', v };
}

/** "A", "B", ... "AA" for a 1-based column number. */
export function columnLetter(n: number): string {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

/**
 * One exceljs cell as an `ImportCell` (A1). Every value type has a deliberate mapping:
 * - a formula, plain or shared, is `{ t: 'f' }` whatever its cached result (D-040: never trusted);
 * - a Date-typed cell is its UTC calendar day: exceljs builds it from the serial in UTC, so the
 *   server's zone never shifts it (Review Focus 4);
 * - rich text is joined; a hyperlink is its text; a boolean is 'true'/'false' and an error value
 *   its text ('#N/A'), so the column's parser reports them rather than the reader dropping them;
 * - a merged cell other than the range's first is null: the value belongs to the first cell.
 */
export function toImportCell(cell: ExcelJS.Cell): ImportCell {
  const value = cell.value;
  switch (cell.type) {
    case ExcelJS.ValueType.Null:
    case ExcelJS.ValueType.Merge:
      return null;
    case ExcelJS.ValueType.Formula:
      return { t: 'f' };
    case ExcelJS.ValueType.Number:
      return Number.isFinite(value) ? { t: 'n', v: value as number } : text(String(value));
    case ExcelJS.ValueType.Date: {
      const d = value as Date;
      return Number.isNaN(d.getTime()) ? text(String(value)) : { t: 'd', v: d.toISOString().slice(0, 10) };
    }
    case ExcelJS.ValueType.String:
    case ExcelJS.ValueType.SharedString:
      return text(String(value));
    case ExcelJS.ValueType.RichText:
      return text((value as ExcelJS.CellRichTextValue).richText.map((r) => r.text).join(''));
    case ExcelJS.ValueType.Hyperlink: {
      const t = (value as ExcelJS.CellHyperlinkValue).text as unknown;
      if (t && typeof t === 'object' && 'richText' in t) return text((t as ExcelJS.CellRichTextValue).richText.map((r) => r.text).join(''));
      return text(String(t ?? ''));
    }
    case ExcelJS.ValueType.Boolean:
      return { t: 's', v: value ? 'true' : 'false' };
    case ExcelJS.ValueType.Error:
      return text(String((value as ExcelJS.CellErrorValue).error));
    default:
      // A value type exceljs adds later: its text, so the column's parser judges it.
      return text(cell.text ?? '');
  }
}

/** A header cell as plain text, whatever it holds. */
function headerText(cell: ExcelJS.Cell): string {
  const c = toImportCell(cell);
  if (c === null || c.t === 'f') return c === null ? '' : cleanCellText(cell.text ?? '');
  return String(c.v);
}

/**
 * The hidden `_raseed` sheet's version, as text: B1 beside the key in A1. Null when the sheet, the key or
 * the value is missing, so a file without one is read by its headers alone.
 */
function readTemplateVersion(wb: ExcelJS.Workbook): string | null {
  const ws = wb.getWorksheet(TEMPLATE_VERSION_SHEET);
  if (!ws || ws === wb.worksheets[0]) return null;
  if (headerText(ws.getCell('A1')) !== TEMPLATE_VERSION_KEY) return null;
  const version = headerText(ws.getCell('B1'));
  return version === '' ? null : version;
}

/** A row whose first cell is the template's example marker (D-040) is never data. */
function isExampleRow(cells: ImportCell[]): boolean {
  const first = cells[0];
  return first !== null && first !== undefined && first.t === 's' && first.v === EXAMPLE_MARKER;
}

/**
 * Phase A. Refuses a body that is not an xlsx (no `PK` zip magic, or exceljs cannot load it) with
 * IMPORT_FILE_INVALID, and more than IMPORT_MAX_ROWS non-blank data rows with IMPORT_TOO_LARGE
 * `{ rows, max }` (A2: formatted empty rows and the example row do not count).
 *
 * M14-j (D-112, closes A2's zip-expansion gap): before exceljs sees the buffer, `checkZipLimits`
 * inflates every entry counting the real bytes, and refuses with IMPORT_TOO_LARGE `{ reason, ... }`
 * past 50 MiB in all, an entry past 1 MiB at more than 100:1, or more than 10,000 entries. After the
 * load, any sheet wider than IMPORT_MAX_COLUMNS is IMPORT_TOO_LARGE `{ reason: 'COLUMNS', columns, max }`,
 * before the header and row loops that walk every column.
 */
export async function loadWorkbook(buffer: Buffer): Promise<LoadedSheet> {
  if (buffer.length < 4 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) throw fileInvalid();
  const limits = await checkZipLimits(buffer);
  if (!limits.ok) throw limits.kind === 'invalid' ? fileInvalid() : unprocessable(ERROR_CODES.IMPORT_TOO_LARGE, limits.details);
  const wb = new ExcelJS.Workbook();
  try {
    // exceljs types its input as its own `Buffer extends ArrayBuffer`; since TypeScript 5.7 a Node Buffer
    // (Uint8Array) no longer matches it, though exceljs reads one at runtime as it always has.
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw fileInvalid();
  }
  const ws = wb.worksheets[0];
  if (!ws) throw fileInvalid();
  for (const sheet of wb.worksheets) {
    const columns = sheet.columnCount;
    if (columns > IMPORT_MAX_COLUMNS) {
      throw unprocessable(ERROR_CODES.IMPORT_TOO_LARGE, { reason: ImportTooLargeReason.COLUMNS, columns, max: IMPORT_MAX_COLUMNS });
    }
  }

  const width = ws.columnCount;
  const header: string[] = [];
  const headerRow = ws.getRow(1);
  for (let c = 1; c <= width; c++) header.push(headerText(headerRow.getCell(c)));

  const rows: LoadedSheet['rows'] = [];
  let dataRows = 0;
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const cells: ImportCell[] = [];
    for (let c = 1; c <= width; c++) cells.push(toImportCell(row.getCell(c)));
    if (cells.every((cell) => cell === null)) return; // fully blank, or formatting only (A2)
    if (!isExampleRow(cells)) {
      dataRows++;
      if (dataRows > IMPORT_MAX_ROWS) return; // keep counting for the refusal's figure, stop keeping rows
    }
    rows.push({ row: rowNumber, cells });
  });
  if (dataRows > IMPORT_MAX_ROWS) throw unprocessable(ERROR_CODES.IMPORT_TOO_LARGE, { rows: dataRows, max: IMPORT_MAX_ROWS });

  return { date1904: Boolean(wb.properties.date1904), header, rows, templateVersion: readTemplateVersion(wb) };
}

/** The issue report's own `Issues / المشاكل` header, trimmed and case-insensitive like every header. */
function isIssuesHeader(h: string): boolean {
  return cleanCellText(h).replace(/\s+/g, ' ').toLowerCase() === ISSUES_HEADER.toLowerCase();
}

/**
 * A1 with Rulings F-8 and F-8b: the job's `rowsSha256`, from the loaded sheet, never from the mapped
 * rows, and never from anything the company defines. Per data row in sheet order (blank rows and the
 * example row skipped, row numbers left out), an object of the row's non-null cells keyed by built-in
 * template column key, the column identified with `matchHeader(h, template, [])`; the sha256 of the
 * canonical JSON of that array. So the header's shape does not count (language, the ` *` marker,
 * column order, an absent optional column), and a file hashes as its own issue report. Custom and
 * unknown columns are left out entirely, and so is the issue report's `Issues / المشاكل` column: a
 * custom field created between two uploads cannot change the hash, and two files that differ only in
 * custom or unknown cells count as the same import (D-039).
 */
export function sheetRowsSha256(sheet: LoadedSheet, template: ImportTemplate): string {
  const keyOf = sheet.header.map((h) => (isIssuesHeader(h) ? null : matchHeader(h, template, [])));
  const rows = sheet.rows
    .filter((r) => !isExampleRow(r.cells))
    .map((r) => {
      const out: Record<string, ImportCell> = {};
      keyOf.forEach((key, index) => {
        const cell = r.cells[index] ?? null;
        if (key !== null && cell !== null) out[key] = cell;
      });
      return out;
    });
  return sha256Hex(canonicalJson(rows));
}

/** The text a cell compares as against a template example value. */
function cellText(cell: ImportCell): string {
  if (cell === null) return '';
  if (cell.t === 'f') return '\u0000formula';
  return cleanCellText(String(cell.v));
}

/**
 * Phase B. Maps the header onto the template's columns and the company's custom fields
 * (`matchHeader`, A6), then each row onto `ParsedRow`.
 * - M17: a template-version cell other than the current one: IMPORT_TEMPLATE_MISMATCH `{ version, expected }`.
 * - A required column the header lacks: IMPORT_TEMPLATE_MISMATCH `{ missing }`, in template order.
 * - Two header cells naming one key, built-in or custom: IMPORT_TEMPLATE_MISMATCH `{ duplicate }`.
 * - A header it does not know, or a blank header with data under it: an UNKNOWN_COLUMN warning on
 *   row 0, and its cells are ignored.
 * - The example row is skipped; if its cells differ from the template's examples, an
 *   EXAMPLE_ROW_EDITED warning names the columns (A6): the user may have typed a real row there.
 */
export function mapSheet(sheet: LoadedSheet, template: ImportTemplate, customDefs: readonly ImportCustomDef[]): ReadWorkbookResult {
  // M17 (audit 11k): another version's file is refused before its headers are judged. No cell: accepted.
  if (sheet.templateVersion != null && sheet.templateVersion !== String(IMPORT_TEMPLATE_VERSION)) {
    throw unprocessable(ERROR_CODES.IMPORT_TEMPLATE_MISMATCH, { version: sheet.templateVersion, expected: IMPORT_TEMPLATE_VERSION });
  }
  // Column index -> where its cells go.
  const targets: ({ kind: 'cell' | 'custom'; key: string } | null)[] = [];
  const seen = new Set<string>();
  const duplicate: string[] = [];
  const unknown: { index: number; header: string }[] = [];

  sheet.header.forEach((h, index) => {
    // The issue report's trailing column is ours: skipped silently, never an UNKNOWN_COLUMN.
    if (isIssuesHeader(h)) {
      targets.push(null);
      return;
    }
    const key = matchHeader(h, template, customDefs);
    if (key === null) {
      targets.push(null);
      if (h !== '' || sheet.rows.some((r) => r.cells[index] !== null)) unknown.push({ index, header: h });
      return;
    }
    // matchHeader tries the built-in columns first, so a header that matches with no custom
    // definitions is a built-in column; otherwise it named a custom field (whose key may repeat one).
    const isCustom = matchHeader(h, template, []) === null;
    const id = `${isCustom ? 'custom' : 'cell'}:${key}`;
    if (seen.has(id)) {
      if (!duplicate.includes(key)) duplicate.push(key);
    }
    seen.add(id);
    targets.push({ kind: isCustom ? 'custom' : 'cell', key });
  });

  const missing = template.columns.filter((c) => c.required && !seen.has(`cell:${c.key}`)).map((c) => c.key);
  if (missing.length > 0 || duplicate.length > 0) {
    throw unprocessable(ERROR_CODES.IMPORT_TEMPLATE_MISMATCH, {
      ...(missing.length > 0 ? { missing } : {}),
      ...(duplicate.length > 0 ? { duplicate } : {}),
    });
  }

  const issues: ImportIssue[] = unknown.map((u) => ({
    row: 0,
    column: null,
    code: ImportIssueCode.UNKNOWN_COLUMN,
    severity: 'WARNING',
    value: u.header,
    detail: { column: columnLetter(u.index + 1) },
  }));

  const examples = new Map(template.columns.map((c) => [`cell:${c.key}`, c.example]));
  const rows: ParsedRow[] = [];
  for (const r of sheet.rows) {
    if (isExampleRow(r.cells)) {
      const edited: string[] = [];
      targets.forEach((t, index) => {
        if (t === null || index === 0) return;
        const expected = cleanCellText(examples.get(`${t.kind}:${t.key}`) ?? '');
        if (cellText(r.cells[index] ?? null) !== expected) edited.push(t.key);
      });
      if (edited.length > 0) {
        issues.push({ row: r.row, column: null, code: ImportIssueCode.EXAMPLE_ROW_EDITED, severity: 'WARNING', detail: { columns: edited } });
      }
      continue;
    }
    const cells: Record<string, ImportCell> = Object.fromEntries(template.columns.map((c) => [c.key, null]));
    // Only the custom columns the file has: an absent column is an absent key, not null. (`rowsSha256`
    // is hashed from the loaded sheet, `sheetRowsSha256`, so these mappings never change it.)
    const custom: Record<string, ImportCell> = {};
    targets.forEach((t, index) => {
      if (t === null) return;
      (t.kind === 'cell' ? cells : custom)[t.key] = r.cells[index] ?? null;
    });
    rows.push({ row: r.row, cells, custom });
  }

  return { date1904: sheet.date1904, rows, unknownColumns: unknown.map((u) => u.header || columnLetter(u.index + 1)), issues };
}

/** Both phases, for callers that already hold the company's custom definitions. */
export async function readWorkbook(
  buffer: Buffer,
  template: ImportTemplate,
  customDefs: readonly ImportCustomDef[],
): Promise<ReadWorkbookResult> {
  return mapSheet(await loadWorkbook(buffer), template, customDefs);
}
