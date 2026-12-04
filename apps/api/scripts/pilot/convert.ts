import path from 'node:path';
import type ExcelJS from 'exceljs';
import { cellsOf, isBlank, raw, readBook, sheetOf, show, templateWorkbook, type Raw, type SourcedRow } from './read';

export { cellsOf, templateWorkbook };

/**
 * The pilot workbooks (HANDOVER section 14) as import template rows (D-040).
 *
 * Reading copies every cell as the raw exceljs value (a Date cell stays a Date cell, text stays text,
 * a formula stays a formula), so the template parser meets the real formats and reports them. The
 * reader only chooses which source column feeds which template column, and which source rows are
 * rows at all:
 * - the directory: rows with an item code in column A (13 rows carry other cells but no code; they
 *   are counted in `skippedNoCode`, not imported);
 * - a transactions log: rows with an item code in column A, for the project asked for. The
 *   item-code header cell is blank in both pilot logs, so column A is read by position (A6).
 *   Qty In becomes a RECEIPT with the Unit Price; Qty Out becomes an ISSUE; a row with both becomes
 *   the two rows, RECEIPT first. Date, item code, Doc No, the tags and the Supervisor are copied onto
 *   every row made from a source row, as they stand: a value the row's type does not store is the
 *   import's NOT_FOR_TYPE warning to report, not the converter's to drop. A Unit Price with no Qty In
 *   rides on the ISSUE row for the same reason. A row with neither quantity becomes one row with a
 *   blank type, so the import reports it.
 *
 * The fills (Ruling M7-b) and the client's confirmed corrections (M7-c, M7-d) come after reading,
 * in `fillItems` and `fillMovements`, and each value they change is returned as a `Change`.
 */

export const CONSOLIDATED_FILE = '_MASTER_CONSOLIDATED_SYSTEM_FINANCI.xlsx';
export const OSTREA_SITE_FILE = '_Project_Site_O.xlsx';
export const INTERSITE_FILE = 'INTERSITE SHEETS UPDATE 30 JULY 2026.xlsx';
export const DIRECTORY_SHEET = 'Master_Items_Directory';
export const CONSOLIDATED_LOG_SHEET = 'Consolidated_Transactions_Log';
export const SITE_LOG_SHEET = 'Transactions_Log';
/** Ruling M7-b: the unit an item with a blank unit is given; the client must give the real one. */
export const UNIT_PLACEHOLDER = 'TBC';

/** A source sheet: the file's base name and the sheet name, the first two parts of a row's id. */
export interface SourceRef {
  file: string;
  sheet: string;
}

/** One value the script changed, row by row (section 14: reported, never a silent fix). */
export interface Change {
  file: string;
  sheet: string;
  row: number;
  /** The source column letter. */
  column: string;
  /** The template column key the value feeds. */
  field: string;
  old: string;
  new: string;
  reason: string;
}

/** Directory columns by position: Item Code, Category, Description, Unit, Dimensions, Pcs / Box, M² / Box, Critical Quantity, Image / Notes. */
const DIRECTORY_COLUMNS = ['code', 'category', 'nameEn', 'unit', 'dimensions', 'pcsPerBox', 'm2PerBox', 'minQty', 'notes'] as const;
const DIRECTORY_LETTER: Record<string, string> = Object.fromEntries(DIRECTORY_COLUMNS.map((k, i) => [k, String.fromCharCode(65 + i)]));

export interface DirectoryRows {
  /** One entry per source row with a code, in sheet order; `sourceRow` is the directory's row number. */
  rows: SourcedRow[];
  skippedNoCode: number;
}

export function directoryRows(ws: ExcelJS.Worksheet): DirectoryRows {
  const rows: SourcedRow[] = [];
  let skippedNoCode = 0;
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const cells = DIRECTORY_COLUMNS.map((_, i) => raw(row.getCell(i + 1)));
    if (cells.every(isBlank)) return;
    if (isBlank(cells[0]!)) {
      skippedNoCode++;
      return;
    }
    const out: SourcedRow = { sourceRow: n };
    DIRECTORY_COLUMNS.forEach((key, i) => {
      out[key] = cells[i]!;
    });
    rows.push(out);
  });
  return { rows, skippedNoCode };
}

