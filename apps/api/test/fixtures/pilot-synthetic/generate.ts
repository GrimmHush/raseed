import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import {
  CONSOLIDATED_FILE,
  CONSOLIDATED_LOG_SHEET,
  DIRECTORY_SHEET,
  INTERSITE_FILE,
  OSTREA_SITE_FILE,
  SITE_LOG_SHEET,
} from '../../../scripts/pilot/convert';

/**
 * A synthetic stand-in for the pilot customer's workbooks (M18 Task 0, D-163). The pilot pipeline
 * (`scripts/pilot/`) and its tests read three files from a source folder; this writes three files with the
 * same file names, sheet names, headers and layout quirks, filled with made-up data. No value comes from the
 * customer's workbooks: their structure was read, never their content. The originals are kept outside git.
 *
 * Deterministic: no clock, no randomness; the workbooks' created/modified stamps are fixed, so two runs give
 * the same cells (not the same bytes: the zip container is not promised to be byte-stable).
 *
 * The project names (OSTREA, SYMPHONY, PAVO) and the file names stay as `openPilot` hard-codes them. The
 * inter-site sites (ALDER, BIRCH, CEDAR, ELM GROVE, FIR) are invented.
 *
 * Every edge case the pipeline handles is here at least once; the numbers the tests assert are derived in the
 * comments next to each block of rows. Usage as a script:
 *   pnpm --filter @raseed/api exec tsx test/fixtures/pilot-synthetic/generate.ts <outDir>
 */

type Cell = ExcelJS.CellValue;

/** The fixture's fixed stamp: the workbooks claim this as created and modified. */
const STAMP = new Date(Date.UTC(2026, 6, 30, 8, 0, 0));
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
const formula = (f: string, result: number | string): ExcelJS.CellFormulaValue => ({ formula: f, result });

function book(): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'raseed synthetic pilot fixture';
  wb.created = STAMP;
  wb.modified = STAMP;
  return wb;
}

/** Writes `rows` from row 2 down, cell by cell (a `null` stays empty, a `[]` row stays blank). */
function fill(ws: ExcelJS.Worksheet, header: readonly Cell[], rows: readonly (readonly Cell[])[]): void {
  header.forEach((v, c) => {
    if (v !== null) ws.getRow(1).getCell(c + 1).value = v;
  });
  rows.forEach((r, i) => {
    const row = ws.getRow(i + 2);
    r.forEach((v, c) => {
      if (v !== null && v !== undefined) row.getCell(c + 1).value = v;
    });
  });
}

// ---------------------------------------------------------------------------------------------------------
// The directory (consolidated workbook, Master_Items_Directory). 30 rows with a code, 2 with cells but no code,
// 1 fully blank row (skipped silently).
//
// Codes: 2- and 3-letter prefixes, upper case, unique. 5 categories (5 NEW_CATEGORY warnings).
// Blank description AND blank unit on 5 items (REQUIRED nameEn and REQUIRED unit, 5 each; M7-b fills both).
// `-` in pcs/box on 28 items, in m²/box on 27, in critical qty on 25 (INVALID_NUMBER in the raw import;
// M7-b blanks them); a few are truly blank. Dimensions and notes hold `-` as text, which the import keeps.
// One placeholder name (`0000`). Nothing else errs: every item is kept (30).
// ---------------------------------------------------------------------------------------------------------

