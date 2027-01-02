import { z } from 'zod';
import {
  AssetCondition,
  Currency,
  HIDEABLE_ISSUE_FIELDS,
  ProjectListKind,
  type AssetConditionValue,
  type CurrencyValue,
  type ProjectListKindValue,
} from '../enums';
import { QTY_DP, UNIT_COST_DP } from '../money';
import { isValidTimeZone } from '../time';
import { decimalString, positiveDecimalString } from './decimal';
import { editVersion } from './edit-version';
import { calendarDay, occurredAt, recordId } from './movement';

export const updateCompanySchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  timezone: z
    .string()
    .trim()
    .max(64)
    .refine(isValidTimeZone, { message: 'Unknown timezone' })
    .optional(),
  /** M8 R7: only while the company has no movements (CURRENCY_LOCKED after). */
  currency: z.enum(Object.values(Currency) as [CurrencyValue, ...CurrencyValue[]]).optional(),
  backdateLimitDays: z.number().int().min(0).max(365).optional(),
  expiryAlertDays: z.number().int().min(1).max(365).optional(),
  transferOverdueDays: z.number().int().min(1).max(90).optional(),
  hiddenIssueFields: z
    .array(z.enum(HIDEABLE_ISSUE_FIELDS))
    // abort: zod 3 made a failed check before a transform fatal (see catalog.ts).
    .max(5, { abort: true })
    .transform((fields) => [...new Set(fields)])
    .optional(),
  /** M37 (D-235): new items are given a code from their category. */
  autoItemCodes: z.boolean().optional(),
  /** M15 (O8, D-128): the settings' `version` as loaded; absent keeps last-write-wins. */
  version: editVersion,
});
export type UpdateCompanyInput = z.infer<typeof updateCompanySchema>;

export const createProjectListEntrySchema = z.object({
  kind: z.enum(Object.values(ProjectListKind) as [ProjectListKindValue, ...ProjectListKindValue[]]),
  value: z.string().trim().min(1).max(100),
});
export type CreateProjectListEntryInput = z.infer<typeof createProjectListEntrySchema>;

export const createPlanLineSchema = z.object({
  projectId: z.string().uuid(),
  itemId: z.string().uuid(),
  block: z.string().trim().min(1).max(100).optional(),
  element: z.string().trim().min(1).max(100).optional(),
  plannedQty: positiveDecimalString(QTY_DP),
});
export type CreatePlanLineInput = z.infer<typeof createPlanLineSchema>;

/** GET /plans and GET /plans/vs-actual: the project whose plan is read. */
export const planProjectQuerySchema = z.object({ projectId: z.string().uuid() });
export type PlanProjectQuery = z.infer<typeof planProjectQuerySchema>;

export const updatePlanLineSchema = z.object({ plannedQty: positiveDecimalString(QTY_DP) });
export type UpdatePlanLineInput = z.infer<typeof updatePlanLineSchema>;

export const upsertItemMinSchema = z.object({
  projectId: z.string().uuid(),
  itemId: z.string().uuid(),
  /** null clears the minimum. */
  minQty: decimalString(QTY_DP).nullable(),
  /** M15 (O8, D-128): the override's `version` as loaded (0 when there was none); absent keeps last-write-wins. */
  version: editVersion,
});
export type UpsertItemMinInput = z.infer<typeof upsertItemMinSchema>;

/** Asset.totalQty is int4; the cap keeps a typo (or an import cell) from a database 500. */
export const ASSET_TOTAL_QTY_MAX = 1_000_000;

const assetFields = {
  name: z.string().trim().min(1).max(120),
  category: z.string().trim().max(80).optional(),
  unitPrice: decimalString(UNIT_COST_DP),
  totalQty: z.number().int().min(0).max(ASSET_TOTAL_QTY_MAX),
  notes: z.string().trim().max(1000).optional(),
  serialNumbers: z.array(z.string().trim().min(1).max(100)).max(200).optional(),
};
/**
 * D-246: with a `clientCommandId` the asset is made once; sent again, the answer is that asset as it is now (200). It becomes the
 * asset's own id, so it has to be one that every route takes (`recordId`, not the looser `clientCommandId` of an entry).
 */
export const createAssetSchema = z.object({ ...assetFields, clientCommandId: recordId.optional() });
export type CreateAssetInput = z.infer<typeof createAssetSchema>;

/** `active: false` deactivates: the asset still lists, reads and takes returns, but refuses new assignments. */
export const updateAssetSchema = z.object(assetFields).partial().extend({ active: z.boolean().optional() });
export type UpdateAssetInput = z.infer<typeof updateAssetSchema>;

export const assignAssetSchema = z
  .object({
    /** As on a new asset (D-246): the units are assigned once. */
    clientCommandId: recordId.optional(),
    qty: z.number().int().min(1).max(ASSET_TOTAL_QTY_MAX),
    projectId: z.string().uuid().optional(),
    personName: z.string().trim().min(1).max(120).optional(),
    issuedAt: occurredAt,
    // A real calendar day: a regex alone lets 2026-02-30 through to the database, which 500s.
    expectedReturn: calendarDay.optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.projectId !== undefined || v.personName !== undefined, {
    message: 'Name a project or a person',
    path: ['projectId'],
  });
export type AssignAssetInput = z.infer<typeof assignAssetSchema>;

export const returnAssetSchema = z.object({
  returnedAt: occurredAt,
  condition: z.enum(Object.values(AssetCondition) as [AssetConditionValue, ...AssetConditionValue[]]),
  /** Stored as the assignment's returnNotes; the issue's notes are kept. */
  notes: z.string().trim().max(1000).optional(),
});
export type ReturnAssetInput = z.infer<typeof returnAssetSchema>;
