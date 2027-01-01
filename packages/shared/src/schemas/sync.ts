import { z } from 'zod';
import { Currency, CustomFieldEntity, CustomFieldType, ProjectStatus, TransferStatus, type CurrencyValue } from '../enums';
import { clientMadeId, offsetDateTime, recordId } from './movement';
import { receiveTransferSchema } from './transfer';

/** D-044: the most commands one `POST /sync/commands` accepts. More is 422 SYNC_BATCH_TOO_LARGE. */
export const SYNC_BATCH_MAX = 50;

/**
 * The offline command types (D-044). The six movement types carry the payload of their online
 * endpoint; TRANSFER_RECEIVE carries `{ transferId, occurredAt, lines }`. RECEIPT_LINES and ISSUE_LINES (D-240) carry
 * that of `/movements/receipts` and `/movements/issues`: one command, so several items are queued and refused together.
 */
export const SyncCommandType = {
  RECEIPT: 'RECEIPT',
  ISSUE: 'ISSUE',
  RETURN_FROM_SITE: 'RETURN_FROM_SITE',
  RETURN_TO_SUPPLIER: 'RETURN_TO_SUPPLIER',
  ADJUSTMENT: 'ADJUSTMENT',
  OPENING_BALANCE: 'OPENING_BALANCE',
  TRANSFER_RECEIVE: 'TRANSFER_RECEIVE',
  RECEIPT_LINES: 'RECEIPT_LINES',
  ISSUE_LINES: 'ISSUE_LINES',
} as const;
export type SyncCommandTypeValue = (typeof SyncCommandType)[keyof typeof SyncCommandType];

export const syncCommandTypeSchema = z.nativeEnum(SyncCommandType);

/**
 * One queued command as the client sends it. `type` is a plain string here on purpose: a type the
 * server does not know is refused for that command alone (REJECTED SYNC_UNKNOWN_TYPE), so one such
 * command never blocks the rest of a batch. `payload` is parsed per command with the online
 * endpoint's own schema. `createdAt` is the device's clock and decides nothing on the server.
 */
export const syncCommandSchema = z.object({
  id: clientMadeId,
  type: z.string().min(1).max(32),
  // `.optional()`: zod 4 refuses an absent `z.unknown()` key, zod 3 did not; a missing payload stays one command's REJECTED.
  payload: z.unknown().optional(),
  createdAt: offsetDateTime(),
  deviceId: z.string().trim().min(1).max(200),
});
export type SyncCommand = z.infer<typeof syncCommandSchema>;

export const syncBatchSchema = z.object({
  commands: z.array(syncCommandSchema).min(1).max(SYNC_BATCH_MAX),
});
export type SyncBatch = z.infer<typeof syncBatchSchema>;

/** TRANSFER_RECEIVE's payload: the online receive body (one rule per field) plus the transfer id the route carries online. */
export const syncTransferReceivePayloadSchema = z.intersection(z.object({ transferId: recordId }), receiveTransferSchema);
export type SyncTransferReceivePayload = z.infer<typeof syncTransferReceivePayloadSchema>;

export const SyncResultStatus = { APPLIED: 'APPLIED', DUPLICATE: 'DUPLICATE', REJECTED: 'REJECTED' } as const;
export type SyncResultStatusValue = (typeof SyncResultStatus)[keyof typeof SyncResultStatus];

/**
 * One command's outcome. APPLIED and DUPLICATE carry `resultId` (the movement, the transfer for
 * TRANSFER_RECEIVE, or the document for RECEIPT_LINES and ISSUE_LINES). REJECTED carries the error `code`, its `details`, and `fields` for a
 * VALIDATION_FAILED. A command with no result (the batch stopped on an unexpected error) stays queued.
 *
 * The schema is what a client accepts, so `status` takes any string (final wave M-3): a client older than
 * the server leaves a command with a status it does not know queued, rather than refusing the whole
 * response and with it the answers it does understand. `SyncResult`, what the server sends, stays the
 * closed set.
 *
 * `details` and `fields` only explain a refusal, so one that cannot be read is left out rather than making the
 * whole result unreadable (D-245).
 */
export const syncResultSchema = z.object({
  id: z.string(),
  status: z.union([z.nativeEnum(SyncResultStatus), z.string()]),
  resultId: z.string().optional(),
  code: z.string().optional(),
  details: z.record(z.string(), z.unknown()).optional().catch(undefined),
  fields: z.array(z.object({ path: z.string(), code: z.string() })).optional().catch(undefined),
});
/** A result as a client parses it: `status` may be one this build does not know. */
export type SyncResultReceived = z.infer<typeof syncResultSchema>;
export type SyncResult = Omit<SyncResultReceived, 'status'> & { status: SyncResultStatusValue };

/**
 * Each result is read on its own (D-245): one that cannot be read is left out, so its command counts as unanswered,
 * and the answers beside it still count. Refusing them together held a phone's whole queue behind one entry.
 */
export const syncResponseSchema = z.object({
  results: z.array(syncResultSchema.nullable().catch(null)).transform((list) => list.filter((r) => r !== null)),
});
export type SyncResponseReceived = z.infer<typeof syncResponseSchema>;
export type SyncResponse = { results: SyncResult[] };

