import ExcelJS from 'exceljs';
import type { ImportIssue } from '@raseed/shared';
import type { Judged } from './judge';
import type { MigrationResult } from './index';
import { ELEMENT_HEADERS, TRANSFER_HEADERS, type ElementProposal, type TransferProposal } from './mappings';
import { isBlank, show } from './read';

/**
 * The data quality report (HANDOVER section 14) and the two mapping proposals, as workbooks. Every
 * value is written as text or a number (a day as `YYYY-MM-DD` text), so what the client reads is
 * what the script read. Sheet names are fixed: Task 3 and the client both rely on them.
 */

export const REPORT_SHEETS = [
  'Summary',
  'Changes',
  'Excluded rows',
  'Dates to confirm',
  'Missing prices',
  'Items needing details',
  'Element values',
  'Transfer register',
  'Refused mapping rows',
] as const;

/** A name the client must replace (HANDOVER: `KITCHEN COUNTERTOP SIZE 00000`). */
export const PLACEHOLDER_NAME = /0{4,}/;

type Cell = string | number;

function addSheet(wb: ExcelJS.Workbook, name: string, headers: readonly string[], rows: readonly Cell[][]): void {
  const ws = wb.addWorksheet(name);
  ws.addRow([...headers]).font = { bold: true };
  for (const r of rows) ws.addRow(r);
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.columns.forEach((col, i) => {
    const widest = Math.max(headers[i]?.length ?? 0, ...rows.slice(0, 500).map((r) => String(r[i] ?? '').length));
    col.width = Math.min(Math.max(widest + 2, 8), 60);
  });
}

const distinctRows = (judged: readonly Judged[], test: (j: Judged) => boolean) => new Set(judged.filter(test).map((j) => j.row.sourceRow)).size;
const hasIssue = (j: Judged, code: string, column?: string) => j.issues.some((i) => i.code === code && (column === undefined || i.column === column));
/** The client already answered this source row in date-corrections.xlsx (even if the answer is the stored date). */
const isConfirmed = (result: MigrationResult, l: { ref: { file: string; sheet: string } }, sourceRow: number) =>
  result.confirmedDates.has(`${l.ref.file}|${l.ref.sheet}|${sourceRow}`);
const receipts = (judged: readonly Judged[]) => judged.filter((j) => j.row['type'] === 'RECEIPT');

/** The Summary sheet's rows: one measure per row, one source per column (blank where it does not apply). */
export function summaryRows(result: MigrationResult): { headers: string[]; rows: Cell[][] } {
  const { items, logs, transfers } = result;
  const dir = items.read.rows;
  const headers = ['Measure', 'Items directory', ...logs.map((l) => l.project), 'Inter-site transfers'];
  const t = transfers?.rows ?? [];
  const row = (label: string, itemValue: Cell, logValue: (l: (typeof logs)[number]) => Cell, transferValue: Cell): Cell[] => [
    label,
    itemValue,
    ...logs.map(logValue),
    transferValue,
  ];
  const rows: Cell[][] = [
    row('Source file', items.ref.file, (l) => l.ref.file, transfers?.ref.file ?? ''),
    row('Sheet', items.ref.sheet, (l) => (l.ref.sheet), transfers?.ref.sheet ?? ''),
    row('Source rows read', dir.length, (l) => l.stats.sourceRows, t.length),
    row('Source rows skipped (no item code)', items.read.skippedNoCode, () => '', ''),
    row('Template rows', items.judged.length, (l) => l.judged.length, ''),
    row('Template rows kept', items.kept.length, (l) => l.kept.length, ''),
    row('Template rows excluded', items.judged.length - items.kept.length, (l) => l.judged.length - l.kept.length, ''),
    row('Source rows with a text date', '', (l) => distinctRows(l.judged, (j) => j.parsed.cells['date']?.t === 's'), t.filter((r) => r.dateType === 'text').length),
    row(
      'Source rows with an invalid date',
      '',
      (l) => distinctRows(l.judged, (j) => hasIssue(j, 'INVALID_DATE', 'date') || hasIssue(j, 'AMBIGUOUS_DATE', 'date')),
      t.filter((r) => r.dateIssue === 'INVALID_DATE' || r.dateIssue === 'AMBIGUOUS_DATE').length,
    ),
    row('Source rows with no date', '', (l) => distinctRows(l.judged, (j) => hasIssue(j, 'REQUIRED', 'date')), t.filter((r) => r.dateIssue === 'BLANK').length),
    row('Source rows with a future date', '', (l) => distinctRows(l.judged, (j) => hasIssue(j, 'DATE_IN_FUTURE')), ''),
    row('Dates to confirm (source rows)', '', (l) => distinctRows(l.judged, (j) => hasIssue(j, 'DATE_MAY_BE_SWAPPED', 'date') && !isConfirmed(result, l, j.row.sourceRow)), ''),
    row('Receipts priced', '', (l) => receipts(l.judged).filter((j) => !isBlank(j.row['unitPrice'])).length, ''),
    row('Receipts unpriced', '', (l) => receipts(l.judged).filter((j) => isBlank(j.row['unitPrice'])).length, ''),
    row('Kept receipts pending a price', '', (l) => l.kept.filter((r) => r['type'] === 'RECEIPT' && isBlank(r['unitPrice'])).length, ''),
    row('Items with an empty description', dir.filter((r) => isBlank(r['nameEn'])).length, () => '', ''),
    row('Items with an empty unit', dir.filter((r) => isBlank(r['unit'])).length, () => '', ''),
    row('Placeholder names', dir.filter((r) => PLACEHOLDER_NAME.test(show(r['nameEn']))).length, () => '', ''),
    row('Items with a critical quantity', dir.filter((r) => !isBlank(r['minQty']) && show(r['minQty']).trim() !== '-').length, () => '', ''),
    row('Changes listed', items.changes.length, (l) => l.changes.length, transfers?.changes.length ?? ''),
    row('Transfer blocks', '', () => '', transfers?.blocks.length ?? ''),
    row('Sites', '', () => '', transfers ? new Set(transfers.blocks.flatMap((b) => [b.from, b.to])).size : ''),
    row('Transfer rows with a confirmed code', '', () => '', t.filter((r) => r.code !== '').length),
  ];
  return { headers, rows };
}

