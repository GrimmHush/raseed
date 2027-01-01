import type { ZodError } from 'zod';
import {
  CustomFieldType,
  dec,
  ImportIssueCode,
  parseImportBool,
  parseImportDate,
  parseImportDecimal,
  type FieldDefinitionDto,
  type ImportCell,
  type ImportColumn,
  type ImportIssue,
  type ImportIssueCodeValue,
} from '@raseed/shared';
import { validateCustomFields } from '../../custom-fields/validate-custom-fields';
import type { ParsedRow } from './types';

/**
 * Shared cell and schema helpers for the import pipelines (D-041). The template parsing the import
 * adds lives here; everything a field means is left to the existing create schema (Global
 * Constraints, "one rule per field"), whose refusals `zodIssues` turns into row issues.
 */

/** What a template column's cell becomes before it enters a create schema. */
export type CellValue = string | number | boolean;

export type CellRead = { ok: true; value: CellValue | undefined } | { ok: false; issue: ImportIssue };

/** A cell as the user typed it, for an issue's `value`. */
export function cellText(cell: ImportCell): string | undefined {
  if (cell === null) return undefined;
  switch (cell.t) {
    case 's':
      return cell.v;
    case 'n':
      return numberText(cell.v);
    case 'd':
      return cell.v;
    default:
      return undefined;
  }
}

/** A number cell as plain decimal text: 15 significant digits (A6), no exponent, no float noise. */
export function numberText(v: number): string {
  if (!Number.isFinite(v)) return String(v);
  const d = dec(v.toPrecision(15));
  return d.isZero() ? '0' : d.toFixed();
}

export function issue(
  row: number,
  column: string | null,
  code: ImportIssueCodeValue,
  extra: { value?: string; detail?: Record<string, unknown>; severity?: 'ERROR' | 'WARNING' } = {},
): ImportIssue {
  const out: ImportIssue = { row, column, code, severity: extra.severity ?? 'ERROR' };
  if (extra.value !== undefined) out.value = extra.value;
  if (extra.detail !== undefined) out.detail = extra.detail;
  return out;
}

const charLength = (s: string) => Array.from(s).length;

/** Nothing typed: no cell, or only spaces. */
export function isBlankCell(cell: ImportCell | undefined): boolean {
  return cell == null || (cell.t === 's' && cell.v.trim() === '');
}

/**
 * One template cell into the value its create schema expects, or an issue. `undefined` means blank.
 * - Any column: a formula is FORMULA_NOT_ALLOWED; blank on a required column is REQUIRED.
 * - text: text as typed; a number cell is its plain decimal text (a code typed as 1001); a Date cell
 *   is INVALID_VALUE, never a guessed spelling of the day. Longer than `max` is TOO_LONG.
 * - decimal / int: `parseImportDecimal` with the column's places (0 for int), else INVALID_NUMBER.
 *   int returns a number, decimal a canonical string. Sign and range are the schema's.
 * - bool: `parseImportBool`, else INVALID_VALUE.
 * - date: `parseImportDate`, INVALID_DATE or AMBIGUOUS_DATE; a `YYYY-MM-DD` string.
 * - enum: the text as typed; matching it is the pipeline's (labels differ per kind).
 */