const D = '-';
/** code, category, description, unit, dimensions, pcs/box, m²/box, critical qty, notes */
const DIRECTORY_ROWS: Cell[][] = [
  ['TL-1', 'Tiles', 'Floor tile 60x60 grey', 'BOX', '60x60', 4, 1.44, 10, D],
  ['TL-2', 'Tiles', 'Wall tile 30x60 white', 'BOX', '30x60', 8, 1.44, D, D],
  ['TL-3', 'Tiles', 'Tile adhesive 20kg', 'BAG', D, D, D, 15, D],
  ['TL-4', 'Tiles', 'Tile grout ivory', 'BAG', D, D, D, D, D],
  ['TL-5', 'Tiles', null, null, D, D, D, D, D],
  ['TL-6', 'Tiles', 'Skirting tile 10x60', 'PCS', '10x60', D, D, null, D],
  ['PLB-1', 'Plumbing', 'PVC pipe 32mm', 'PCS', '6m', D, D, D, D],
  ['PLB-2', 'Plumbing', 'PVC elbow 32mm', 'PCS', D, D, D, D, D],
  ['PLB-3', 'Plumbing', 'Gate valve 25mm', 'PCS', D, D, D, D, 'brass'],
  ['PLB-4', 'Plumbing', null, null, D, D, D, D, D],
  ['PLB-5', 'Plumbing', 'Water tank 1000L', 'PCS', D, D, D, 1, D],
  ['PLB-6', 'Plumbing', 'Solvent cement 500ml', 'TIN', D, D, D, D, D],
  ['ELC-1', 'Electrical', 'Cable 2.5mm red', 'ROLL', '100m', D, D, D, D],
  ['ELC-2', 'Electrical', 'Cable 1.5mm black', 'ROLL', '100m', D, D, D, D],
  ['ELC-3', 'Electrical', 'Socket outlet double', 'PCS', D, D, D, null, D],
  ['ELC-4', 'Electrical', null, null, D, D, D, D, D],
  ['ELC-5', 'Electrical', 'Conduit 20mm', 'PCS', '3m', D, D, D, D],
  ['ELC-6', 'Electrical', 'Item 0000', 'PCS', D, D, D, D, D],
  ['TMB-1', 'Timber', 'Timber 2x4 cypress', 'PCS', '2x4', D, D, D, D],
  ['TMB-2', 'Timber', 'Plywood 18mm', 'SHEET', '8x4', D, null, D, D],
  ['TMB-3', 'Timber', null, null, D, D, D, D, D],
  ['TMB-4', 'Timber', 'Door frame hardwood', 'PCS', D, D, D, D, D],
  ['TMB-5', 'Timber', 'Flush door 900', 'PCS', D, D, D, D, D],
  ['HW-1', 'Hardware', 'Steel bar Y12', 'PCS', '12m', D, D, D, D],
  ['HW-2', 'Hardware', 'Steel bar Y10', 'PCS', '12m', D, D, D, D],
  ['HW-3', 'Hardware', 'Tie wire 1.6mm', 'ROLL', D, D, D, D, D],
  ['HW-4', 'Hardware', 'Cement 50kg', 'BAG', D, D, D, D, D],
  ['HW-5', 'Hardware', null, null, D, D, D, D, D],
  ['HW-6', 'Hardware', 'Nails 4 inch', 'KG', D, D, D, D, D],
  ['HW-7', 'Hardware', 'Door hinge 4 inch', 'PCS', D, D, D, D, D],
];
/** Rows with cells but no code (counted as skipped), and one fully blank row; placed among the coded rows. */
const NO_CODE_ROW: Cell[] = [null, null, null, null, D, D, D, D, D];

function directoryRows(): Cell[][] {
  const rows = DIRECTORY_ROWS.map((r) => [...r]);
  rows.splice(12, 0, [...NO_CODE_ROW]);
  rows.splice(20, 0, []);
  rows.push([...NO_CODE_ROW]);
  return rows;
}

// ---------------------------------------------------------------------------------------------------------
// The transactions logs. Columns by position (A6): A item code (blank header), B description and C unit
// (formulas, not read), D date, E project name, F block, G floor, H apartment, I element, J doc no, K qty in,
// L unit price, M total in value, N qty out, O item balance, P stock value, Q supervisor.
// ---------------------------------------------------------------------------------------------------------

const LOG_HEADER: Cell[] = [null, 'Description', 'Unit', 'Date', 'Project Name', 'Block / Villa', 'Floor', 'Apartment', 'Element', 'Doc No', 'Qty In', 'Unit Price', 'Total In Value', 'Qty Out', 'Item Balance', 'Current Stock Value', 'Supervisor'];

interface Line {
  code: Cell;
  date?: Cell;
  project?: Cell;
  block?: Cell;
  floor?: Cell;
  apartment?: Cell;
  element?: Cell;
  docNo?: Cell;
  qtyIn?: Cell;
  price?: Cell;
  qtyOut?: Cell;
  supervisor?: Cell;
}

