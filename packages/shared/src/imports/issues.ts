import { z } from 'zod';
import {
  ImportIssueCode,
  ImportKind,
  ImportStatus,
  type ImportIssueCodeValue,
  type ImportKindValue,
  type ImportStatusValue,
} from '../enums';
import { nextCursorSchema } from '../schemas/paging';

const codeEnum = z.enum(Object.values(ImportIssueCode) as [ImportIssueCodeValue, ...ImportIssueCodeValue[]]);
const kindEnum = z.enum(Object.values(ImportKind) as [ImportKindValue, ...ImportKindValue[]]);
const statusEnum = z.enum(Object.values(ImportStatus) as [ImportStatusValue, ...ImportStatusValue[]]);

/** `row` is the sheet row number; 0 is a file-level finding. `column` is the template column key. */
export const importIssueSchema = z.object({
  row: z.number().int().min(0),
  column: z.string().nullable(),
  code: codeEnum,
  severity: z.enum(['ERROR', 'WARNING']),
  value: z.string().optional(),
  detail: z.record(z.string(), z.unknown()).optional(),
});
export type ImportIssue = z.infer<typeof importIssueSchema>;

/** A job as the API returns it: never the stored rows. */
export const importJobDtoSchema = z.object({
  id: z.string().uuid(),
  kind: kindEnum,
  projectId: z.string().uuid().nullable(),
  status: statusEnum,
  fileName: z.string(),
  rowCount: z.number().int().min(0),
  issues: z.array(importIssueSchema),
  summary: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.string(),
  createdById: z.string().uuid(),
  committedAt: z.string().nullable(),
  committedById: z.string().uuid().nullable(),
  /** Set when the job is REVERSED (C24), and only then. */
  reversedAt: z.string().nullable(),
  reversedById: z.string().uuid().nullable(),
  /**
   * Ruling T6-c: the sha256 (hex) of the job's stored NEGATIVE_BALANCE set, null when it has none.
   * A commit with `acceptNegative` sends back the key of the job it displayed.
   */
  negativeKey: z.string().nullable(),
  /**
   * M17 (audit 11k): what a confirm would do with the file, from its rows and issues: rows written, rows
   * updated (no import kind updates an existing record, so 0) and rows skipped (those with an ERROR).
   * Absent on a list entry.
   */
  planned: z.object({ create: z.number().int().min(0), update: z.number().int().min(0), skip: z.number().int().min(0) }).optional(),
});
export type ImportJobDto = z.infer<typeof importJobDtoSchema>;

/** A job in `GET /imports` (Ruling T2-c): no rows and no issues, only how many of each severity. */
export const importJobListItemSchema = importJobDtoSchema.omit({ issues: true, negativeKey: true, planned: true }).extend({
  errorCount: z.number().int().min(0),
  warningCount: z.number().int().min(0),
});
export type ImportJobListItem = z.infer<typeof importJobListItemSchema>;

/** `GET /imports?limit=` or `?cursor=` (M23 Task 10, D-129): newest first, keyset-paged by `(createdAt, id)`. */
export const importJobPageSchema = z.object({ imports: z.array(importJobListItemSchema), nextCursor: nextCursorSchema }).strict();
export type ImportJobPage = z.infer<typeof importJobPageSchema>;

/** D-039 caps: a larger file is refused before parsing, a longer sheet before its rows are validated. */
export const IMPORT_MAX_FILE_BYTES = 5 * 1024 * 1024;
/** Counts non-blank data rows (A2): formatted empty rows and the example row do not count. */
export const IMPORT_MAX_ROWS = 5000;

/**
 * M14-j (D-112): what an upload may expand to, counted on the bytes actually inflated, never on the
 * sizes the zip declares. Past any of them the upload is IMPORT_TOO_LARGE with a `details.reason`.
 */
export const IMPORT_MAX_INFLATED_BYTES = 50 * 1024 * 1024;
/** An entry past `IMPORT_RATIO_FLOOR_BYTES` inflated may not exceed this ratio to its compressed size. */
export const IMPORT_MAX_COMPRESSION_RATIO = 100;
export const IMPORT_RATIO_FLOOR_BYTES = 1024 * 1024;
/** Columns in any sheet: exceljs's `columnCount`, so a formatted empty cell counts. */
export const IMPORT_MAX_COLUMNS = 200;
/** Entries in the zip's central directory (a real workbook has tens). */
export const IMPORT_MAX_ZIP_ENTRIES = 10_000;

