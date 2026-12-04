import type ExcelJS from 'exceljs';
import { parseImportDate } from '@raseed/shared';
import { columnLetter, toImportCell } from '../../src/imports/workbook/read-workbook';
import type { Change, SourceRef } from './convert';
import { isBlank, raw, show } from './read';

/**
 * The inter-site workbook (HANDOVER section 14, Ruling M7-e): side-by-side "FROM X TO Y" blocks,
 * read into a transfer register. Nothing is imported from it in M7.
 *
 * Layout, found rather than assumed: the header row is the first row holding both `NO` and `ITEM`;
 * each `NO` cell starts a block that runs to the next `NO`. The block's title is the first non-blank
 * cell over the block in the row above the header. Headers are matched by name: DATE, ITEM,
 * QUATITY (or QUANTITY), UNIT (or UNITE; some blocks have none), BAGE (or PAGE). A data row is one
 * with an item or a quantity. Dates are read as the import reads a date cell (a Date cell as stored,
 * text day first) and never filled down.
 */

export interface TransferBlock {
  /** The title as written. */
  title: string;
  from: string;
  to: string;
  /** The block's first column (its `NO`). */
  column: number;
}

export interface TransferRow {
  file: string;
  sheet: string;
  row: number;
  /** The block's title as written: with `row`, it identifies the register row (blocks sit side by side). */
  block: string;
  from: string;
  to: string;
  /** The day read, `YYYY-MM-DD`, or '' when blank or unreadable. */
  date: string;
  dateAsWritten: string;
  /** What the date cell holds: 'Date cell', 'text', 'number', 'formula' or 'blank'. */
  dateType: string;
  /** '' when read; else BLANK, INVALID_DATE or AMBIGUOUS_DATE. */
  dateIssue: string;
  item: string;
  quantity: string;
  unit: string;
  page: string;
}

const HEADER_ALIASES: Record<string, 'no' | 'date' | 'item' | 'qty' | 'unit' | 'page'> = {
  NO: 'no',
  DATE: 'date',
  ITEM: 'item',
  QUATITY: 'qty',
  QUANTITY: 'qty',
  UNIT: 'unit',
  UNITE: 'unit',
  BAGE: 'page',
  PAGE: 'page',
};

const DATE_TYPES = { d: 'Date cell', s: 'text', n: 'number', f: 'formula' } as const;
const collapse = (s: string) => s.trim().replace(/\s+/g, ' ');
/** A site's name: upper case, without spaces, so `MOON VALLEY` and `MOONVALLEY` are one site. */
export const siteName = (s: string) => s.toUpperCase().replace(/\s+/g, '');

/** `FROM X TO Y` (any spacing) into its two sites, or null. */
export function parseTitle(title: string): { from: string; to: string } | null {
  const m = /^FROM\s+(.+?)\s+TO\s+(.+)$/i.exec(collapse(title));
  return m ? { from: siteName(m[1]!), to: siteName(m[2]!) } : null;
}

function headerRowOf(ws: ExcelJS.Worksheet): number {
  for (let r = 1; r <= Math.min(ws.rowCount, 20); r++) {
    const texts: string[] = [];
    ws.getRow(r).eachCell((c) => texts.push(show(c.value).trim().toUpperCase()));
    if (texts.includes('NO') && texts.includes('ITEM')) return r;
  }
  throw new Error(`${ws.name}: no header row with NO and ITEM`);
}

/** The register, the blocks, and a `Change` per block whose title is not already in the `FROM X TO Y` form its sites are read as. */
export function parseTransfers(ws: ExcelJS.Worksheet, src: SourceRef): { blocks: TransferBlock[]; rows: TransferRow[]; changes: Change[] } {
  const headerRow = headerRowOf(ws);
  const header = ws.getRow(headerRow);
  const starts: number[] = [];
  header.eachCell((c, n) => {
    if (show(c.value).trim().toUpperCase() === 'NO') starts.push(n);
  });
  const lastColumn = Math.max(ws.columnCount, ...starts);
  const blocks: TransferBlock[] = [];
  const rows: TransferRow[] = [];
  const changes: Change[] = [];

  starts.forEach((start, b) => {
    const end = starts[b + 1] ?? lastColumn + 1;
    const columns: Partial<Record<'date' | 'item' | 'qty' | 'unit' | 'page', number>> = {};
    let title = '';
    let titleColumn = start;
    for (let c = start; c < end; c++) {
      const key = HEADER_ALIASES[show(header.getCell(c).value).trim().toUpperCase()];
      if (key && key !== 'no' && columns[key] === undefined) columns[key] = c;
      const above = show(ws.getRow(headerRow - 1).getCell(c).value);
      if (title === '' && above.trim() !== '') {
        title = above;
        titleColumn = c;
      }
    }
    const sites = parseTitle(title);
    if (!sites || columns.item === undefined || columns.qty === undefined) {
      throw new Error(`${ws.name}: the block at column ${start} has no "FROM X TO Y" title or no ITEM / QUATITY header`);
    }
    blocks.push({ title, ...sites, column: start });
    const tidy = `FROM ${sites.from} TO ${sites.to}`;
    if (tidy !== title) {
      changes.push({ ...src, row: headerRow - 1, column: columnLetter(titleColumn), field: 'transfer block', old: title, new: tidy, reason: 'Block title: spaces trimmed and site names written without spaces' });
    }

    for (let r = headerRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const at = (key: keyof typeof columns) => (columns[key] === undefined ? null : raw(row.getCell(columns[key]!)));
      if (isBlank(at('item')) && isBlank(at('qty'))) continue;
      const dateCell = columns.date === undefined ? null : toImportCell(row.getCell(columns.date));
      let date = '';
      let dateIssue = '';
      if (dateCell === null) dateIssue = 'BLANK';
      else {
        const d = parseImportDate(dateCell, { date1904: false });
        if (d.ok) date = d.day;
        else dateIssue = d.reason === 'AMBIGUOUS' ? 'AMBIGUOUS_DATE' : 'INVALID_DATE';
      }
      rows.push({
        ...src,
        row: r,
        block: title,
        ...sites,
        date,
        dateAsWritten: show(at('date')),
        dateType: dateCell === null ? 'blank' : DATE_TYPES[dateCell.t],
        dateIssue,
        item: show(at('item')),
        quantity: show(at('qty')),
        unit: show(at('unit')),
        page: show(at('page')),
      });
    }
  });
  return { blocks, rows, changes };
}

/** Upper-cased alphanumeric tokens. */
export function tokens(text: string): Set<string> {
  return new Set(text.toUpperCase().match(/[A-Z0-9]+/g) ?? []);
}

/** Plain Jaccard overlap of two token sets, 0 when either is empty. */
export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / (a.size + b.size - shared);
}

export interface DirectoryEntry {
  code: string;
  name: string;
}

/**
 * The directory item whose name's tokens (its code's, when the name is blank) overlap the free text
 * best. Ties go to the earlier item in the directory, so the proposal is the same on every run. Null
 * when nothing overlaps.
 */
export function bestMatch(text: string, directory: readonly DirectoryEntry[]): { code: string; name: string; score: number } | null {
  const want = tokens(text);
  let best: { code: string; name: string; score: number } | null = null;
  for (const d of directory) {
    const score = jaccard(want, tokens(d.name.trim() === '' ? d.code : d.name));
    if (score > 0 && (best === null || score > best.score)) best = { code: d.code, name: d.name, score };
  }
  return best;
}
