import { z } from 'zod';
import { ReturnReason, type ReturnReasonValue } from '../enums';
import { QTY_DP, UNIT_COST_DP } from '../money';
import { customFieldsSchema } from './catalog';
import { decimalString, positiveDecimalString } from './decimal';

// A device clock a little ahead of the server is normal on phones; without slack
// an offline storekeeper's "now" would be rejected as the future.
const CLOCK_SKEW_MS = 5 * 60_000;

const instant = z
  .string()
  .datetime({ offset: true })
  .transform((v) => new Date(v));

/** ISO-8601 instant with a zone, as a Date, never later than now (plus clock skew). */
const occurredAt = instant.refine((d) => d.getTime() <= Date.now() + CLOCK_SKEW_MS, {
  message: 'Cannot be in the future',
});

const optionalText = (max: number) => z.string().trim().max(max).optional();

const movementBase = {
  projectId: z.string().uuid(),
  itemId: z.string().uuid(),
  qty: positiveDecimalString(QTY_DP),
  occurredAt,
};

export const createOpeningBalanceSchema = z.object({
  ...movementBase,
  unitCost: decimalString(UNIT_COST_DP),
});
export type CreateOpeningBalanceInput = z.infer<typeof createOpeningBalanceSchema>;

export const createReceiptSchema = z.object({
  ...movementBase,
  /** Absent means price pending; '0' is a genuine free delivery. */
  unitPrice: decimalString(UNIT_COST_DP).optional(),
  supplier: optionalText(200),
  docNo: optionalText(100),
  expiryDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), { message: 'Not a real date' })
    .optional(),
  customFields: customFieldsSchema.optional(),
});
export type CreateReceiptInput = z.infer<typeof createReceiptSchema>;

export const createIssueSchema = z.object({
  ...movementBase,
  block: optionalText(100),
  floor: optionalText(100),
  apartment: optionalText(100),
  element: optionalText(100),
  supervisor: optionalText(200),
  customFields: customFieldsSchema.optional(),
});
export type CreateIssueInput = z.infer<typeof createIssueSchema>;

export const setReceiptPriceSchema = z.object({ unitPrice: decimalString(UNIT_COST_DP) });
export type SetReceiptPriceInput = z.infer<typeof setReceiptPriceSchema>;

/**
 * The reason block for RETURN_FROM_SITE / RETURN_TO_SUPPLIER (HANDOVER section 7.2:
 * free text required when OTHER). Neither return type is exposed over HTTP in M1;
 * the rule lives here so it is written once and tested before a return schema needs it.
 */
export const returnDetailsSchema = z
  .object({
    returnReason: z.enum(
      Object.values(ReturnReason) as [ReturnReasonValue, ...ReturnReasonValue[]],
    ),
    returnNote: optionalText(500),
  })
  .refine((v) => v.returnReason !== ReturnReason.OTHER || Boolean(v.returnNote), {
    message: 'A note is required when the reason is OTHER',
    path: ['returnNote'],
  });
export type ReturnDetails = z.infer<typeof returnDetailsSchema>;

export const itemCardQuerySchema = z
  .object({
    projectId: z.string().uuid().optional(),
    from: instant.optional(),
    to: instant.optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: 'from must not be after to',
    path: ['from'],
  });
export type ItemCardQuery = z.infer<typeof itemCardQuerySchema>;

/** `projectId` absent asks for the consolidated view, which only a company-wide role may have (HANDOVER section 4). */
export const stockBalanceQuerySchema = z.object({
  itemId: z.string().uuid(),
  projectId: z.string().uuid().optional(),
});
export type StockBalanceQuery = z.infer<typeof stockBalanceQuerySchema>;
