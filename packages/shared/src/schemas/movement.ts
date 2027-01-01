import { z } from 'zod';
import { ReturnReason, type ReturnReasonValue } from '../enums';
import { QTY_DP, QTY_INTEGER_DIGITS, UNIT_COST_DP } from '../money';
import { addDays } from '../time';
import { customFieldsSchema } from './catalog';
import { decimalString, positiveDecimalString } from './decimal';

// A device clock a little ahead of the server is normal on phones; without slack
// an offline storekeeper's "now" would be rejected as the future.
const CLOCK_SKEW_MS = 5 * 60_000;

/**
 * An ISO-8601 date-time ending in `Z` or a UTC offset, exactly as zod 3's `.datetime({ offset: true })` accepted it:
 * seconds and their fraction optional, the offset as `+03:00` or `+0300`. zod 4's form wants seconds and `+HH:MM`, and
 * would refuse a timestamp a client (or a command queued on a phone) could send before (M25 Task 5). A refusal is
 * `invalid_format`, as zod 4's own is.
 */
const OFFSET_DATETIME = new RegExp(
  String.raw`^((\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\d|3[01])|(0[469]|11)-(0[1-9]|[12]\d|30)|(02)-(0[1-9]|1\d|2[0-8])))` +
    String.raw`T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|([+-]\d{2}:?\d{2}))$`,
);
export const offsetDateTime = () => z.string().regex(OFFSET_DATETIME, 'Invalid datetime');

// `abort: true` on a check before a transform: zod 3 made that failure fatal, which skipped the object's refines
// (a return's OTHER-needs-a-note or an adjustment's unit-cost refine beside a malformed occurredAt, the audit range
// refine beside a malformed `from`). zod 4 would run them on the untransformed value.
export const instant = z
  .string()
  .regex(OFFSET_DATETIME, { message: 'Invalid datetime', abort: true })
  .transform((v) => new Date(v))
  // The pattern admits an offset no clock has (`+99:99`), which makes no date.
  .refine((d) => !Number.isNaN(d.getTime()), { message: 'Invalid datetime' });

/** D-236: the earliest business date, as an import's (`parse-date.ts`). A year before 2000 is a typing slip (0206, 1026). */
const EARLIEST_OCCURRED_AT = Date.UTC(2000, 0, 1) - 14 * 3_600_000;

/** ISO-8601 instant with a zone, as a Date, never later than now (plus clock skew) nor before the year 2000. */
export const occurredAt = instant
  .refine((d) => d.getTime() <= Date.now() + CLOCK_SKEW_MS, { message: 'Cannot be in the future' })
  .superRefine((d, ctx) => {
    // Not `custom`: the entry screens read a custom issue on this field as "in the future".
    if (d.getTime() < EARLIEST_OCCURRED_AT) {
      ctx.addIssue({ code: 'too_small', origin: 'date', minimum: EARLIEST_OCCURRED_AT, inclusive: true, input: d, message: 'Before the year 2000' });
    }
  });

export const optionalText = (max: number) => z.string().trim().max(max).optional();

/**
 * The offline command id an online entry may carry (D-044, Task 1b). A replay with a recorded id
 * answers the original result; the movement is written once. `max(36)` is what a uuid is, stated so
 * the column check can read it (`movements.clientCommandId` and `sync_commands.id` are VARCHAR(64)).
 */
/**
 * An id a device makes, which the server only stores and compares: any 8-4-4-4-12 hex, as zod 3's `.uuid()` took it
 * (`z.guid()`). zod 4's `.uuid()` also checks the version and variant, and a device in the field may hold a queued id
 * from the web's old fallback, which set neither (M25): refusing it would strand that queue. Server-made keys stay
 * on `.uuid()`.
 */
export const clientMadeId = z.guid();
export const clientCommandId = clientMadeId.max(36);

/**
 * The id of a stored row in a movement or transfer write: taken in any letter case and read in lower case, as the database writes it, so a comparison,
 * a sort and a lock order see one id (D-240).
 */
export const recordId = z.string().uuid().toLowerCase();

export const movementBase = {
  projectId: recordId,
  itemId: recordId,
  qty: positiveDecimalString(QTY_DP, QTY_INTEGER_DIGITS),
  occurredAt,
  clientCommandId: clientCommandId.optional(),
};

/**
 * A calendar day, YYYY-MM-DD, that exists on the calendar (2026-02-30 does not). Which instants
 * it covers depends on a timezone, so the server resolves it in the company's zone (D-024).
 * Every day-string schema in this package uses this one.
 *
 * Years 1000-9998 only (H-R4): the day helpers compare strings and `addDays` needs a 4-digit year with
 * headroom (9999-12-31 + 1 overflows to "+010000-01"; years below 1000 are not zero-padded).
 */
export const calendarDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
  // Zod runs a refinement even after the regex fails; addDays throws on a day that does not exist.
  .refine(
    (day) => {
      try {
        return addDays(day, 0) === day;
      } catch {
        return false;
      }
    },
    { message: 'Not a calendar day' },
  )
  .refine((day) => day >= '1000-01-01' && day <= '9998-12-31', { message: 'Year must be 1000-9998' });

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
  expiryDate: calendarDay.optional(),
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

/** D-240: the most items one receipt or issue of several items carries. */
export const MOVEMENT_LINES_MAX = 50;

