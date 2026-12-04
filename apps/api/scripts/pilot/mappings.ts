import type ExcelJS from 'exceljs';
import { parseImportDate } from '@raseed/shared';
import { codeField } from '../../src/imports/pipeline/ledger-import';
import { toImportCell } from '../../src/imports/workbook/read-workbook';
import { headerColumns, show } from './read';
import { bestMatch, type DirectoryEntry } from './transfers';

/**
 * The two mapping proposals (Rulings M7-d, M7-e) and the client's confirmed files: element-mapping.xlsx,
 * transfer-mapping.xlsx and date-corrections.xlsx (M7-c). A confirmed file is edited by hand, so every
 * row is judged on its own (Review Focus 2): a blank row is skipped, a bad row is refused with a
 * listed reason, the good rows are applied, and nothing in a file makes the script fail.
 */

/** A confirmed-file row the script would not apply, and why. */
export interface Refusal {
  file: string;
  row: number;
  value: string;
  reason: string;
}

export const ELEMENT_MAPPING_FILE = 'element-mapping.xlsx';
export const TRANSFER_MAPPING_FILE = 'transfer-mapping.xlsx';
export const DATE_CORRECTIONS_FILE = 'date-corrections.xlsx';

/** The headers each proposal is written with, and the ones a confirmed file is read by (case and spacing ignored). */
export const ELEMENT_HEADERS = ['element', 'count', 'proposed', 'confirmed'] as const;
export const TRANSFER_HEADERS = ['free text', 'count', 'best match code', 'best match name', 'score', 'confirmed code'] as const;
export const DATE_CORRECTION_HEADERS = ['file', 'sheet', 'row', 'confirmed date'] as const;

export interface ElementProposal {
  element: string;
  count: number;
  proposed: string;
}

/**
 * Every distinct element as written, with its count and a proposed canonical form: trimmed,
 * lower-cased, and singular by dropping one trailing `s` when that singular is itself one of the
 * trimmed, lower-cased values. Sorted by the element as written, so every run lists the same.
 */
export function proposeElements(values: readonly string[]): ElementProposal[] {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  const lowered = new Set([...counts.keys()].map((v) => v.trim().toLowerCase()));
  return [...counts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([element, count]) => {
      const base = element.trim().toLowerCase();
      const singular = base.endsWith('s') ? base.slice(0, -1) : base;
      return { element, count, proposed: singular !== base && lowered.has(singular) ? singular : base };
    });
}

/** The free texts of the transfer register, each with its count and best directory match (Jaccard over tokens). */
export interface TransferProposal {
  text: string;
  count: number;
  code: string;
  name: string;
  score: number;
}

/** Each distinct free text (trimmed), sorted, with its best match; a text that overlaps nothing has a blank match and score 0. */
export function proposeTransfers(items: readonly string[], directory: readonly DirectoryEntry[]): TransferProposal[] {
  const counts = new Map<string, number>();
  for (const raw of items) {
    const text = raw.trim();
    if (text !== '') counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([text, count]) => {
      const m = bestMatch(text, directory);
      return { text, count, code: m?.code ?? '', name: m?.name ?? '', score: m ? Math.round(m.score * 1000) / 1000 : 0 };
    });
}

/** The columns a confirmed file must have, or a refusal of the whole file naming the missing ones. */
function columnsOf(ws: ExcelJS.Worksheet, file: string, wanted: readonly string[]): { cols: Map<string, number> } | { refusal: Refusal } {
  const cols = headerColumns(ws);
  const missing = wanted.filter((h) => !cols.has(h));
  if (missing.length > 0) return { refusal: { file, row: 1, value: missing.join(', '), reason: `The file has no column ${missing.map((m) => `"${m}"`).join(', ')}: nothing in it was applied` } };
  return { cols };
}

/** Each data row's text under `cols`, skipping rows that are blank in all of them. */
function eachRow(ws: ExcelJS.Worksheet, cols: number[], fn: (n: number, row: ExcelJS.Row) => void): void {
  for (let n = 2; n <= ws.rowCount; n++) {
    const row = ws.getRow(n);
    if (cols.every((c) => show(row.getCell(c).value).trim() === '')) continue;
    fn(n, row);
  }
}

/**
 * element-mapping.xlsx: `element` (as written in the logs, matched exactly) → `confirmed`. A row with
 * no confirmed value is not applied (not yet answered). Refused: an element not in the logs, a
 * repeated element (the first row stands), and an element with no text.
 */
