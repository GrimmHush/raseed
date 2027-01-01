import ExcelJS from 'exceljs';
import type { CurrencyValue } from '@raseed/shared';
import { reportLabels } from './report-labels';
import type { PrintableReport } from './pdf/report.template';
import type { ReportColumn, ReportColumnKind } from './report.types';

/** D-033: the number format of each column kind. Text and date are handled apart. */
export const NUM_FMT: Record<Exclude<ReportColumnKind, 'text' | 'date' | 'datetime'>, string> = {
  qty: '#,##0.000',
  money: '#,##0.00',
  percent: '0.0"%"',
  int: '#,##0',
};
export const DATE_FMT = 'yyyy-mm-dd';
export const DATETIME_FMT = 'yyyy-mm-dd hh:mm';

const SHEET_NAME_MAX = 31;

/** Excel forbids `[]:*?/\` in a sheet name and caps it at 31 characters; names must also be unique. */
function sheetName(label: string, taken: Set<string>): string {
  const base = label.replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, SHEET_NAME_MAX) || 'Sheet';
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    const suffix = ` ${n}`;
    name = base.slice(0, SHEET_NAME_MAX - suffix.length) + suffix;
  }
  taken.add(name.toLowerCase());
  return name;
}

/** A cell's text without the invisible isolates that keep a PDF line in order: they would spoil a search or a filter of the sheet. */
const plain = (text: string): string => text.replace(/[\u2066-\u2069]/g, '');

/**
 * A cell value from the server's string. The Decimal string becomes a JS number here, at the display
 * boundary and nowhere else (D-033); a `YYYY-MM-DD` company day becomes a real date built in UTC so
 * Excel shows the same day in every timezone. Text is written as a string, never a formula.
 */
function cellValue(kind: ReportColumnKind, raw: string | null | undefined): ExcelJS.CellValue {
  if (raw === null || raw === undefined || raw === '') return null;
  if (kind === 'text') return plain(raw);
  if (kind === 'date') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : raw;
  }
  if (kind === 'datetime') {
    // A company-zone 'YYYY-MM-DD HH:mm' becomes a date-time built from its components in UTC: no zone shift.
    const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2}) ([0-9]{2}):([0-9]{2})$/.exec(raw);
    return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]))) : raw;
  }
  const n = Number(raw);
  return Number.isFinite(n) ? n : raw;
}

function format(cell: ExcelJS.Cell, kind: ReportColumnKind): void {
  if (kind === 'text') return;
  cell.numFmt = kind === 'date' ? DATE_FMT : kind === 'datetime' ? DATETIME_FMT : NUM_FMT[kind];
}

function writeSheet(
  wb: ExcelJS.Workbook,
  name: string,
  result: PrintableReport,
  rows: PrintableReport['rows'],
  withTotals: boolean,
  currency?: CurrencyValue,
): void {
  const rtl = result.locale === 'ar';
  const ws = wb.addWorksheet(name, {
    views: [{ state: 'frozen', ySplit: 1, ...(rtl ? { rightToLeft: true } : {}) }],
  });
  const cols: ReportColumn[] = result.columns;
  ws.columns = cols.map((c) => ({
    key: c.key,
    width: Math.max(12, Math.min(40, c.label.length + 4)),
  }));

  const header = ws.addRow(cols.map((c) => c.label));
  header.font = { bold: true };
  header.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };

  for (const r of rows) {
    const row = ws.addRow(cols.map((c) => cellValue(c.kind, r[c.key])));
    cols.forEach((c, i) => format(row.getCell(i + 1), c.kind));
    if (r.rowKind === 'SUBTOTAL') row.font = { bold: true };
  }
  const lastData = ws.rowCount;
  if (lastData >= 1) {
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(lastData, 1), column: cols.length } };
  }

  if (withTotals && result.totals) {
    const totals = result.totals;
    ws.addRow([]);
    const row = ws.addRow(cols.map((c) => cellValue(c.kind, totals[c.key])));
    cols.forEach((c, i) => format(row.getCell(i + 1), c.kind));
    const firstText = cols.findIndex((c) => c.kind === 'text' && totals[c.key] === undefined);
    if (firstText >= 0) row.getCell(firstText + 1).value = result.totalLabel ?? reportLabels(result.locale).words.total;
    row.font = { bold: true };
  }
  // The item card's item line (C28, D-131), below the data like the notes: the header row stays the column labels.
  if (withTotals && result.subtitle) {
    ws.addRow([]);
    ws.addRow([result.subtitle]).font = { bold: true };
  }
  if (withTotals && result.provisional) {
    ws.addRow([]);
    ws.addRow([reportLabels(result.locale).words.provisional]).font = { italic: true };
  }
  // Notes go last, below the data, so the frozen header and the autofilter range stay as they are.
  if (withTotals && result.notes?.length) {
    ws.addRow([]);
    for (const note of result.notes) ws.addRow([note]).font = { italic: true };
  }
  // M8 R7: the company currency, named below the data of every sheet (the header row stays the column labels).
  if (currency) {
    const labels = reportLabels(result.locale);
    ws.addRow([]);
    ws.addRow([`${labels.words.currency}: ${labels.currency[currency]}`]).font = { italic: true };
  }
}

/**
 * D-033: one sheet per section (one sheet for a report without sections), rendered unchanged from the
 * `ReportResult`, or the item card's `PrintableReport` (C28, D-131: its closing-balance label and its item line):
 * the renderer formats, never computes, filters or reorders. The end-of-report
 * material (totals, the provisional note, notes) goes on the LAST section's sheet only, as in the PDF
 * and on screen, so summing the workbook never counts the totals twice.
 */
export async function renderExcel(result: PrintableReport, ctx?: { currency: CurrencyValue }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Raseed Stock';
  wb.created = new Date(result.generatedAt);
  const taken = new Set<string>();
  if (result.sections?.length) {
    result.sections.forEach((s, i, all) => {
      writeSheet(
        wb,
        sheetName(s.label, taken),
        result,
        result.rows.filter((r) => r.section === s.key),
        i === all.length - 1,
        ctx?.currency,
      );
    });
  } else {
    writeSheet(wb, sheetName(result.title, taken), result, result.rows, true, ctx?.currency);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