function logRow(l: Line, n: number): Cell[] {
  const r: Cell[] = new Array<Cell>(17).fill(null);
  r[0] = l.code;
  // The lookups and running totals the customer's sheet carries; the converter never reads them.
  r[1] = formula(`IFERROR(VLOOKUP(A${n},Master_Items_Directory!A:C,3,FALSE),"")`, '');
  r[2] = formula(`IFERROR(VLOOKUP(A${n},Master_Items_Directory!A:D,4,FALSE),"")`, '');
  r[3] = l.date ?? null;
  r[4] = l.project ?? null;
  r[5] = l.block ?? null;
  r[6] = l.floor ?? null;
  r[7] = l.apartment ?? null;
  r[8] = l.element ?? null;
  r[9] = l.docNo ?? null;
  r[10] = l.qtyIn ?? null;
  r[11] = l.price ?? null;
  r[12] = typeof l.qtyIn === 'number' && typeof l.price === 'number' ? formula(`K${n}*L${n}`, l.qtyIn * l.price) : null;
  r[13] = l.qtyOut ?? null;
  r[14] = formula(`SUMIF(A$2:A${n},A${n},K$2:K${n})-SUMIF(A$2:A${n},A${n},N$2:N${n})`, 0);
  r[15] = formula(`O${n}*0`, 0);
  r[16] = l.supervisor ?? null;
  return r;
}

/** A row with no item code but the sheet's formulas (the site log's pre-filled tail): skipped by the converter. */
function formulaOnlyRow(n: number): Cell[] {
  return logRow({ code: null }, n);
}

/**
 * OSTREA, the site workbook's log. No project names (column E blank), dates are text with backslashes, as the
 * site sheet holds them. 30 source rows with a code, then 3 formula-only rows.
 *
 * Counts: 30 source rows; 10 receipts (rows with qty in), 20 issues (rows with qty out), 1 row with both and 1
 * with neither, so 31 template rows. Errors: INVALID_VALUE qty 2 (a receipt of 0, an issue of -2), REQUIRED
 * type + REQUIRED qty on the neither row, AMBIGUOUS_DATE 1 (`12\082026`): 4 rows excluded, 27 kept. Kept
 * receipts without a price: 6 (the receipt of 0 is excluded). Every receipt comes before the issues of its item
 * and each item receives more than it issues, so the kept rows never go negative (A6).
 */