/** B4: how far back, and how many per project, the snapshot's returnable issues reach. */
export const SYNC_RETURNABLE_DAYS = 90;
export const SYNC_RETURNABLE_PER_PROJECT = 500;

const ref = z.object({ id: z.string().uuid(), name: z.string() }).strict();
const listEntry = z.object({ id: z.string().uuid(), value: z.string() }).strict();
const qty = z.string();

/**
 * One transfer as `GET /transfers/:id` answers it (`TransfersService` view), with `canReceive` and
 * `canCancel` decided by the server for the caller. `canReceiveRest` and `toArchived` (D-239) are absent from a snapshot cached before
 * them, and never true here: the snapshot holds transfers in transit only.
 */
export const syncTransferViewSchema = z
  .object({
    id: z.string().uuid(),
    status: z.nativeEnum(TransferStatus),
    from: ref,
    to: ref,
    occurredAt: z.string().datetime(),
    docNo: z.string().nullable(),
    note: z.string().nullable(),
    dispatchedBy: ref,
    receivedAt: z.string().datetime().nullable(),
    receivedBy: ref.nullable(),
    cancelledAt: z.string().datetime().nullable(),
    cancelledBy: ref.nullable(),
    cancelReason: z.string().nullable(),
    createdAt: z.string().datetime(),
    hasDiscrepancy: z.boolean(),
    discrepancyValue: z.string(),
    canReceive: z.boolean(),
    canCancel: z.boolean(),
    canReceiveRest: z.boolean().optional(),
    toArchived: z.boolean().optional(),
    lines: z.array(
      z
        .object({
          id: z.string().uuid(),
          item: z
            .object({ id: z.string().uuid(), code: z.string(), nameEn: z.string().nullable(), nameAr: z.string().nullable(), unit: z.string() })
            .strict(),
          sentQty: qty,
          receivedQty: qty.nullable(),
          shortQty: qty.nullable(),
          shortValue: z.string().nullable(),
        })
        .strict(),
    ),
  })
  .strict();
export type SyncTransferView = z.infer<typeof syncTransferViewSchema>;

/**
 * D-045: `GET /sync/reference`, the read-only snapshot that fills the offline cache, for the caller's
 * scope (the home project for a project-scoped role, every ACTIVE project for a company-wide one).
 * Strict throughout, so a field the server adds without updating this schema fails the e2e parse.
 */
export const syncReferenceSchema = z
  .object({
    asOf: z.string().datetime(),
    /** D-049: false in READ_ONLY and CANCELLED. Offline entry is disabled then; the server refuses each command. */
    writable: z.boolean(),
    company: z
      .object({ name: z.string(), timezone: z.string(), currency: z.enum(Object.values(Currency) as [CurrencyValue, ...CurrencyValue[]]), backdateLimitDays: z.number().int(), hiddenIssueFields: z.array(z.string()) })
      .strict(),
    projects: z.array(
      z
        .object({
          id: z.string().uuid(),
          name: z.string(),
          status: z.nativeEnum(ProjectStatus),
          storekeeperCanEnterPrices: z.boolean(),
          requireApprovalOverPlan: z.boolean(),
        })
        .strict(),
    ),
    /** Keyed by project id; each as `GET /projects/:id/lists` answers it. */
    projectLists: z.record(
      z.string().uuid(),
      z.object({ BLOCK: z.array(listEntry), FLOOR: z.array(listEntry), ELEMENT: z.array(listEntry) }).strict(),
    ),
    items: z.array(
      z
        .object({
          id: z.string().uuid(),
          code: z.string(),
          nameEn: z.string().nullable(),
          nameAr: z.string().nullable(),
          unit: z.string(),
          tracksExpiry: z.boolean(),
        })
        .strict(),
    ),
    customFields: z.array(
      z
        .object({
          id: z.string().uuid(),
          entity: z.nativeEnum(CustomFieldEntity),
          key: z.string(),
          labelEn: z.string().nullable(),
          labelAr: z.string().nullable(),
          type: z.nativeEnum(CustomFieldType),
          required: z.boolean(),
          options: z.array(z.string()),
          active: z.boolean(),
          sortOrder: z.number().int(),
        })
        .strict(),
    ),
    /** One row per ledger (project and item) that has movements; a missing ledger holds zero. */
    balances: z.array(z.object({ projectId: z.string().uuid(), itemId: z.string().uuid(), qty }).strict()),
    /** B4: per project, what `GET /movements/returnable-issues` lists, over the last 90 days, at most 500 per project. */
    returnableIssues: z.array(
      z
        .object({
          projectId: z.string().uuid(),
          itemId: z.string().uuid(),
          id: z.string().uuid(),
          occurredAt: z.string().datetime(),
          qty,
          returnedQty: qty,
          returnableQty: qty,
          block: z.string().nullable(),
          element: z.string().nullable(),
        })
        .strict(),
    ),
    incomingTransfers: z.array(syncTransferViewSchema),
  })
  .strict();
export type SyncReference = z.infer<typeof syncReferenceSchema>;
