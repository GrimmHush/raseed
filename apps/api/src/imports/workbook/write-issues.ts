import ExcelJS from 'exceljs';
import {
  bilingualCustomHeader,
  bilingualHeader,
  EXAMPLE_MARKER,
  ISSUES_HEADER,
  type ImportCell,
  type ImportIssue,
  type ImportKindValue,
  type ImportTemplate,
  type LocaleValue,
} from '@raseed/shared';
import { ISSUE_SEVERITY_WORDS, issueWord } from '../import-labels';
import type { ParsedRow } from '../pipeline/types';
import { DATA_SHEET, type TemplateCustomDef } from './write-template';

/** Sheet 2: the file-level (row 0) findings, which have no row of their own. */
export const FILE_ISSUES_SHEET = 'file issues';

const FILE_ISSUES_HEAD = {
  en: { severity: 'Severity', issue: 'Issue', value: 'Value' },
  ar: { severity: 'الخطورة', issue: 'المشكلة', value: 'القيمة' },
} as const;

const GREY = 'FF808080';
const RED = 'FFC00000';

/** What the report needs of a stored job. `customDefs` are the company's active custom fields of the kind. */
export interface IssuesJob {
  /** The upload's date system: the written workbook uses it, so numeric date serials keep their day. */
  date1904?: boolean;
  kind: ImportKindValue;
  rows: readonly ParsedRow[];
  issues: readonly ImportIssue[];
  customDefs?: readonly TemplateCustomDef[];
}

/** `import-issues-items-2026-12-03.xlsx` */
export function issuesFileName(kind: ImportKindValue, companyDay: string): string {
  return `import-issues-${kind.toLowerCase().replace(/_/g, '-')}-${companyDay}.xlsx`;
}

/** A stored cell as an exceljs value: typed as the user typed it. A formula has no stored value: blank (A1). */
function cellValue(cell: ImportCell | undefined): ExcelJS.CellValue {
  if (!cell || cell.t === 'f') return null;
  if (cell.t === 'd') return new Date(`${cell.v}T00:00:00.000Z`);
  return cell.v;
}

/** One issue in words: "<column>: <message> (<detail>) "<value>"". */
function describe(issue: ImportIssue, locale: LocaleValue, columnLabel: (key: string) => string): string {
  const parts: string[] = [issueWord(issue.code, locale)];
  const d = issue.detail ?? {};
  const rtl = locale === 'ar';
  if (typeof d['firstRow'] === 'number') parts.push(rtl ? `(أول ظهور في الصف ${d['firstRow']})` : `(first seen on row ${d['firstRow']})`);
  if (d['balance'] !== undefined) parts.push(rtl ? `(الرصيد ${String(d['balance'])})` : `(balance ${String(d['balance'])})`);
  if (typeof d['type'] === 'string') parts.push(`(${d['type']})`);
  if (typeof d['ifSwapped'] === 'string') parts.push(rtl ? `(إن كان اليوم والشهر مقلوبين: ${d['ifSwapped']})` : `(if day and month were swapped: ${d['ifSwapped']})`);
  if (issue.value !== undefined && issue.value !== '') parts.push(`"${issue.value}"`);
  const col = issue.column ? `${columnLabel(issue.column)}: ` : '';
  return `${col}${parts.join(' ')}`;
}

/**
 * The issue report workbook. Sheet 1 `data` is the job's whole stored upload in the template's
 * format (the bilingual header, bold and frozen, custom fields as `"<ar> / <en> [<key>]"`), so it
 * re-uploads after fixing:
 * - every stored row is written back at its ORIGINAL sheet row number, so issue row numbers match
 *   and a re-upload reports the same rows; rows without issues are included;
 * - values keep their types: a date cell is a real date (UTC midnight), a number a number, text text;
 *   a formula cell has no stored value and is written blank, so the user pastes the value (its
 *   FORMULA_NOT_ALLOWED stays in the Issues cell);
 * - the standard example row sits on row 2 when no data row is there;
 * - a trailing `Issues / المشاكل` column lists each row's issues, one per line, errors first, in the
 *   downloader's language. The reader skips that header silently.
 * Row-0 (file-level) issues go to a separate second sheet `file issues`: the first worksheet is the
 * only one the reader reads, and no row of sheet 1 is left over to hold them.
 */