const issueText = (i: ImportIssue) => i.value ?? '';

/** The quality report workbook. */
export async function reportWorkbook(result: MigrationResult, asOf: Date): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.created = asOf;
  wb.modified = asOf;
  const { items, logs, transfers } = result;

  const summary = summaryRows(result);
  addSheet(wb, 'Summary', summary.headers, summary.rows);

  addSheet(
    wb,
    'Changes',
    ['file', 'sheet', 'row', 'column', 'field', 'old value', 'new value', 'reason'],
    result.changes.map((c) => [c.file, c.sheet, c.row, c.column, c.field, c.old, c.new, c.reason]),
  );

  const sources = [{ project: 'ITEMS', ref: items.ref, judged: items.judged }, ...logs.map((l) => ({ project: l.project, ref: l.ref, judged: l.judged }))];
  addSheet(
    wb,
    'Excluded rows',
    ['file', 'sheet', 'row', 'project', 'template row type', 'item code', 'column', 'error code', 'value'],
    sources.flatMap((s) =>
      s.judged.flatMap((j) =>
        j.errors.map((e) => [s.ref.file, s.ref.sheet, j.row.sourceRow, s.project, show(j.row['type']), show(j.row['itemCode'] ?? j.row['code']), e.column ?? '', e.code, issueText(e)]),
      ),
    ),
  );

  const toConfirm: Cell[][] = [];
  for (const l of logs) {
    const bySource = new Map<number, { judged: Judged[]; asStored: string; ifSwapped: string }>();
    for (const j of l.judged) {
      const swapped = j.issues.find((i) => i.code === 'DATE_MAY_BE_SWAPPED' && i.column === 'date');
      if (!swapped || isConfirmed(result, l, j.row.sourceRow)) continue;
      const entry = bySource.get(j.row.sourceRow) ?? {
        judged: [],
        asStored: String(swapped.detail?.['asStored'] ?? ''),
        ifSwapped: String(swapped.detail?.['ifSwapped'] ?? ''),
      };
      entry.judged.push(j);
      bySource.set(j.row.sourceRow, entry);
    }
    for (const [row, e] of bySource) {
      const excluded = e.judged.some((j) => j.errors.length > 0) ? 'yes' : 'no';
      toConfirm.push([l.ref.file, l.ref.sheet, row, l.project, show(e.judged[0]!.row['itemCode']), e.asStored, e.ifSwapped, e.judged.length, excluded]);
    }
  }
  addSheet(wb, 'Dates to confirm', ['file', 'sheet', 'row', 'project', 'item code', 'as stored', 'if swapped', 'template rows', 'excluded', 'confirmed date'], toConfirm);

  addSheet(
    wb,
    'Missing prices',
    ['file', 'sheet', 'row', 'project', 'date', 'item code', 'quantity'],
    logs.flatMap((l) =>
      l.kept.filter((r) => r['type'] === 'RECEIPT' && isBlank(r['unitPrice'])).map((r) => [l.ref.file, l.ref.sheet, r.sourceRow, l.project, show(r['date']), show(r['itemCode']), show(r['qty'])]),
    ),
  );

  addSheet(
    wb,
    'Items needing details',
    ['file', 'sheet', 'row', 'code', 'category', 'description', 'unit', 'needs'],
    items.read.rows.flatMap((r) => {
      const needs: string[] = [];
      if (isBlank(r['nameEn'])) needs.push('description');
      else if (PLACEHOLDER_NAME.test(show(r['nameEn']))) needs.push('a real name (placeholder)');
      if (isBlank(r['unit'])) needs.push('unit');
      return needs.length === 0 ? [] : [[items.ref.file, items.ref.sheet, r.sourceRow, show(r['code']), show(r['category']), show(r['nameEn']), show(r['unit']), needs.join('; ')]];
    }),
  );

  addSheet(wb, 'Element values', ['element', 'count', 'proposed', 'confirmed (applied)'], result.elements.map((e) => [e.element, e.count, e.proposed, e.confirmed]));

  addSheet(
    wb,
    'Transfer register',
    ['file', 'sheet', 'row', 'block', 'from', 'to', 'date', 'date as written', 'date issue', 'item', 'quantity', 'unit', 'page', 'confirmed code'],
    (transfers?.rows ?? []).map((r) => [r.file, r.sheet, r.row, r.block, r.from, r.to, r.date, r.dateAsWritten, r.dateIssue, r.item, r.quantity, r.unit, r.page, r.code]),
  );

  addSheet(wb, 'Refused mapping rows', ['file', 'row', 'value', 'reason'], result.refused.map((r) => [r.file, r.row, r.value, r.reason]));

  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function elementProposalWorkbook(proposals: readonly ElementProposal[], asOf: Date): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.created = asOf;
  wb.modified = asOf;
  addSheet(wb, 'elements', ELEMENT_HEADERS, proposals.map((p) => [p.element, p.count, p.proposed, '']));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function transferProposalWorkbook(proposals: readonly TransferProposal[], asOf: Date): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.created = asOf;
  wb.modified = asOf;
  addSheet(wb, 'transfers', TRANSFER_HEADERS, proposals.map((p) => [p.text, p.count, p.code, p.name, p.score, '']));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
