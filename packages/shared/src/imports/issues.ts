import { z } from 'zod';
import {
  ImportIssueCode,
  ImportKind,
  ImportStatus,
  type ImportIssueCodeValue,
  type ImportKindValue,
  type ImportStatusValue,
} from '../enums';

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
  detail: z.record(z.unknown()).optional(),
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
  summary: z.record(z.unknown()).nullable(),
  createdAt: z.string(),
  createdById: z.string().uuid(),
  committedAt: z.string().nullable(),
  committedById: z.string().uuid().nullable(),
  /**
   * Ruling T6-c: the sha256 (hex) of the job's stored NEGATIVE_BALANCE set, null when it has none.
   * A commit with `acceptNegative` sends back the key of the job it displayed.
   */
  negativeKey: z.string().nullable(),
});
export type ImportJobDto = z.infer<typeof importJobDtoSchema>;

/** A job in `GET /imports` (Ruling T2-c): no rows and no issues, only how many of each severity. */
export const importJobListItemSchema = importJobDtoSchema.omit({ issues: true, negativeKey: true }).extend({
  errorCount: z.number().int().min(0),
  warningCount: z.number().int().min(0),
});
export type ImportJobListItem = z.infer<typeof importJobListItemSchema>;

/** D-039 caps: a larger file is refused before parsing, a longer sheet before its rows are validated. */
export const IMPORT_MAX_FILE_BYTES = 5 * 1024 * 1024;
/** Counts non-blank data rows (A2): formatted empty rows and the example row do not count. */
export const IMPORT_MAX_ROWS = 5000;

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