export async function writeIssuesWorkbook(job: IssuesJob, template: ImportTemplate, locale: LocaleValue): Promise<Buffer> {
  const rtl = locale === 'ar';
  const view = rtl ? { rightToLeft: true } : {};
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Raseed';
  if (job.date1904) wb.properties.date1904 = true;
  const ws = wb.addWorksheet(DATA_SHEET, { views: [{ state: 'frozen', ySplit: 1, ...view }] });

  // Custom columns: those the stored rows carry (a column the file lacked stays absent), in the company's order.
  const present = new Set(job.rows.flatMap((r) => Object.keys(r.custom ?? {})));
  const known = (job.customDefs ?? []).filter((d) => present.has(d.key));
  const knownKeys = new Set(known.map((d) => d.key));
  const customs = [...known, ...[...present].filter((k) => !knownKeys.has(k)).map((key) => ({ key, labelEn: '', labelAr: '' }))];

  const headers = [...template.columns.map((c) => bilingualHeader(c)), ...customs.map((d) => bilingualCustomHeader(d)), ISSUES_HEADER];
  const issuesCol = headers.length;
  ws.columns = headers.map((h, i) => {
    const c = template.columns[i];
    return {
      width: i === issuesCol - 1 ? 80 : Math.min(Math.max(h.length + 4, 14), 48),
      ...(c && c.type === 'text' ? { style: { numFmt: '@' } } : {}),
    };
  });
  const head = ws.getRow(1);
  head.values = headers;
  head.font = { bold: true };

  const label = (key: string): string => {
    const c = template.columns.find((x) => x.key === key);
    if (c) return rtl ? c.labelAr : c.labelEn;
    const d = customs.find((x) => x.key === key);
    return d ? (rtl ? d.labelAr : d.labelEn) || d.key : key;
  };

  const byRow = new Map<number, ImportIssue[]>();
  const fileLevel: ImportIssue[] = [];
  for (const issue of job.issues) {
    if (issue.row === 0) fileLevel.push(issue);
    else byRow.set(issue.row, [...(byRow.get(issue.row) ?? []), issue]);
  }

  if (!job.rows.some((r) => r.row === 2)) {
    const example = ws.getRow(2);
    example.getCell(1).value = EXAMPLE_MARKER;
    template.columns.slice(1).forEach((c, i) => {
      example.getCell(i + 2).value = c.example;
    });
    for (let i = 1; i <= headers.length - 1; i++) example.getCell(i).font = { italic: true, color: { argb: GREY } };
  }

  for (const r of job.rows) {
    const row = ws.getRow(r.row);
    template.columns.forEach((c, i) => {
      const cell = row.getCell(i + 1);
      cell.value = cellValue(r.cells[c.key]);
      if (cell.value instanceof Date) cell.numFmt = 'yyyy-mm-dd';
    });
    customs.forEach((d, i) => {
      const cell = row.getCell(template.columns.length + i + 1);
      cell.value = cellValue(r.custom?.[d.key]);
      if (cell.value instanceof Date) cell.numFmt = 'yyyy-mm-dd';
    });
    const issues = [...(byRow.get(r.row) ?? [])].sort((x, y) => Number(y.severity === 'ERROR') - Number(x.severity === 'ERROR'));
    if (issues.length > 0) {
      const cell = row.getCell(issuesCol);
      cell.value = issues.map((i) => `${ISSUE_SEVERITY_WORDS[i.severity][locale]} - ${describe(i, locale, label)}`).join('\n');
      cell.alignment = { wrapText: true, vertical: 'top' };
      cell.font = { color: { argb: issues.some((i) => i.severity === 'ERROR') ? RED : GREY } };
    }
  }

  if (fileLevel.length > 0) {
    const sheet = wb.addWorksheet(FILE_ISSUES_SHEET, { views: [{ state: 'frozen', ySplit: 1, ...view }] });
    const w = FILE_ISSUES_HEAD[locale];
    sheet.columns = [{ width: 12 }, { width: 70 }, { width: 30 }];
    sheet.addRow([w.severity, w.issue, w.value]).font = { bold: true };
    for (const i of fileLevel) {
      sheet.addRow([ISSUE_SEVERITY_WORDS[i.severity][locale], describe({ ...i, value: undefined }, locale, label), i.value ?? '']);
    }
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}