const OSTREA_LINES: Line[] = [
  // Receipts, early July; four carry tags (NOT_FOR_TYPE on a RECEIPT), one carries a doc no (stored on a receipt).
  { code: 'TL-1', date: '1\\7\\26', qtyIn: 100, price: 950, docNo: 5001 },
  { code: 'TL-2', date: '1\\7\\26', qtyIn: 80, block: 3, element: 'Wall' },
  { code: 'PLB-1', date: '2\\7\\26', qtyIn: 60, price: 420 },
  { code: 'ELC-1', date: '2\\7\\26', qtyIn: 20, block: 'B', floor: 1 },
  { code: 'ELC-5', date: '3\\7\\26', qtyIn: 50 },
  { code: 'TMB-1', date: '3\\7\\26', qtyIn: 40, price: 310, element: 'Roof' },
  { code: 'HW-4', date: '04\\07\\26', qtyIn: 200 },
  { code: 'HW-1', date: '4\\7\\26', qtyIn: 90, block: 2, floor: 'G', element: 'Slab' },
  // A receipt of 0: the import refuses it (INVALID_VALUE qty); it holds nothing the issues need.
  { code: 'HW-3', date: '5\\7\\26', qtyIn: 0 },
  // A row with both quantities: a RECEIPT and an ISSUE row, RECEIPT first (on an item already in stock, so the
  // ledger cannot dip whatever order the day's two rows are replayed in).
  { code: 'TL-1', date: '5\\7\\26', qtyIn: 30, qtyOut: 10, docNo: 5002, element: 'floor' },
  // Issues, later in July; doc nos on issues (NOT_FOR_TYPE docNo ISSUE), tags as numbers and text.
  { code: 'TL-1', date: '10\\7\\26', qtyOut: 12, docNo: 7001, block: 1, floor: 0, element: 'Floor' },
  { code: 'TL-1', date: '11\\7\\26', qtyOut: 8, docNo: 7002, block: 1, floor: 1, apartment: 'A1', element: 'Floors' },
  { code: 'tl-2', date: '11\\7\\26', qtyOut: 20, docNo: 7003, block: 2, floor: 1, element: 'Wall' },
  { code: ' TL-2 ', date: '12\\7\\26', qtyOut: 15, docNo: 7004, block: 2, floor: 2, element: 'Walls' },
  { code: 'PLB-1', date: '12\\7\\26', qtyOut: 25, docNo: 7005, block: 'C', floor: 'G', element: 'Plumbing' },
  { code: 'PLB-1', date: '13\\7\\26', qtyOut: 10, docNo: 7006, block: 'C', floor: 1 },
  { code: 'ELC-1', date: '13\\7\\26', qtyOut: 5, docNo: 7007, block: 3, element: 'wiring' },
  { code: 'ELC-1', date: '14\\7\\26', qtyOut: 4, docNo: 7008, block: 3, element: 'Wiring' },
  { code: 'ELC-5', date: '14\\7\\26', qtyOut: 30, docNo: 7009, floor: 2, element: 'Wiring' },
  { code: 'TMB-1', date: '15\\7\\26', qtyOut: 16, docNo: 7010, block: 1, element: 'Roof' },
  { code: 'HW-4', date: '15\\7\\26', qtyOut: 120, docNo: 7011, block: 1, floor: 0, element: 'Slab' },
  { code: 'HW-4', date: '16\\7\\26', qtyOut: 40, block: 2, floor: 0, element: 'slab ' },
  { code: 'HW-1', date: '17\\7\\26', qtyOut: 45, docNo: 7012, block: 2, element: 'Column' },
  { code: 'HW-1', date: '18\\7\\26', qtyOut: 30, docNo: 7013, block: 2, element: 'Columns' },
  // An issue of -2: refused (INVALID_VALUE qty).
  { code: 'TL-3', date: '18\\7\\26', qtyOut: -2, docNo: 7014 },
  // A date in a shape the import does not read: digits only (AMBIGUOUS_DATE).
  { code: 'TL-3', date: '12\\082026', qtyOut: 5, docNo: 7015 },
  // A row with neither quantity: one row with a blank type (REQUIRED type and REQUIRED qty).
  { code: 'PLB-1', date: '19\\7\\26', docNo: 7016 },
  { code: 'TMB-1', date: '20\\7\\26', qtyOut: 4, docNo: 7017, apartment: 'B2', element: 'Door' },
  { code: 'TL-1', date: '21\\7\\26', qtyOut: 6, docNo: 7018, element: 'Floor' },
  { code: 'PLB-1', date: '22\\7\\26', qtyOut: 5, element: 'Plumbing' },
];

/**
 * The consolidated log: SYMPHONY's and PAVO's rows (filtered by Project Name), plus a few OSTREA rows that the
 * site workbook supersedes (Ruling M7-f: never read from here). One SYMPHONY row's project name has a trailing
 * space (the filter trims). Dates are Date cells and `/`- or `.`-separated text.
 *
 * SYMPHONY: 26 source rows (7 receipts, 19 issues, 1 with both, 1 with neither), 27 template rows. Rows with an
 * error: the neither row, a Date-cell floor, an unknown code, a blank date, 2 invalid dates, 2 ambiguous dates,
 * 2 future dates: 10 excluded, 17 kept, 3 of the kept receipts without a price (one priced with a space only).
 * HW-5 is issued and never received, and TL-1 issues more than it receives: negative history (D-042).
 * PAVO: 6 receipts, all kept, 3 without a price.
 */