export function readCell(row: number, column: ImportColumn, cell: ImportCell, opts: { date1904: boolean }): CellRead {
  const fail = (code: ImportIssueCodeValue, detail?: Record<string, unknown>): CellRead => ({
    ok: false,
    issue: issue(row, column.key, code, { value: cellText(cell), detail }),
  });
  if (cell !== null && cell.t === 'f') return fail(ImportIssueCode.FORMULA_NOT_ALLOWED);
  if (cell === null || isBlankCell(cell)) {
    // A blank bool is false (D-040), which the schemas' defaults already mean.
    return column.required ? fail(ImportIssueCode.REQUIRED) : { ok: true, value: undefined };
  }
  switch (column.type) {
    case 'text':
    case 'enum': {
      if (cell.t === 'd') return fail(ImportIssueCode.INVALID_VALUE, { expected: 'text' });
      const text = cell.t === 'n' ? numberText(cell.v) : (cell as { v: string }).v.trim();
      if (column.max !== undefined && charLength(text) > column.max) return fail(ImportIssueCode.TOO_LONG, { max: column.max });
      return { ok: true, value: text };
    }
    case 'decimal':
    case 'int': {
      const parsed = parseImportDecimal(cell, column.type === 'int' ? 0 : (column.dp ?? 0));
      if (!parsed.ok) return fail(ImportIssueCode.INVALID_NUMBER, column.type === 'decimal' ? { dp: column.dp } : { integer: true });
      return { ok: true, value: column.type === 'int' ? Number(parsed.value) : parsed.value };
    }
    case 'bool': {
      const b = parseImportBool(cell);
      return b === null ? fail(ImportIssueCode.INVALID_VALUE, { expected: 'bool' }) : { ok: true, value: b };
    }
    case 'date': {
      const d = parseImportDate(cell, { date1904: opts.date1904 });
      if (d.ok) return { ok: true, value: d.day };
      return fail(d.reason === 'AMBIGUOUS' ? ImportIssueCode.AMBIGUOUS_DATE : ImportIssueCode.INVALID_DATE);
    }
  }
}

/** Every template column of a row read with `readCell`: the values, and the issues of the cells that failed. */
export function readRow(
  parsed: ParsedRow,
  columns: readonly ImportColumn[],
  opts: { date1904: boolean },
): { values: Record<string, CellValue | undefined>; issues: ImportIssue[]; failed: Set<string> } {
  const values: Record<string, CellValue | undefined> = {};
  const issues: ImportIssue[] = [];
  const failed = new Set<string>();
  for (const column of columns) {
    const read = readCell(parsed.row, column, parsed.cells[column.key] ?? null, opts);
    if (read.ok) values[column.key] = read.value;
    else {
      issues.push(read.issue);
      failed.add(column.key);
    }
  }
  return { values, issues, failed };
}

/**
 * Ruling T8-b: an Excel Date cell (`t:'d'`) in a date column whose day is 12 or less and differs from
 * its month may hold day and month swapped (text like `10/8/26` saved by an Excel set to month-first
 * dates becomes 8 October). It is read as stored, never changed (D-040); this WARNING names both
 * readings, `detail { asStored, ifSwapped }`. Text dates (day first by rule) and serial numbers are not
 * flagged, nor a column whose cell already failed.
 */
export function swappedDateIssues(parsed: ParsedRow, columns: readonly ImportColumn[], failed: ReadonlySet<string>): ImportIssue[] {
  return columns.flatMap((column) =>
    column.type !== 'date' || failed.has(column.key) ? [] : swappedIssue(parsed.row, column.key, parsed.cells[column.key]),
  );
}

/**
 * Ruling F-9: `swappedDateIssues`' rule for the row's custom fields of type DATE (MOVEMENTS' RECEIPT
 * and ISSUE rows, the ones that validate custom fields). A key in `failed` (already refused) is not
 * flagged, nor a key with no DATE definition.
 */
export function swappedCustomDateIssues(parsed: ParsedRow, defs: readonly FieldDefinitionDto[], failed: ReadonlySet<string>): ImportIssue[] {
  const dates = new Set(defs.filter((d) => d.type === CustomFieldType.DATE).map((d) => d.key));
  return Object.entries(parsed.custom).flatMap(([key, cell]) => (dates.has(key) && !failed.has(key) ? swappedIssue(parsed.row, key, cell) : []));
}

/** One cell under the swapped-date rule: a `t:'d'` cell whose day is 12 or less and differs from its month. */
function swappedIssue(row: number, column: string, cell: ImportCell | undefined): ImportIssue[] {
  if (!cell || cell.t !== 'd') return [];
  const [year, month, day] = cell.v.split('-');
  if (Number(day) > 12 || day === month) return [];
  return [
    issue(row, column, ImportIssueCode.DATE_MAY_BE_SWAPPED, {
      severity: 'WARNING',
      value: cell.v,
      detail: { asStored: cell.v, ifSwapped: `${year}-${day}-${month}` },
    }),
  ];
}

