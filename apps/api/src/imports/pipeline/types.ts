import type { ImportCell, ImportIssue, ImportKindValue } from '@raseed/shared';

/**
 * One data row as the reader hands it on (D-040, A1). Only normalised `ImportCell`s: the upload,
 * the commit and a re-uploaded issue report therefore parse identical input.
 *
 * - `row` is the sheet row number (the header is row 1), so issues point at what the user sees.
 * - `cells` has every template column key, null when the file lacks the column or the cell is blank.
 * - `custom` has the company custom fields (ITEM for ITEMS, MOVEMENT for MOVEMENTS) whose column the
 *   file HAS, keyed by field key; a field with no column is absent, not null, so the stored rows and
 *   `rowsSha256` depend only on the file. Apart from `cells` because a custom key may repeat a
 *   built-in one (`notes`).
 */
export interface ParsedRow {
  row: number;
  cells: Record<string, ImportCell>;
  custom: Record<string, ImportCell>;
}

export interface PipelineContext {
  jobId: string;
  /** Set for the project kinds (OPENING_BALANCES, MOVEMENTS, PLAN_LINES); null otherwise. */
  projectId: string | null;
  /** The workbook's date system, for serial-number date cells. */
  date1904: boolean;
  /** Only the commit can set it (D-042); always false at upload. */
  acceptNegative: boolean;
  /** The job's creation time: a blank OPENING_BALANCES date is this company day, never the commit's (A1). */
  createdAt: Date;
}

/**
 * One import kind's rules (D-041). `validate` turns rows into issues and an opaque plan; `commit`
 * writes the plan and returns the counts written (the job's `summary`). Both run inside the
 * request's tenant transaction. `commit` is called only after a fresh `validate` with no ERROR issue,
 * under the job's row lock.
 */
export interface ImportPipeline {
  readonly kind: ImportKindValue;
  validate(rows: ParsedRow[], ctx: PipelineContext): Promise<{ issues: ImportIssue[]; plan: unknown }>;
  commit(plan: unknown, ctx: PipelineContext): Promise<Record<string, number>>;
}
