import type { ImportCell, ImportIssue, ImportKindValue } from '@raseed/shared';

/**
 * One data row as the reader hands it on (D-040, A1). Only normalised `ImportCell`s: the upload,
 * the commit and a re-uploaded issue report therefore parse identical input.
 *
 * - `row` is the sheet row number (the header is row 1), so issues point at what the user sees.
 * - `cells` has every template column key, null when the file lacks the column or the cell is blank.
 * - `custom` has the company custom fields (ITEM for ITEMS, MOVEMENT for MOVEMENTS) whose column the
 *   file HAS, keyed by field key; a field with no column is absent, not null. (`rowsSha256` is
 *   hashed from the loaded sheet, not from these rows: Ruling F-8.) Apart from `cells` because a
 *   custom key may repeat a built-in one (`notes`).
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
  /**
   * At commit only: the item ids whose ledgers `lockLedgers` locked before this validation (D-043).
   * A pipeline that writes the ledger plans nothing on an item outside it. Absent at upload.
   */
  lockedItemIds?: ReadonlySet<string>;
}

/** The first and last company days a file's accepted rows are dated, `YYYY-MM-DD` (a type, so it is assignable to JSON). */
export type ImportDays = { firstDay: string; lastDay: string };

/**
 * One import kind's rules (D-041). `validate` turns rows into issues and an opaque plan; `commit`
 * writes the plan and returns the counts written (the job's `summary`). Both run inside the
 * request's tenant transaction. `commit` is called only after a fresh `validate` with no ERROR issue,
 * under the job's row lock.
 */
export interface ImportPipeline {
  readonly kind: ImportKindValue;
  /**
   * D-043, for the kinds that write the stock ledger: called by the commit after the job lock and the
   * project checks, BEFORE `validate`, to lock every ledger the rows name in one
   * `ValuationService.lockLedgers` call. Returns the item ids locked, passed to `validate` as
   * `ctx.lockedItemIds`. Never called at upload: the preview takes no lock.
   */
  lockLedgers?(rows: ParsedRow[], ctx: PipelineContext): Promise<ReadonlySet<string>>;
  /** `days` for the kinds whose rows are dated: the preview says them, so a day and month read the wrong way round shows. */
  validate(rows: ParsedRow[], ctx: PipelineContext): Promise<{ issues: ImportIssue[]; plan: unknown; days?: ImportDays }>;
  commit(plan: unknown, ctx: PipelineContext): Promise<Record<string, number>>;
}