/** Log columns by position (A6): A item code, D date, E project, F block, G floor, H apartment, I element, J doc no, K qty in, L unit price, N qty out, Q supervisor. */
const LOG = { itemCode: 1, date: 4, project: 5, block: 6, floor: 7, apartment: 8, element: 9, docNo: 10, qtyIn: 11, unitPrice: 12, qtyOut: 14, supervisor: 17 } as const;
const LOG_LETTER: Record<string, string> = Object.fromEntries(Object.entries(LOG).map(([k, n]) => [k, String.fromCharCode(64 + n)]));
const SHARED = ['date', 'itemCode', 'docNo', 'block', 'floor', 'apartment', 'element', 'supervisor'] as const;
const TAGS = ['block', 'floor', 'apartment', 'element'] as const;

export interface LogStats {
  sourceRows: number;
  receipts: number;
  issues: number;
  bothQty: number;
  neitherQty: number;
  receiptsWithoutPrice: number;
  /** Rows where the type does not store a filled column (the import's NOT_FOR_TYPE). */
  issueRowsWithDocNo: number;
  receiptRowsWithTags: number;
  receiptRowsWithSupervisor: number;
  issueRowsWithPrice: number;
}

export interface LogRows {
  /** Template rows keyed by column key, each with the source sheet row it came from. */
  rows: SourcedRow[];
  stats: LogStats;
}

/**
 * A transactions log as MOVEMENTS rows. `project` filters the consolidated log by its Project Name
 * column; the site workbook's log has no project names, so it is read whole (`project` null).
 */
export function logRows(ws: ExcelJS.Worksheet, project: string | null): LogRows {
  const rows: SourcedRow[] = [];
  const stats: LogStats = {
    sourceRows: 0, receipts: 0, issues: 0, bothQty: 0, neitherQty: 0, receiptsWithoutPrice: 0,
    issueRowsWithDocNo: 0, receiptRowsWithTags: 0, receiptRowsWithSupervisor: 0, issueRowsWithPrice: 0,
  };
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const get = (c: number) => raw(row.getCell(c));
    if (isBlank(get(LOG.itemCode))) return;
    if (project !== null && String(get(LOG.project) ?? '').trim() !== project) return;
    stats.sourceRows++;

    const shared: Record<string, Raw> = {};
    for (const key of SHARED) shared[key] = get(LOG[key]);
    const qtyIn = get(LOG.qtyIn);
    const qtyOut = get(LOG.qtyOut);
    const price = get(LOG.unitPrice);
    const hasTags = TAGS.some((k) => !isBlank(shared[k]!));

    if (!isBlank(qtyIn)) {
      rows.push({ sourceRow: n, ...shared, type: 'RECEIPT', qty: qtyIn, unitPrice: price });
      stats.receipts++;
      if (isBlank(price)) stats.receiptsWithoutPrice++;
      if (hasTags) stats.receiptRowsWithTags++;
      if (!isBlank(shared['supervisor']!)) stats.receiptRowsWithSupervisor++;
    }
    if (!isBlank(qtyOut)) {
      const issuePrice = isBlank(qtyIn) ? price : null;
      rows.push({ sourceRow: n, ...shared, type: 'ISSUE', qty: qtyOut, unitPrice: issuePrice });
      stats.issues++;
      if (!isBlank(shared['docNo']!)) stats.issueRowsWithDocNo++;
      if (!isBlank(issuePrice)) stats.issueRowsWithPrice++;
    }
    if (!isBlank(qtyIn) && !isBlank(qtyOut)) stats.bothQty++;
    if (isBlank(qtyIn) && isBlank(qtyOut)) {
      rows.push({ sourceRow: n, ...shared, type: null, qty: null, unitPrice: price });
      stats.neitherQty++;
    }
  });
  return { rows, stats };
}

export async function readDirectory(sourceDir: string): Promise<DirectoryRows> {
  const file = path.join(sourceDir, CONSOLIDATED_FILE);
  return directoryRows(sheetOf(await readBook(file), DIRECTORY_SHEET, file));
}

