import path from 'node:path';
import ExcelJS from 'exceljs';
import { bilingualHeader, EXAMPLE_MARKER, IMPORT_TEMPLATES, type ImportKindValue } from '@raseed/shared';

/**
 * Test-only converter from the pilot workbooks (HANDOVER section 14) into the import templates
 * (D-040). M7's `apps/api/scripts/migrate-pilot.ts` will grow from it.
 *
 * Nothing is cleaned or guessed: every cell is copied as the raw exceljs value (a Date cell stays
 * a Date cell, text stays text, a formula stays a formula), so the template parser meets the real
 * formats and reports them. The converter only chooses which source column feeds which template
 * column, and which source rows are rows at all:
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
 */

export const PILOT_DIR = path.resolve(__dirname, '../../../../docs/source');
export const CONSOLIDATED = path.join(PILOT_DIR, '_MASTER_CONSOLIDATED_SYSTEM_FINANCI.xlsx');
export const OSTREA_SITE = path.join(PILOT_DIR, '_Project_Site_O.xlsx');

type Raw = ExcelJS.CellValue;

const isBlank = (v: Raw): boolean => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

/** The cell's value as exceljs reads it; a shared formula becomes a plain formula so it survives the copy. */
function raw(cell: ExcelJS.Cell): Raw {
  const v = cell.value;
  if (v !== null && typeof v === 'object' && !(v instanceof Date) && ('formula' in v || 'sharedFormula' in v)) {
    return { formula: cell.formula ?? 'NA()', result: cell.result } as ExcelJS.CellFormulaValue;
  }
  return v;
}

async function readSheet(file: string, sheet: string): Promise<ExcelJS.Worksheet> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.getWorksheet(sheet);
  if (!ws) throw new Error(`${path.basename(file)} has no sheet ${sheet}`);
  return ws;
}

/** A template workbook (header and example row as the template writer makes them) holding `rows`, keyed by column key. */
export async function templateWorkbook(kind: ImportKindValue, rows: Record<string, Raw>[]): Promise<Buffer> {
  const columns = IMPORT_TEMPLATES[kind].columns;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('data');
  ws.addRow(columns.map((c) => bilingualHeader(c)));
  ws.addRow([EXAMPLE_MARKER, ...columns.slice(1).map((c) => c.example)]);
  for (const r of rows) ws.addRow(columns.map((c) => r[c.key] ?? null));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Directory columns by position: Item Code, Category, Description, Unit, Dimensions, Pcs / Box, M² / Box, Critical Quantity, Image / Notes. */
const DIRECTORY_COLUMNS = ['code', 'category', 'nameEn', 'unit', 'dimensions', 'pcsPerBox', 'm2PerBox', 'minQty', 'notes'] as const;

export interface DirectoryRows {
  /** One entry per source row with a code, in sheet order; `sourceRow` is the directory's row number. */
  rows: (Record<string, Raw> & { sourceRow: number })[];
  skippedNoCode: number;
}

export async function readDirectory(): Promise<DirectoryRows> {
  const ws = await readSheet(CONSOLIDATED, 'Master_Items_Directory');
  const rows: DirectoryRows['rows'] = [];
  let skippedNoCode = 0;
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const cells = DIRECTORY_COLUMNS.map((_, i) => raw(row.getCell(i + 1)));
    if (cells.every(isBlank)) return;
    if (isBlank(cells[0]!)) {
      skippedNoCode++;
      return;
    }
    const out: DirectoryRows['rows'][number] = { sourceRow: n };
    DIRECTORY_COLUMNS.forEach((key, i) => {
      out[key] = cells[i]!;
    });
    rows.push(out);
  });
  return { rows, skippedNoCode };
}

/** Log columns by position (A6): A item code, D date, E project, F block, G floor, H apartment, I element, J doc no, K qty in, L unit price, N qty out, Q supervisor. */
const LOG = { itemCode: 1, date: 4, project: 5, block: 6, floor: 7, apartment: 8, element: 9, docNo: 10, qtyIn: 11, unitPrice: 12, qtyOut: 14, supervisor: 17 } as const;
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
  rows: (Record<string, Raw> & { sourceRow: number })[];
  stats: LogStats;
}

/**
 * A transactions log as MOVEMENTS rows. `project` filters the consolidated log by its Project Name
 * column; the site workbook's log has no project names, so it is read whole (`project` null).
 */
export async function readLog(source: 'OSTREA_SITE' | 'CONSOLIDATED', project: string | null): Promise<LogRows> {
  const ws = source === 'OSTREA_SITE' ? await readSheet(OSTREA_SITE, 'Transactions_Log') : await readSheet(CONSOLIDATED, 'Consolidated_Transactions_Log');
  const rows: LogRows['rows'] = [];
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

/** Strips the bookkeeping `sourceRow` before the rows go into a template. */
export const cellsOf = (rows: (Record<string, Raw> & { sourceRow: number })[]): Record<string, Raw>[] =>
  rows.map(({ sourceRow: _s, ...cells }) => cells);
