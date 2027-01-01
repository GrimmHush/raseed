import { z } from 'zod';
import { MovementDirection, StockCountStatus } from '../enums';
import { QTY_DP, QTY_INTEGER_DIGITS } from '../money';
import { decimalString } from './decimal';
import { optionalText, recordId } from './movement';
import { nextCursorSchema } from './paging';

/** The most lines one save may carry; the screen saves a few at a time, as they are counted. */
export const STOCK_COUNT_SAVE_MAX = 200;

/** What a count may be: zero or more, as wide as a movement's quantity. Also read by the screen before it saves. */
export const countedQtySchema = decimalString(QTY_DP, QTY_INTEGER_DIGITS);

export const startStockCountSchema = z.object({ projectId: recordId, note: optionalText(500) });
export type StartStockCountInput = z.infer<typeof startStockCountSchema>;

export const stockCountListQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type StockCountListQuery = z.infer<typeof stockCountListQuerySchema>;

export const addStockCountItemSchema = z.object({ itemId: recordId });
export type AddStockCountItemInput = z.infer<typeof addStockCountItemSchema>;

/**
 * `countedQty: null` clears a count. `version` is the line's as last read (409 STALE_WRITE when someone saved it since).
 * `countedAgoMs` is how long ago it was counted, for one sent later than it was made (typed without signal, or on paper):
 * a span, not a time of day, so that a wrong clock on the device does not matter. Left out, it was counted just now.
 * `sentAt` is when the save was sent, in the server's own time, which the client works out from the `serverTime` of earlier
 * answers; the time the save was on its way then counts too. Left out, it was sent as it arrived.
 */
export const saveStockCountLinesSchema = z.object({
  sentAt: z.string().datetime().optional(),
  lines: z
    .array(
      z.object({
        lineId: recordId,
        version: z.number().int().nonnegative(),
        countedQty: countedQtySchema.nullable(),
        countedAgoMs: z.number().int().nonnegative().optional(),
      }),
    )
    .min(1)
    .max(STOCK_COUNT_SAVE_MAX)
    .refine((lines) => new Set(lines.map((l) => l.lineId)).size === lines.length, { message: 'Each line may appear only once' }),
});
export type SaveStockCountLinesInput = z.infer<typeof saveStockCountLinesSchema>;

/** The `key` of the review the poster read. */
export const postStockCountSchema = z.object({ reviewKey: z.string().regex(/^[0-9a-f]{64}$/) });
export type PostStockCountInput = z.infer<typeof postStockCountSchema>;

// ---------------------------------------------------------------- answers (strict: see responses.ts)

const instant = z.string().datetime();
const uuid = z.string().uuid();
const count = z.number().int().nonnegative();
const ref = z.object({ id: uuid, name: z.string() }).strict();
const item = z
  .object({ id: uuid, code: z.string(), nameEn: z.string().nullable(), nameAr: z.string().nullable(), unit: z.string() })
  .strict();

/** One row of GET /stock-counts. */
export const stockCountSummarySchema = z
  .object({
    id: uuid,
    project: ref,
    status: z.nativeEnum(StockCountStatus),
    note: z.string().nullable(),
    startedBy: ref,
    createdAt: instant,
    /** When it was posted or cancelled; null while it is open. */
    closedAt: instant.nullable(),
    counted: count,
    total: count,
  })
  .strict();
export type StockCountSummary = z.infer<typeof stockCountSummarySchema>;

export const stockCountPageSchema = z.object({ items: z.array(stockCountSummarySchema), nextCursor: nextCursorSchema }).strict();
export type StockCountPage = z.infer<typeof stockCountPageSchema>;

/** One item on the sheet. It never carries the book quantity, so that the stock is counted and not copied. */
export const stockCountLineSchema = z
  .object({
    id: uuid,
    item,
    countedQty: z.string().nullable(),
    countedAt: instant.nullable(),
    countedBy: ref.nullable(),
    version: count,
    /** What the posting wrote for it; null while open, and where the count equalled the book. */
    adjustment: z
      .object({ direction: z.nativeEnum(MovementDirection), qty: z.string(), value: z.string().nullable(), voided: z.boolean() })
      .strict()
      .nullable(),
  })
  .strict();
export type StockCountLine = z.infer<typeof stockCountLineSchema>;

/** GET /stock-counts/:id, and what start, post and cancel answer. The three `can…` are the server's verdicts for the reader. */
export const stockCountViewSchema = stockCountSummarySchema
  .extend({
    closedBy: ref.nullable(),
    canCount: z.boolean(),
    canPost: z.boolean(),
    canCancel: z.boolean(),
    /** This server's clock at the answer, for `sentAt`. */
    serverTime: instant,
    lines: z.array(stockCountLineSchema),
  })
  .strict();
export type StockCountView = z.infer<typeof stockCountViewSchema>;

export const stockCountLinesSavedSchema = z.object({ serverTime: instant, lines: z.array(stockCountLineSchema) }).strict();
export type StockCountLinesSaved = z.infer<typeof stockCountLinesSavedSchema>;

/** One counted item at the review. Differences and values are signed: below zero, less was found than the books say. */
export const stockCountReviewLineSchema = z
  .object({
    lineId: uuid,
    /** The line's, for counting it again from the review. */
    version: count,
    item,
    bookQty: z.string(),
    countedQty: z.string(),
    countedAt: instant,
    difference: z.string(),
    /** What the posting writes for it: the difference at the average cost where the adjustment goes in. */
    value: z.string(),
    /** Something was entered for the item after it was counted; it may belong before the count. */
    enteredSince: z.boolean(),
  })
  .strict();
export type StockCountReviewLine = z.infer<typeof stockCountReviewLineSchema>;

/** GET /stock-counts/:id/review: every counted line, by item code. */
export const stockCountReviewSchema = z
  .object({
    /** What POST /stock-counts/:id/post sends back. */
    key: z.string(),
    uncounted: count,
    /** How many lines differ, which is how many adjustments posting writes. */
    differences: count,
    value: z.string(),
    lines: z.array(stockCountReviewLineSchema),
  })
  .strict();
export type StockCountReview = z.infer<typeof stockCountReviewSchema>;
