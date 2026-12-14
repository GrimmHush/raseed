import { formatInt, formatMoney, formatQty, type CurrencyValue, type LocaleValue } from '@raseed/shared';
import { reportLabels } from '../report-labels';
import type { ReportColumn, ReportColumnKind, ReportResult } from '../report.types';
import { zonedStamp } from '../zoned-stamp';
import { FONT_STACK, fontFaceCss } from './fonts';

/**
 * What the PDF template prints: a `ReportResult` (D-030) without its id, so the item card can be
 * printed through the same template. `subtitle` and `totalLabel` are print-only captions (the card's
 * item, and "Closing balance" in place of "Total"); neither carries a figure. `companyWide` marks a
 * report that never takes a project (the audit log, Ruling M3b-R7): its header names no project.
 */
export type PrintableReport = Omit<ReportResult, 'id'> & { subtitle?: string; totalLabel?: string; companyWide?: boolean };

/** What the header needs beyond the report: who it is for and the zone its time is read in. */
export interface PrintContext {
  companyName: string;
  timezone: string;
  /** M8 R7: named in the header so a printed report says what its amounts are in. */
  currency: CurrencyValue;
}

/** D-033: landscape when the table has more than 6 columns. */
export function isLandscape(report: Pick<PrintableReport, 'columns'>): boolean {
  return report.columns.length > 6;
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
}

/** User text of unknown direction, isolated so a Latin code or name inside Arabic keeps its own order. */
const text = (value: string) => `<bdi>${escapeHtml(value)}</bdi>`;
/** A number or a date: always left to right, so a sign or a date keeps its place inside an Arabic line. */
const ltr = (value: string) => `<bdi dir="ltr">${escapeHtml(value)}</bdi>`;

const isNumeric = (kind: ReportColumnKind) => kind === 'qty' || kind === 'money' || kind === 'percent' || kind === 'int';

/**
 * One cell, formatted and never computed: Decimal strings go through the shared formatters (Western
 * digits and thousands separators in both languages, HANDOVER section 12), days and times print as
 * the server sent them.
 */
function cell(kind: ReportColumnKind, raw: string | null | undefined, locale: LocaleValue): string {
  if (raw === null || raw === undefined || raw === '') return '';
  switch (kind) {
    case 'text':
      return text(raw);
    case 'qty':
      return ltr(formatQty(raw, locale));
    case 'money':
      return ltr(formatMoney(raw, locale));
    case 'percent':
      return ltr(`${formatQty(raw, locale)}%`);
    case 'int':
      // eslint-disable-next-line no-restricted-syntax -- display boundary: a whole count handed to Intl, never summed (C1, D-118)
      return ltr(formatInt(Number(raw), locale));
    case 'date':
    case 'datetime':
      return ltr(raw);
  }
}

const cls = (c: ReportColumn) => (isNumeric(c.kind) ? ' class="num"' : '');

function table(report: PrintableReport, rows: PrintableReport['rows'], withTotals: boolean): string {
  const labels = reportLabels(report.locale);
  const head = report.columns.map((c) => `<th${cls(c)}>${escapeHtml(c.label)}</th>`).join('');
  const body = rows.map((r) => {
    const kind = r.rowKind === 'SUBTOTAL' ? ' class="subtotal"' : '';
    return `<tr${kind}>${report.columns.map((c) => `<td${cls(c)}>${cell(c.kind, r[c.key], report.locale)}</td>`).join('')}</tr>`;
  });
  if (rows.length === 0) {
    body.push(`<tr><td class="empty" colspan="${report.columns.length}">${escapeHtml(labels.words.noRows)}</td></tr>`);
  }
  if (withTotals && report.totals) {
    const totals = report.totals;
    // The label goes in the first text column the totals leave empty, as in the workbook.
    const labelAt = report.columns.findIndex((c) => c.kind === 'text' && totals[c.key] === undefined);
    const label = report.totalLabel ?? labels.words.total;
    const cells = report.columns.map((c, i) => `<td${cls(c)}>${i === labelAt ? escapeHtml(label) : cell(c.kind, totals[c.key], report.locale)}</td>`);
    body.push(`<tr class="total">${cells.join('')}</tr>`);
  }
  return `<table><thead><tr>${head}</tr></thead><tbody>${body.join('')}</tbody></table>`;
}