const SYMPHONY = 'SYMPHONY';
const PAVO = 'PAVO';
const CONSOLIDATED_LINES: Line[] = [
  // --- SYMPHONY receipts (8) ---
  { code: 'TL-1', project: SYMPHONY, date: utc(2026, 7, 1), qtyIn: 60, price: 960 },
  // A Date cell whose day could be its month (3 July / 7 March): DATE_MAY_BE_SWAPPED.
  { code: 'TL-4', project: SYMPHONY, date: utc(2026, 7, 3), qtyIn: 40, price: 380, block: 'V1', floor: 1, apartment: 'A', element: 'Floor' },
  { code: 'PLB-2', project: SYMPHONY, date: '15/7/26', qtyIn: 100, price: ' ' },
  { code: 'HW-2', project: SYMPHONY, date: '16.7.26', qtyIn: 150, block: 'V2', apartment: 'B' },
  { code: 'HW-6', project: `${SYMPHONY} `, date: utc(2026, 7, 16), qtyIn: 25, price: 210 },
  { code: 'ELC-2', project: SYMPHONY, date: '17/07/2026', qtyIn: 10, docNo: 6001, apartment: 'C' },
  // A row with both quantities, and a whitespace-only supervisor.
  { code: 'TMB-2', project: SYMPHONY, date: '18/7/26', qtyIn: 20, price: 2400, qtyOut: 4, docNo: 6002, supervisor: ' ' },
  // Neither quantity (REQUIRED type, REQUIRED qty).
  { code: 'TMB-4', project: SYMPHONY, date: '18/7/26', price: 5000 },
  // --- SYMPHONY issues ---
  { code: 'TL-1', project: SYMPHONY, date: '20/7/26', qtyOut: 20, docNo: 8001, block: 'V1', floor: 1, apartment: 'A', element: 'Floor', supervisor: 'Supervisor One' },
  // Floor as a Date cell on an ISSUE: INVALID_VALUE floor.
  { code: 'TL-4', project: SYMPHONY, date: '21/7/26', qtyOut: 10, docNo: 8002, block: 'V1', floor: utc(2026, 1, 2), element: 'Floor' },
  { code: 'tl-4', project: SYMPHONY, date: utc(2026, 7, 22), qtyOut: 6, docNo: 8003, block: 'V1', floor: 2, element: 'Floor', supervisor: 'Supervisor Two' },
  { code: 'PLB-2', project: SYMPHONY, date: utc(2026, 8, 5), qtyOut: 30, docNo: 8004, block: 'V2', floor: 'G', element: 'Kitchen' },
  { code: 'HW-2', project: SYMPHONY, date: '23/7/26', qtyOut: 70, docNo: 8005, block: 'V2', floor: 0, element: 'Slab' },
  // HW-5 has no receipt in SYMPHONY: its ledger goes negative (D-042, NEGATIVE_BALANCE; acknowledged at commit).
  { code: 'HW-5', project: SYMPHONY, date: '24/7/26', qtyOut: 12, docNo: 8006, block: 'V3', element: 'Slab', supervisor: 'Supervisor One' },
  { code: 'HW-5', project: SYMPHONY, date: '25/7/26', qtyOut: 8, docNo: 8007, block: 'V3', element: 'slab' },
  // More issues than received: TL-1 60 in, 20 + 50 out.
  { code: 'TL-1', project: SYMPHONY, date: '26/7/26', qtyOut: 50, docNo: 8008, block: 'V1', floor: 2, element: 'Floors' },
  // An item code the directory does not hold: UNKNOWN_ITEM.
  { code: 'ZZ-99', project: SYMPHONY, date: '26/7/26', qtyOut: 3, docNo: 8009 },
  // A blank date: REQUIRED date.
  { code: 'HW-6', project: SYMPHONY, qtyOut: 5, docNo: 8010, block: 'V2' },
  // A text date with no digits: INVALID_DATE.
  { code: 'HW-6', project: SYMPHONY, date: 'TBA', qtyOut: 2, docNo: 8011 },
  // A text date with a day that does not exist: INVALID_DATE.
  { code: 'HW-6', project: SYMPHONY, date: '31/9/26', qtyOut: 1, docNo: 8012 },
  // Repeated separators and an extra part: AMBIGUOUS_DATE (2).
  { code: 'HW-2', project: SYMPHONY, date: '27/7//26', qtyOut: 4, docNo: 8013 },
  { code: 'HW-2', project: SYMPHONY, date: '27/7/8/26', qtyOut: 4, docNo: 8014 },
  // Date cells after the pinned "today" (2026-12-04): DATE_IN_FUTURE (2); the second could also be swapped.
  { code: 'PLB-2', project: SYMPHONY, date: utc(2026, 12, 8), qtyOut: 6, docNo: 8015, element: 'Kitchen' },
  { code: 'PLB-2', project: SYMPHONY, date: utc(2026, 12, 11), qtyOut: 6, docNo: 8016, element: 'Bathroom' },
  { code: 'ELC-2', project: SYMPHONY, date: '28.07.26', qtyOut: 3, docNo: 8017, element: 'Wiring' },
  // A Date cell on day = month: not a swap candidate.
  { code: 'ELC-2', project: SYMPHONY, date: utc(2026, 8, 8), qtyOut: 2, docNo: 8018, element: 'wiring' },
  // --- OSTREA rows in the consolidated log: superseded by the site workbook, never read. ---
  { code: 'TL-1', project: 'OSTREA', date: utc(2026, 7, 10), qtyOut: 12, docNo: 7001 },
  { code: 'PLB-1', project: 'OSTREA', date: utc(2026, 7, 12), qtyOut: 25, docNo: 7005 },
  // --- PAVO: receipts only, Date cells, supervisors on receipts (the import's NOT_FOR_TYPE warning;
  // no spec asserts it). ---
  { code: 'TL-6', project: PAVO, date: utc(2026, 6, 2), qtyIn: 40, price: 150, supervisor: 'Supervisor Three' },
  { code: 'PLB-3', project: PAVO, date: utc(2026, 6, 15), qtyIn: 12, docNo: 9001 },
  { code: 'ELC-3', project: PAVO, date: utc(2026, 6, 4), qtyIn: 30, price: 260, docNo: 9002, supervisor: 'Supervisor Three' },
  { code: 'TMB-5', project: PAVO, date: utc(2026, 6, 20), qtyIn: 6 },
  { code: 'HW-7', project: PAVO, date: utc(2026, 7, 7), qtyIn: 48, price: 90, supervisor: 'Supervisor Four' },
  { code: 'PLB-5', project: PAVO, date: utc(2026, 7, 9), qtyIn: 2, docNo: 9003 },
];

