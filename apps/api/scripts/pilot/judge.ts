import { dayInZone, IMPORT_TEMPLATES, type ImportIssue, type ImportKindValue } from '@raseed/shared';
import { judgeItemRows, readItemRows } from '../../src/imports/pipeline/items.pipeline';
import { codeField } from '../../src/imports/pipeline/ledger-import';
import { judgeMovementRow, type MovementRowEnv } from '../../src/imports/pipeline/movements.pipeline';
import type { ParsedRow } from '../../src/imports/pipeline/types';
import { loadWorkbook, mapSheet } from '../../src/imports/workbook/read-workbook';
import { cellsOf, templateWorkbook, type SourcedRow } from './read';

/**
 * Ruling M7-b's exclusion rule: a template row is left out when the import would give it an ERROR.
 * Nothing here re-implements a rule. The rows are written into the template, read back by the
 * import's own reader (`loadWorkbook`, `mapSheet`), and judged by the pipelines' own row functions
 * (`judgeItemRows`, `judgeMovementRow`), which `ItemsImportPipeline` and `MovementsImportPipeline`
 * call themselves. What the database would supply is supplied as a fresh staging company has it:
 * no existing items or categories, no custom fields, empty project lists (so every tag passes), the
 * directory's codes as the catalog (all active), and today in the company's zone from `asOf`.
 */

/** The pilot company's zone (HANDOVER: Kenya). */
export const PILOT_TIMEZONE = 'Africa/Nairobi';
/** Header and example rows come first: the first data row is sheet row 3. */
export const FIRST_DATA_ROW = 3;

export interface Judged {
  row: SourcedRow;
  /** The row's sheet row in the template. */
  templateRow: number;
  /** The read cells the import sees (the reader's normalised cells). */
  parsed: ParsedRow;
  issues: ImportIssue[];
  errors: ImportIssue[];
}

/** The rows written into the template and read back as the upload reads them, each with its source row. */
async function readBack(kind: ImportKindValue, rows: readonly SourcedRow[]): Promise<{ parsed: ParsedRow[]; date1904: boolean }> {
  const sheet = await loadWorkbook(await templateWorkbook(kind, cellsOf([...rows])));
  const read = mapSheet(sheet, IMPORT_TEMPLATES[kind], []);
  if (read.rows.length !== rows.length || read.rows.some((p, i) => p.row !== i + FIRST_DATA_ROW)) {
    throw new Error(`${kind}: the template read back ${read.rows.length} rows for ${rows.length} written`);
  }
  return { parsed: read.rows, date1904: read.date1904 };
}

function byRow(rows: readonly SourcedRow[], parsed: readonly ParsedRow[], issues: readonly ImportIssue[]): Judged[] {
  const of = new Map<number, ImportIssue[]>();
  for (const i of issues) {
    const list = of.get(i.row) ?? [];
    list.push(i);
    of.set(i.row, list);
  }
  return rows.map((row, index) => {
    const own = of.get(index + FIRST_DATA_ROW) ?? [];
    return { row, templateRow: index + FIRST_DATA_ROW, parsed: parsed[index]!, issues: own, errors: own.filter((i) => i.severity === 'ERROR') };
  });
}

export async function judgeItems(rows: readonly SourcedRow[]): Promise<Judged[]> {
  const { parsed, date1904 } = await readBack('ITEMS', rows);
  const { issues } = judgeItemRows(readItemRows(parsed, { date1904 }), { date1904, defs: [], existingCategories: [], existingItems: [], autoCodes: false });
  return byRow(rows, parsed, issues);
}

/** A fixed, valid UUID per catalog position: the schemas need an id, never a real one. */
const fakeId = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

/** The catalog a log is judged against: the directory's codes under the catalog's code rule. */
export function catalogOf(directory: readonly SourcedRow[]): Map<string, { id: string; code: string; active: boolean }> {
  const out = new Map<string, { id: string; code: string; active: boolean }>();
  directory.forEach((r) => {
    const code = codeField.safeParse(String(r['code'] ?? ''));
    if (code.success && !out.has(code.data)) out.set(code.data, { id: fakeId(out.size + 1), code: code.data, active: true });
  });
  return out;
}

export async function judgeMovements(
  rows: readonly SourcedRow[],
  opts: { catalog: ReadonlyMap<string, { id: string; code: string; active: boolean }>; asOf: Date },
): Promise<Judged[]> {
  const { parsed, date1904 } = await readBack('MOVEMENTS', rows);
  const env: MovementRowEnv = {
    projectId: fakeId(0),
    date1904,
    today: dayInZone(opts.asOf, PILOT_TIMEZONE),
    timezone: PILOT_TIMEZONE,
    defs: [],
    lists: { BLOCK: [], FLOOR: [], ELEMENT: [] },
    itemByCode: opts.catalog,
  };
  const issues = parsed.flatMap((p, index) => judgeMovementRow(p, index, env).issues);
  return byRow(rows, parsed, issues);
}
