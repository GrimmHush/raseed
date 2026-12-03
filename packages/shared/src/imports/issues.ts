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
});
export type ImportJobDto = z.infer<typeof importJobDtoSchema>;