/** One line per item. The refusal names the second line that has it, so a form can point at that line. */
function eachItemOnce(v: { lines: { itemId: string }[] }, ctx: z.RefinementCtx): void {
  const seen = new Set<string>();
  v.lines.forEach((line, i) => {
    if (seen.has(line.itemId)) ctx.addIssue({ code: 'custom', path: ['lines', i, 'itemId'], message: 'Each item may appear only once' });
    seen.add(line.itemId);
  });
}

/**
 * D-240: several items on one receipt or one issue. What belongs to the line is picked from the single entry's own
 * schema and the rest is shared by all lines, so a field has one rule however it is entered.
 */
const receiptLine = { itemId: true, qty: true, unitPrice: true, expiryDate: true } as const;
export const createReceiptLinesSchema = createReceiptSchema
  .omit(receiptLine)
  .extend({ lines: z.array(createReceiptSchema.pick(receiptLine)).min(1).max(MOVEMENT_LINES_MAX) })
  .superRefine(eachItemOnce);
export type CreateReceiptLinesInput = z.infer<typeof createReceiptLinesSchema>;

const issueLine = { itemId: true, qty: true } as const;
export const createIssueLinesSchema = createIssueSchema
  .omit(issueLine)
  .extend({ lines: z.array(createIssueSchema.pick(issueLine)).min(1).max(MOVEMENT_LINES_MAX) })
  .superRefine(eachItemOnce);
export type CreateIssueLinesInput = z.infer<typeof createIssueLinesSchema>;

export const setReceiptPriceSchema = z.object({ unitPrice: decimalString(UNIT_COST_DP) });
export type SetReceiptPriceInput = z.infer<typeof setReceiptPriceSchema>;

/**
 * The reason block for RETURN_FROM_SITE / RETURN_TO_SUPPLIER (HANDOVER section 7.2:
 * free text required when OTHER). The fields and the OTHER-needs-note rule are shared by
 * both return create schemas below, so the rule is written once.
 */
const returnDetailsShape = {
  returnReason: z.enum(Object.values(ReturnReason) as [ReturnReasonValue, ...ReturnReasonValue[]]),
  returnNote: optionalText(500),
};

const otherNeedsNote = (v: { returnReason: ReturnReasonValue; returnNote?: string | undefined }) =>
  v.returnReason !== ReturnReason.OTHER || Boolean(v.returnNote);
const otherNeedsNoteIssue = {
  message: 'A note is required when the reason is OTHER',
  path: ['returnNote'],
};

export const returnDetailsSchema = z
  .object(returnDetailsShape)
  .refine(otherNeedsNote, otherNeedsNoteIssue);
export type ReturnDetails = z.infer<typeof returnDetailsSchema>;

/**
 * `from` and `to` are company-zone days, inclusive (D-024). Days, not instants: where a day
 * starts is the company's timezone, which the server owns, not the reader's device.
 * Same-shaped strings compare in calendar order, so `from <= to` is a string comparison.
 */
export const itemCardQuerySchema = z
  .object({
    projectId: z.string().uuid().optional(),
    from: calendarDay.optional(),
    to: calendarDay.optional(),
    /** `desc` reads the newest rows first (D-222); a cursor belongs to the order it was given in. */
    order: z.enum(['asc', 'desc']).default('asc'),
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

/** Reason text for voids, corrections, adjustments and cancellations. */
export const reasonText = z.string().trim().min(3).max(1000);

export const createReturnFromSiteSchema = z
  .object({
    ...movementBase,
    ...returnDetailsShape,
    sourceMovementId: recordId.optional(),
  })
  .refine(otherNeedsNote, otherNeedsNoteIssue);
export type CreateReturnFromSiteInput = z.infer<typeof createReturnFromSiteSchema>;

export const createReturnToSupplierSchema = z
  .object({
    ...movementBase,
    ...returnDetailsShape,
    supplier: optionalText(200),
    docNo: optionalText(100),
  })
  .refine(otherNeedsNote, otherNeedsNoteIssue);
export type CreateReturnToSupplierInput = z.infer<typeof createReturnToSupplierSchema>;

export const createAdjustmentSchema = z
  .object({
    ...movementBase,
    direction: z.enum(['IN', 'OUT']),
    reason: reasonText,
    /** Only meaningful for an IN adjustment; an OUT leaves at the current average cost. */
    unitCost: decimalString(UNIT_COST_DP).optional(),
  })
  .refine((v) => v.unitCost === undefined || v.direction === 'IN', {
    message: 'A unit cost is only allowed on an IN adjustment',
    path: ['unitCost'],
  });
export type CreateAdjustmentInput = z.infer<typeof createAdjustmentSchema>;

export const voidMovementSchema = z.object({ reason: reasonText });
export type VoidMovementInput = z.infer<typeof voidMovementSchema>;

/**
 * Create schema per correctable type. The correction service picks from here by the
 * stored row's type, never by anything in the request body.
 */
export const movementInputByType = {
  OPENING_BALANCE: createOpeningBalanceSchema,
  RECEIPT: createReceiptSchema,
  ISSUE: createIssueSchema,
  RETURN_FROM_SITE: createReturnFromSiteSchema,
  RETURN_TO_SUPPLIER: createReturnToSupplierSchema,
  ADJUSTMENT: createAdjustmentSchema,
} as const;

/**
 * `replacement` is validated by the service against movementInputByType[target.type]. `.optional()` keeps zod 3's
 * answer to an absent one (zod 4 refuses an absent `z.unknown()` key): the service reports it under `replacement.`.
 */
export const correctMovementSchema = z.object({ reason: reasonText, replacement: z.unknown().optional() });
export type CorrectMovementInput = z.infer<typeof correctMovementSchema>;
