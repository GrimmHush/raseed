import ExcelJS from 'exceljs';
import { CONSOLIDATED_FILE, DIRECTORY_SHEET, OSTREA_SITE_FILE, SITE_LOG_SHEET } from './convert';
import type { PilotSheets } from './index';
import type { Raw } from './read';

/**
 * Small in-memory workbooks shaped like the pilot's, for the unit tests (`*.test.ts`). Test support
 * only; it imports nothing a test runner provides.
 */

/** A sheet with `headers` in row 1 and `rows` below (a `[]` row stays blank). */
export function sheet(name: string, headers: readonly Raw[], rows: readonly Raw[][]): ExcelJS.Worksheet {
  const ws = new ExcelJS.Workbook().addWorksheet(name);
  ws.addRow([...headers]);
  rows.forEach((r, i) => {
    const row = ws.getRow(i + 2);
    r.forEach((v, c) => {
      row.getCell(c + 1).value = v;
    });
  });
  return ws;
}

/** A directory row by position: code, category, description, unit, dimensions, pcs/box, m²/box, critical qty, notes. */
export function directory(rows: readonly Raw[][]): ExcelJS.Worksheet {
  return sheet(DIRECTORY_SHEET, ['Item Code', 'Category', 'Description', 'Unit', 'Dimensions', 'Pcs / Box', 'M² / Box', 'Critical Quantity', 'Image / Notes'], rows);
}

export interface LogLine {
  code: Raw;
  date?: Raw;
  element?: Raw;
  qtyIn?: Raw;
  price?: Raw;
  qtyOut?: Raw;
}

/** A transactions log (A6 positions: A code, D date, I element, K qty in, L unit price, N qty out). */
export function log(lines: readonly LogLine[]): ExcelJS.Worksheet {
  const rows = lines.map((l) => {
    const r: Raw[] = new Array(17).fill(null);
    r[0] = l.code;
    r[3] = l.date ?? null;
    r[8] = l.element ?? null;
    r[10] = l.qtyIn ?? null;
    r[11] = l.price ?? null;
    r[13] = l.qtyOut ?? null;
    return r;
  });
  return sheet(SITE_LOG_SHEET, ['', 'Description', 'Unit', 'Date', 'Project Name', 'Block/Villa', 'Floor', 'Apartment', 'Element', 'Doc No', 'Qty In', 'Unit Price', 'Total In Value', 'Qty Out', 'Item Balance', 'Current Stock Value', 'Supervisor'], rows);
}

export const LOG_REF = { file: OSTREA_SITE_FILE, sheet: SITE_LOG_SHEET };

/** The sheets `migrate` takes: one directory, one OSTREA log, and whatever else is given. */
export function pilotSheets(parts: { directory: ExcelJS.Worksheet; log: ExcelJS.Worksheet } & Partial<Omit<PilotSheets, 'directory' | 'logs'>>): PilotSheets {
  return {
    directory: { ref: { file: CONSOLIDATED_FILE, sheet: DIRECTORY_SHEET }, ws: parts.directory },
    logs: [{ project: 'OSTREA', sheet: { ref: LOG_REF, ws: parts.log }, filter: null }],
    intersite: parts.intersite ?? null,
    dateCorrections: parts.dateCorrections ?? null,
    elementMapping: parts.elementMapping ?? null,
    transferMapping: parts.transferMapping ?? null,
  };
}

/** Ruling T8-c's pinned "today". */
export const AS_OF = new Date('2026-12-04T09:00:00.000Z');