function filtersInWords(report: PrintableReport, ctx: PrintContext): string {
  const labels = reportLabels(report.locale);
  const f = report.filters;
  const parts = report.companyWide
    ? []
    : [`${escapeHtml(labels.columns.project)}: ${f.projectName === null ? escapeHtml(labels.words.allProjects) : text(f.projectName)}`];
  if (f.from) parts.push(`${escapeHtml(labels.columns.from)}: ${ltr(f.from)}`);
  if (f.to) parts.push(`${escapeHtml(labels.columns.to)}: ${ltr(f.to)}`);
  parts.push(`${escapeHtml(labels.words.generated)}: ${ltr(zonedStamp(new Date(report.generatedAt), ctx.timezone))}`);
  parts.push(`${escapeHtml(labels.words.currency)}: ${escapeHtml(labels.currency[ctx.currency])}`);
  return parts.map((p) => `<span>${p}</span>`).join('');
}

const STYLE = `
* { box-sizing: border-box; }
html { font-family: ${FONT_STACK}; font-size: 9pt; color: #111; }
body { margin: 0; }
header { margin-block-end: 8pt; }
.company { font-size: 10pt; font-weight: 700; }
h1 { font-size: 14pt; margin-block: 2pt; }
h2 { font-size: 11pt; margin-block: 10pt 4pt; }
.subtitle { font-size: 10pt; margin-block-end: 2pt; }
.filters span { margin-inline-end: 12pt; }
table { inline-size: 100%; border-collapse: collapse; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { border: 0.5pt solid #9a9a9a; padding: 2pt 4pt; text-align: start; vertical-align: top; }
th { background: #ececec; font-weight: 700; }
.num { text-align: end; white-space: nowrap; }
tr.subtotal td { font-weight: 700; background: #f5f5f5; }
tr.total td { font-weight: 700; border-block-start: 1.5pt solid #111; }
td.empty { text-align: center; color: #555; }
.note { font-style: italic; margin-block: 4pt; }
`;

/**
 * D-033: the self-contained HTML a report is printed from. The template formats only; every row,
 * total, flag and word is the `ReportResult`'s. Everything is escaped; names are isolated in
 * `<bdi>`. The page number "n / N" is Chromium's footer (BrowserPool).
 */
export function renderReportHtml(report: PrintableReport, ctx: PrintContext): string {
  const labels = reportLabels(report.locale);
  const dir = report.locale === 'ar' ? 'rtl' : 'ltr';
  const body = report.sections?.length
    ? report.sections
        .map(
          (s, i, all) =>
            `<h2>${escapeHtml(s.label)}</h2>${table(
              report,
              report.rows.filter((r) => r.section === s.key),
              i === all.length - 1,
            )}`,
        )
        .join('')
    : table(report, report.rows, true);
  const after = [
    ...(report.provisional ? [labels.words.provisional] : []),
    ...(report.notes ?? []),
  ].map((n) => `<p class="note">${escapeHtml(n)}</p>`);
  return `<!doctype html>
<html lang="${report.locale}" dir="${dir}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(report.title)}</title>
<style>
${fontFaceCss()}
${STYLE}
</style>
</head>
<body>
<header>
<div class="company">${text(ctx.companyName)}</div>
<h1>${escapeHtml(report.title)}</h1>
${report.subtitle ? `<div class="subtitle">${text(report.subtitle)}</div>` : ''}
<div class="filters">${filtersInWords(report, ctx)}</div>
</header>
${body}
${after.join('\n')}
</body>
</html>`;
}