// ---------------------------------------------------------------------------------------------------------
// The inter-site workbook: side-by-side FROM X TO Y blocks on Sheet1. Row 1 holds dates as text over some
// blocks, row 2 the merged titles, row 3 the headers. Five blocks; sites ALDER, BIRCH, CEDAR, ELMGROVE, FIR.
// ---------------------------------------------------------------------------------------------------------

interface Block {
  /** The block's first column (its NO). */
  start: number;
  title: string;
  /** The title cell range is the header's DATE..last-but-one column, merged (as the customer's sheet has it). */
  headers: string[];
  rows: Cell[][];
}

const BLOCKS: Block[] = [
  // Already tidy: no Change. UNIT and BAGE.
  {
    start: 2,
    title: 'FROM ALDER TO BIRCH',
    headers: ['NO', 'DATE', 'ITEM', 'QUATITY', 'UNIT', 'BAGE'],
    rows: [
      [1, utc(2026, 5, 4), 'FLOOR TILE GREY', 20, 'BOX', 'A 12'],
      [2, '27/3/26', 'STEEL  y12', 50, 'PCS', 4],
      [3, null, 'SAND', 10, 'BAGS', 5],
      // A numbered row with nothing in it: not a transfer.
      [4],
    ],
  },
  // No UNIT column; a doubled space in the title (Change).
  {
    start: 9,
    title: 'FROM  BIRCH TO CEDAR',
    headers: ['NO', 'DATE', 'ITEM', 'QUATITY', 'BAGE'],
    rows: [
      [1, '2/4/26', 'PVC PIPE 32', 15, 6],
      [2, 'N/A', 'GARDEN FLOWERS', 3, 6],
      [3, utc(2026, 4, 9), 'TILE GLUE', 8, 'B 2'],
    ],
  },
  // UNITE and BAGE; two blank columns after it, one holding a stray cell (ignored).
  {
    start: 15,
    title: 'FROM CEDAR TO ELM GROVE',
    headers: ['NO', 'DATE', 'ITEM', 'QUATITY', 'UNITE', 'BAGE'],
    rows: [
      [1, '12/5//26', 'CONDUIT', 40, 'PCS', 7, null, 'see note'],
      [2, 45, 'CABLE RED', 2, 'ROLL', 7],
      [3, '9.5.26', 'SCAFFOLD CLAMPS', 60, '', 8],
    ],
  },
  // Title with a trailing space and a two-word site written as one (Change); UNIT and PAGE.
  {
    start: 24,
    title: 'FROM ELM GROVE TO FIR ',
    headers: ['NO', 'DATE', 'ITEM', 'QUATITY', 'UNIT', 'PAGE'],
    rows: [
      [1, '14/6/26', 'Timber 2x4', 25, 'PCS', 11],
      [2, utc(2026, 6, 16), 'door hinge', 24, 'PCS', 11],
      [3, '31/6/26', 'NAILS', 5, 'KG', 12],
    ],
  },
  // The two-word site already written without its space: tidy, no Change.
  {
    start: 31,
    title: 'FROM FIR TO ELMGROVE',
    headers: ['NO', 'DATE', 'ITEM', 'QUATITY', 'UNIT', 'PAGE'],
    rows: [
      [1, '1/7/26', 'FLOOR TILE GREY', 4, 'BOX', 3],
      [2, '2/7/26', 'TILE GROUT', 2, 'BAG', 3],
    ],
  },
];