export async function readLog(sourceDir: string, source: 'OSTREA_SITE' | 'CONSOLIDATED', project: string | null): Promise<LogRows> {
  const file = path.join(sourceDir, source === 'OSTREA_SITE' ? OSTREA_SITE_FILE : CONSOLIDATED_FILE);
  return logRows(sheetOf(await readBook(file), source === 'OSTREA_SITE' ? SITE_LOG_SHEET : CONSOLIDATED_LOG_SHEET, file), project);
}

const isDash = (v: Raw) => typeof v === 'string' && v.trim() === '-';
/** The directory's optional number columns, where a `-` stands for "none". */
const DIRECTORY_NUMBERS = ['pcsPerBox', 'm2PerBox', 'minQty'] as const;

/**
 * Ruling M7-b's three mechanical fills on the directory, each listed: an empty name becomes the
 * code; an empty unit becomes `TBC`; a `-` in an optional number column becomes blank. Nothing else
 * is touched. Returns new rows; the input is not changed.
 */
export function fillItems(rows: readonly SourcedRow[], src: SourceRef): { rows: SourcedRow[]; changes: Change[] } {
  const changes: Change[] = [];
  const out = rows.map((r) => {
    const next: SourcedRow = { ...r };
    const change = (field: string, value: Raw, reason: string) => {
      changes.push({ ...src, row: r.sourceRow, column: DIRECTORY_LETTER[field]!, field, old: show(r[field]), new: show(value), reason });
      next[field] = value;
    };
    if (isBlank(r['nameEn'])) change('nameEn', r['code'] ?? null, 'Empty description: the item code is used as the name');
    if (isBlank(r['unit'])) change('unit', UNIT_PLACEHOLDER, 'Empty unit: placeholder TBC until the client gives the unit');
    for (const field of DIRECTORY_NUMBERS) if (isDash(r[field])) change(field, null, "'-' in an optional number column: left blank");
    return next;
  });
  return { rows: out, changes };
}

/** The client's confirmed corrections a log's rows take, keyed by source row (dates) or by the element as written. */
export interface LogCorrections {
  /** Source row number → confirmed day `YYYY-MM-DD` (date-corrections.xlsx, Ruling M7-c). */
  dates: ReadonlyMap<number, string>;
  /** Element as written → confirmed element (element-mapping.xlsx, Ruling M7-d). */
  elements: ReadonlyMap<string, string>;
}

/**
 * A log's template rows with Ruling M7-b's `-` fill on the unit price and the client's confirmed
 * corrections (M7-c dates, written as `YYYY-MM-DD` text so they are not read as a swapped Date cell
 * again; M7-d elements). Each change is listed once per source row and column, even when the source
 * row made two template rows. Returns new rows; the input is not changed.
 */
export function fillMovements(rows: readonly SourcedRow[], src: SourceRef, corrections: LogCorrections): { rows: SourcedRow[]; changes: Change[] } {
  const changes: Change[] = [];
  const listed = new Set<string>();
  const out = rows.map((r) => {
    const next: SourcedRow = { ...r };
    const change = (field: string, value: Raw, reason: string) => {
      const key = `${r.sourceRow}|${field}`;
      if (!listed.has(key)) {
        listed.add(key);
        changes.push({ ...src, row: r.sourceRow, column: LOG_LETTER[field]!, field, old: show(r[field]), new: show(value), reason });
      }
      next[field] = value;
    };
    if (isDash(r['unitPrice'])) change('unitPrice', null, "'-' in an optional number column: left blank");
    const day = corrections.dates.get(r.sourceRow);
    if (day !== undefined && show(r['date']) !== day) change('date', day, 'Date confirmed by the client (date-corrections.xlsx)');
    const element = r['element'];
    if (typeof element === 'string') {
      const confirmed = corrections.elements.get(element);
      if (confirmed !== undefined && confirmed !== element) change('element', confirmed, 'Element confirmed by the client (element-mapping.xlsx)');
    }
    return next;
  });
  return { rows: out, changes };
}
