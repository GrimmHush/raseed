import ExcelJS from 'exceljs';
import {
  bilingualCustomHeader,
  bilingualHeader,
  dayInZone,
  EXAMPLE_MARKER,
  ImportIssueCode,
  ISSUES_HEADER,
  type ImportCell,
  type ImportIssue,
  type ImportKindValue,
  type ImportTemplate,
  type LocaleValue,
  MOVEMENT_IMPORT_TYPE_LABELS,
  type MovementImportTypeValue,
  ownField,
} from '@raseed/shared';
import { ISSUE_SEVERITY_WORDS, issueWord } from '../import-labels';
import type { ParsedRow } from '../pipeline/types';
import { DATA_SHEET, type TemplateCustomDef } from './write-template';

/** Sheet 2: the findings with no stored row to sit on: file-level (row 0) ones and the edited example row's. */
export const FILE_ISSUES_SHEET = 'file issues';

const FILE_ISSUES_HEAD = {
  en: { severity: 'Severity', row: 'Row', issue: 'Issue', value: 'Value' },
  ar: { severity: 'الخطورة', row: 'الصف', issue: 'المشكلة', value: 'القيمة' },
} as const;

/** Sheet 2's Row cell for a row-0 finding, as the preview's Row column words it. */
const NO_ROW_WORDS = {
  file: { en: 'File', ar: 'الملف' },
  existingMovement: { en: 'Existing movement', ar: 'حركة موجودة' },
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
  /** The company's zone, for the day an earlier import was committed (ALREADY_IMPORTED). Default UTC. */
  timezone?: string;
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

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

/** A category candidate in the reader's language, the other name when that one is blank. */
function candidateName(c: unknown, locale: LocaleValue): string {
  const o = (c ?? {}) as { nameEn?: unknown; nameAr?: unknown };
  const [first, second] = locale === 'ar' ? [o.nameAr, o.nameEn] : [o.nameEn, o.nameAr];
  return str(first) ?? str(second) ?? '';
}

/**
 * An issue's detail in words, as the preview shows it (ImportPreview's `detailText`), so the report
 * and the screen say the same thing. Only the shapes the API is known to send.
 */
function detailWords(issue: ImportIssue, locale: LocaleValue, columnLabel: (key: string) => string, timezone: string): string[] {
  const d = issue.detail ?? {};
  const rtl = locale === 'ar';
  const list = (names: string[]) => names.join(rtl ? '، ' : ', ');
  const out: string[] = [];
  if (typeof d['firstRow'] === 'number') out.push(rtl ? `(أول ظهور في الصف ${d['firstRow']})` : `(first seen on row ${d['firstRow']})`);
  switch (issue.code) {
    case ImportIssueCode.DUPLICATE_NAME: {
      const code = str(d['itemCode']);
      if (code !== undefined) out.push(rtl ? `(اسم الصنف ${code})` : `(the name of item ${code})`);
      break;
    }
    case ImportIssueCode.NEGATIVE_BALANCE: {
      if (d['balance'] === undefined) break;
      const code = str(d['itemCode']) ?? '';
      const day = str(d['day']) ?? '';
      const balance = String(d['balance']);
      out.push(rtl ? `(رصيد ${code} يصبح ${balance} في ${day})` : `(${code} goes to ${balance} on ${day})`);
      break;
    }
    case ImportIssueCode.NOT_FOR_TYPE: {
      if (typeof d['type'] !== 'string') break;
      const labels = MOVEMENT_IMPORT_TYPE_LABELS[d['type'] as MovementImportTypeValue] as { en: string; ar: string } | undefined;
      out.push(`(${labels ? labels[locale] : d['type']})`);
      break;
    }
    case ImportIssueCode.INVALID_VALUE: {
      if (d['reason'] !== 'AMBIGUOUS_CATEGORY' || !Array.isArray(d['candidates'])) break;
      const names = list((d['candidates'] as unknown[]).map((c) => candidateName(c, locale)));
      out.push(rtl ? `(يطابق أكثر من فئة: ${names})` : `(matches more than one category: ${names})`);
      break;
    }
    case ImportIssueCode.ALREADY_IMPORTED: {
      const file = str(d['fileName']);
      const at = str(d['committedAt']);
      const day = at !== undefined && !Number.isNaN(new Date(at).getTime()) ? dayInZone(new Date(at), timezone) : undefined;
      const earlier = file !== undefined && day !== undefined ? `${file}${rtl ? '، ' : ', '}${day}` : str(d['jobId']);
      if (earlier !== undefined) out.push(rtl ? `(الاستيراد السابق: ${earlier})` : `(earlier import: ${earlier})`);
      break;
    }
    case ImportIssueCode.EXAMPLE_ROW_EDITED: {
      if (!Array.isArray(d['columns']) || d['columns'].length === 0) break;
      const names = list((d['columns'] as unknown[]).map((k) => columnLabel(String(k))));
      out.push(rtl ? `(الأعمدة المعدلة: ${names})` : `(edited columns: ${names})`);
      break;
    }
    case ImportIssueCode.DATE_MAY_BE_SWAPPED:
      if (typeof d['ifSwapped'] === 'string') {
        out.push(rtl ? `(إن كان اليوم والشهر مقلوبين: ${d['ifSwapped']})` : `(if day and month were swapped: ${d['ifSwapped']})`);
      }
      break;
    default:
      break;
  }
  return out;
}

/** One issue in words: "<column>: <message> (<detail>) "<value>"". */
function describe(issue: ImportIssue, locale: LocaleValue, columnLabel: (key: string) => string, timezone: string): string {
  const parts: string[] = [issueWord(issue.code, locale), ...detailWords(issue, locale, columnLabel, timezone)];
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
 * Row-0 (file-level) issues, and any issue whose row is not a stored row (EXAMPLE_ROW_EDITED on the
 * example row), go to a separate second sheet `file issues` with their row, errors first: the first
 * worksheet is the only one the reader reads, and no row of sheet 1 is left over to hold them. No
 * issue is dropped.
 */
export async function writeIssuesWorkbook(job: IssuesJob, template: ImportTemplate, locale: LocaleValue): Promise<Buffer> {
  const rtl = locale === 'ar';
  const view = rtl ? { rightToLeft: true } : {};
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Raseed Stock';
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

  const timezone = job.timezone ?? 'UTC';
  const storedRows = new Set(job.rows.map((r) => r.row));
  const byRow = new Map<number, ImportIssue[]>();
  const fileLevel: ImportIssue[] = [];
  for (const issue of job.issues) {
    if (storedRows.has(issue.row)) byRow.set(issue.row, [...(byRow.get(issue.row) ?? []), issue]);
    else fileLevel.push(issue);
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
      cell.value = cellValue(ownField(r.custom, d.key));
      if (cell.value instanceof Date) cell.numFmt = 'yyyy-mm-dd';
    });
    const issues = [...(byRow.get(r.row) ?? [])].sort((x, y) => Number(y.severity === 'ERROR') - Number(x.severity === 'ERROR'));
    if (issues.length > 0) {
      const cell = row.getCell(issuesCol);
      cell.value = issues.map((i) => `${ISSUE_SEVERITY_WORDS[i.severity][locale]} - ${describe(i, locale, label, timezone)}`).join('\n');
      cell.alignment = { wrapText: true, vertical: 'top' };
      cell.font = { color: { argb: issues.some((i) => i.severity === 'ERROR') ? RED : GREY } };
    }
  }

  if (fileLevel.length > 0) {
    const sheet = wb.addWorksheet(FILE_ISSUES_SHEET, { views: [{ state: 'frozen', ySplit: 1, ...view }] });
    const w = FILE_ISSUES_HEAD[locale];
    sheet.columns = [{ width: 12 }, { width: 18 }, { width: 70 }, { width: 30 }];
    sheet.addRow([w.severity, w.row, w.issue, w.value]).font = { bold: true };
    const rowCell = (i: ImportIssue): number | string =>
      i.row > 0 ? i.row : NO_ROW_WORDS[i.detail?.['movementId'] ? 'existingMovement' : 'file'][locale];
    const ordered = [...fileLevel].sort((x, y) => Number(y.severity === 'ERROR') - Number(x.severity === 'ERROR') || x.row - y.row);
    for (const i of ordered) {
      sheet.addRow([ISSUE_SEVERITY_WORDS[i.severity][locale], rowCell(i), describe({ ...i, value: undefined }, locale, label, timezone), i.value ?? '']);
    }
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}