export function readElementMapping(ws: ExcelJS.Worksheet, known: ReadonlySet<string>, file = ELEMENT_MAPPING_FILE): { map: Map<string, string>; refused: Refusal[] } {
  const map = new Map<string, string>();
  const refused: Refusal[] = [];
  const found = columnsOf(ws, file, ['element', 'confirmed']);
  if ('refusal' in found) return { map, refused: [found.refusal] };
  const e = found.cols.get('element')!;
  const c = found.cols.get('confirmed')!;
  const firstRow = new Map<string, number>();
  eachRow(ws, [e, c], (n, row) => {
    const element = show(row.getCell(e).value);
    const confirmed = show(row.getCell(c).value).trim();
    if (element.trim() === '') return refused.push({ file, row: n, value: confirmed, reason: 'No element on this row' });
    const first = firstRow.get(element);
    if (first !== undefined) return refused.push({ file, row: n, value: element, reason: `Element repeated: row ${first} stands` });
    firstRow.set(element, n);
    if (!known.has(element)) return refused.push({ file, row: n, value: element, reason: 'Element not found in the logs' });
    if (confirmed !== '') map.set(element, confirmed);
  });
  return { map, refused };
}

/**
 * transfer-mapping.xlsx: `free text` (trimmed) → `confirmed code`, under the catalog's code rule
 * (trimmed, upper case). Refused: a code not in the directory, a repeated free text (the first row
 * stands), a free text not in the register, and a row with a code but no free text. A row with no
 * code is not applied (not yet answered).
 */
export function readTransferMapping(
  ws: ExcelJS.Worksheet,
  opts: { codes: ReadonlySet<string>; texts: ReadonlySet<string> },
  file = TRANSFER_MAPPING_FILE,
): { map: Map<string, string>; refused: Refusal[] } {
  const map = new Map<string, string>();
  const refused: Refusal[] = [];
  const found = columnsOf(ws, file, ['free text', 'confirmed code']);
  if ('refusal' in found) return { map, refused: [found.refusal] };
  const t = found.cols.get('free text')!;
  const c = found.cols.get('confirmed code')!;
  const firstRow = new Map<string, number>();
  eachRow(ws, [t, c], (n, row) => {
    const text = show(row.getCell(t).value).trim();
    const typed = show(row.getCell(c).value).trim();
    if (text === '') return refused.push({ file, row: n, value: typed, reason: 'No free text on this row' });
    const first = firstRow.get(text);
    if (first !== undefined) return refused.push({ file, row: n, value: text, reason: `Free text repeated: row ${first} stands` });
    firstRow.set(text, n);
    if (!opts.texts.has(text)) return refused.push({ file, row: n, value: text, reason: 'Free text not found in the transfer register' });
    if (typed === '') return;
    const code = codeField.safeParse(typed);
    if (!code.success || !opts.codes.has(code.data)) return refused.push({ file, row: n, value: typed, reason: `Code ${typed} is not in the directory` });
    map.set(text, code.data);
  });
  return { map, refused };
}

/**
 * date-corrections.xlsx: a source row's id (`file`, `sheet`, `row`) → `confirmed date`, typed as a
 * date or as day-first text. Returns the corrections keyed `file|sheet|row`. Refused: a row id that
 * names no log row (`known`), a repeated row id (the first row stands), and a date that does not read.
 */
export function readDateCorrections(ws: ExcelJS.Worksheet, known: ReadonlySet<string>, file = DATE_CORRECTIONS_FILE): { map: Map<string, string>; refused: Refusal[] } {
  const map = new Map<string, string>();
  const refused: Refusal[] = [];
  const found = columnsOf(ws, file, DATE_CORRECTION_HEADERS);
  if ('refusal' in found) return { map, refused: [found.refusal] };
  const [f, s, r, d] = DATE_CORRECTION_HEADERS.map((h) => found.cols.get(h)!) as [number, number, number, number];
  const firstRow = new Map<string, number>();
  eachRow(ws, [f, s, r, d], (n, row) => {
    const id = `${show(row.getCell(f).value).trim()}|${show(row.getCell(s).value).trim()}|${show(row.getCell(r).value).trim()}`;
    const dateCell = toImportCell(row.getCell(d));
    if (dateCell === null) return;
    const first = firstRow.get(id);
    if (first !== undefined) return refused.push({ file, row: n, value: id, reason: `Row id repeated: row ${first} stands` });
    firstRow.set(id, n);
    if (!known.has(id)) return refused.push({ file, row: n, value: id, reason: 'No log row has this file, sheet and row' });
    const day = parseImportDate(dateCell, { date1904: false });
    if (!day.ok) return refused.push({ file, row: n, value: show(row.getCell(d).value), reason: 'The confirmed date does not read as a date (write it as a date, or day first: 10/8/2026)' });
    map.set(id, day.day);
  });
  return { map, refused };
}