/** `details.reason` of an IMPORT_TOO_LARGE that is not the row cap (the row cap sends `{ rows, max }`). */
export const ImportTooLargeReason = {
  INFLATED_SIZE: 'INFLATED_SIZE',
  COMPRESSION_RATIO: 'COMPRESSION_RATIO',
  ZIP_ENTRIES: 'ZIP_ENTRIES',
  COLUMNS: 'COLUMNS',
} as const;
export type ImportTooLargeReasonValue = (typeof ImportTooLargeReason)[keyof typeof ImportTooLargeReason];

/**
 * The text fields of `POST /imports` (multipart/form-data, beside the `file` part). A form sends
 * an absent project as an empty string, which means none.
 */
export const importUploadBodySchema = z
  .object({
    kind: kindEnum,
    projectId: z.preprocess((v) => (v === '' ? undefined : v), z.string().uuid().optional()),
  })
  .strict();
export type ImportUploadBody = z.infer<typeof importUploadBodySchema>;

/**
 * `POST /imports/:id/commit`. `acceptNegative` acknowledges NEGATIVE_BALANCE warnings (D-042), and
 * then must name the set acknowledged: `negativeKey`, the displayed job's key (Ruling T6-c).
 */
export const importCommitBodySchema = z
  .object({
    acceptNegative: z.boolean().optional(),
    negativeKey: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.acceptNegative === true && body.negativeKey === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['negativeKey'], message: 'required with acceptNegative' });
    }
  });
export type ImportCommitBody = z.infer<typeof importCommitBodySchema>;

/**
 * POST /imports/:id/undo (O1, D-121): why the import is undone, written on every VOID row and the
 * IMPORT_REVERSED audit row. `deactivateItems` (ITEMS only) deactivates the imported items instead of
 * deleting them, the fallback IMPORT_UNDO_UNSAFE offers with `canDeactivate` (C23).
 */
export const importUndoSchema = z
  .object({
    reason: z.string().trim().min(1).max(500),
    deactivateItems: z.boolean().optional(),
  })
  .strict();
export type ImportUndoBody = z.infer<typeof importUndoSchema>;

/** O1 (D-121): a COMMITTED job can be undone until `committedAt` plus this, to the millisecond (the instant itself included). */
export const IMPORT_UNDO_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** The codes of IMPORT_UNDO_UNSAFE's `details.reasons[].code` (D-121). */
export const ImportUndoReason = {
  INSUFFICIENT_STOCK: 'INSUFFICIENT_STOCK',
  MOVEMENT_HAS_DEPENDENTS: 'MOVEMENT_HAS_DEPENDENTS',
  MOVEMENT_ALREADY_VOIDED: 'MOVEMENT_ALREADY_VOIDED',
  EDIT_REQUEST_PENDING: 'EDIT_REQUEST_PENDING',
  PROJECT_ARCHIVED: 'PROJECT_ARCHIVED',
  LATE_PRICE: 'LATE_PRICE',
  ITEM_IN_USE: 'ITEM_IN_USE',
  ASSET_ASSIGNED: 'ASSET_ASSIGNED',
  /** An imported item, asset or plan line was edited by hand since the commit (its `updatedAt` differs from its `createdAt`, D-121): deleting it would discard the edit. */
  ITEM_EDITED: 'ITEM_EDITED',
  ASSET_EDITED: 'ASSET_EDITED',
  PLAN_LINE_EDITED: 'PLAN_LINE_EDITED',
} as const;
export type ImportUndoReasonValue = (typeof ImportUndoReason)[keyof typeof ImportUndoReason];

/** One IMPORT_UNDO_UNSAFE reason; the ids name what blocks the undo. */
export interface ImportUndoReasonDetail {
  code: ImportUndoReasonValue;
  projectId?: string;
  itemId?: string;
  movementId?: string;
  itemCode?: string;
  assetId?: string;
  planLineId?: string;
}