const col = (n: number) => {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
};

function intersiteSheet(ws: ExcelJS.Worksheet): void {
  ws.getCell('C1').value = '30/07/2026';
  ws.getCell(`${col(26)}1`).value = '30/06/2026';
  for (const b of BLOCKS) {
    // The title is merged over DATE..(last header - 1), so every cell of the range reads the title.
    const from = b.start + 1;
    const to = b.start + b.headers.length - 2;
    ws.getCell(2, from).value = b.title;
    ws.mergeCells(2, from, 2, to);
    b.headers.forEach((h, i) => {
      ws.getCell(3, b.start + i).value = h;
    });
    b.rows.forEach((r, i) => {
      r.forEach((v, c) => {
        if (v !== null && v !== undefined) ws.getCell(4 + i, b.start + c).value = v;
      });
    });
  }
}

/** Writes the three synthetic pilot workbooks into `dir` (created if missing). */
export async function writePilotFixture(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });

  const consolidated = book();
  fill(consolidated.addWorksheet(DIRECTORY_SHEET), ['Item Code', 'Category', 'Description', 'Unit', 'Dimensions', 'Pcs / Box', 'M² / Box', 'Critical Quantity', 'Image / Notes'], directoryRows());
  fill(consolidated.addWorksheet(CONSOLIDATED_LOG_SHEET), LOG_HEADER, CONSOLIDATED_LINES.map((l, i) => logRow(l, i + 2)));
  await consolidated.xlsx.writeFile(path.join(dir, CONSOLIDATED_FILE));

  const site = book();
  const siteRows = OSTREA_LINES.map((l, i) => logRow(l, i + 2));
  for (let i = 0; i < 3; i++) siteRows.push(formulaOnlyRow(siteRows.length + 2));
  fill(site.addWorksheet(SITE_LOG_SHEET), LOG_HEADER, siteRows);
  await site.xlsx.writeFile(path.join(dir, OSTREA_SITE_FILE));

  const intersite = book();
  intersiteSheet(intersite.addWorksheet('Sheet1'));
  await intersite.xlsx.writeFile(path.join(dir, INTERSITE_FILE));
}

if (require.main === module) {
  const out = process.argv[2];
  if (!out) {
    // eslint-disable-next-line no-console
    console.error('usage: tsx test/fixtures/pilot-synthetic/generate.ts <outDir>');
    process.exit(2);
  }
  writePilotFixture(path.resolve(out)).then(
    // eslint-disable-next-line no-console
    () => console.log(`synthetic pilot workbooks written to ${path.resolve(out)}`),
    (e: unknown) => {
      // eslint-disable-next-line no-console
      console.error(e);
      process.exit(1);
    },
  );
}