/**
 * A create schema's refusals as row issues (D-041): INVALID_VALUE on the column named by the issue's
 * first path segment (renamed through `columnOf`, e.g. `categoryId` to `category`), with zod's
 * first message and code in `detail` (one issue per column). Columns in `skip` already carry an issue from the cell reader and
 * are not reported twice. A path the template has no column for is reported with column null.
 */
export function zodIssues(
  row: number,
  error: ZodError,
  opts: { columnOf?: (path: PropertyKey[]) => string | null; skip?: ReadonlySet<string>; values?: Record<string, unknown> } = {},
): ImportIssue[] {
  const out: ImportIssue[] = [];
  const seen = new Set<string>();
  for (const z of error.issues) {
    const column = opts.columnOf ? opts.columnOf(z.path) : typeof z.path[0] === 'string' ? z.path[0] : null;
    if (column !== null && opts.skip?.has(column)) continue;
    // One issue per column: zod runs every refine in a chain, so one bad value can fail several.
    const key = String(column);
    if (seen.has(key)) continue;
    seen.add(key);
    const raw = column !== null ? opts.values?.[column] : undefined;
    out.push(
      issue(row, column, ImportIssueCode.INVALID_VALUE, {
        value: raw === undefined ? undefined : String(raw),
        detail: { message: z.message, zodCode: z.code },
      }),
    );
  }
  return out;
}

/**
 * A row's custom field cells, judged by the pure `validateCustomFields` in create mode (D-035) against
 * the definitions read once per validation. Only the template parsing is added: a formula is
 * FORMULA_NOT_ALLOWED; a NUMBER field reads Eastern digits and thousands groups like any number
 * cell; a DATE field reads day-first text and serials like any date cell (INVALID_DATE /
 * AMBIGUOUS_DATE); a number cell elsewhere is its plain text and a Date cell its `YYYY-MM-DD`.
 * Anything else is passed through as typed for `validateCustomFields` to judge. A field whose column
 * the file lacks is absent, so a required one is CUSTOM_FIELD_INVALID REQUIRED.
 */
export function readCustomFields(
  parsed: ParsedRow,
  defs: readonly FieldDefinitionDto[],
  opts: { date1904: boolean },
): { values: Record<string, unknown> | null; issues: ImportIssue[] } {
  const issues: ImportIssue[] = [];
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const input: Record<string, string | null> = {};
  for (const [key, cell] of Object.entries(parsed.custom)) {
    if (cell === null) {
      input[key] = null;
      continue;
    }
    if (cell.t === 'f') {
      issues.push(issue(parsed.row, key, ImportIssueCode.FORMULA_NOT_ALLOWED));
      continue;
    }
    const def = byKey.get(key);
    if (def?.type === CustomFieldType.DATE && cell.t !== 'd' && cellText(cell)?.trim() !== '') {
      const d = parseImportDate(cell, { date1904: opts.date1904 });
      if (!d.ok) {
        issues.push(
          issue(parsed.row, key, d.reason === 'AMBIGUOUS' ? ImportIssueCode.AMBIGUOUS_DATE : ImportIssueCode.INVALID_DATE, {
            value: cellText(cell),
          }),
        );
        continue;
      }
      input[key] = d.day;
      continue;
    }
    if (def?.type === CustomFieldType.NUMBER && cell.t === 's') {
      const n = parseImportDecimal(cell, 6);
      input[key] = n.ok ? n.value : cell.v;
      continue;
    }
    input[key] = cellText(cell) ?? null;
  }
  const result = validateCustomFields(defs, input, { mode: 'create' });
  const reported = new Set(issues.map((i) => i.column));
  for (const e of result.errors) {
    // A cell already refused above is not reported again as missing.
    if (reported.has(e.key)) continue;
    issues.push(
      issue(parsed.row, e.key, ImportIssueCode.CUSTOM_FIELD_INVALID, {
        value: parsed.custom[e.key] === undefined ? undefined : cellText(parsed.custom[e.key] ?? null),
        detail: { reason: e.reason },
      }),
    );
  }
  return { values: result.values, issues };
}

/** Rows and sizes for `createMany` (D-043: chunks of 500). */
export function chunks<T>(rows: readonly T[], size = 500): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
}
