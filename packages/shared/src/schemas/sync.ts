import { z } from 'zod';
import { receiveTransferSchema } from './transfer';

/** D-044: the most commands one `POST /sync/commands` accepts. More is 422 SYNC_BATCH_TOO_LARGE. */
export const SYNC_BATCH_MAX = 50;

/**
 * The offline command types (D-044). The six movement types carry the payload of their online
 * endpoint; TRANSFER_RECEIVE carries `{ transferId, occurredAt, lines }`.
 */
export const SyncCommandType = {
  RECEIPT: 'RECEIPT',
  ISSUE: 'ISSUE',
  RETURN_FROM_SITE: 'RETURN_FROM_SITE',
  RETURN_TO_SUPPLIER: 'RETURN_TO_SUPPLIER',
  ADJUSTMENT: 'ADJUSTMENT',
  OPENING_BALANCE: 'OPENING_BALANCE',
  TRANSFER_RECEIVE: 'TRANSFER_RECEIVE',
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
  id: z.string().uuid(),
  type: z.string().min(1).max(32),
  payload: z.unknown(),
  createdAt: z.string().datetime({ offset: true }),
  deviceId: z.string().trim().min(1).max(200),
});
export type SyncCommand = z.infer<typeof syncCommandSchema>;

export const syncBatchSchema = z.object({
  commands: z.array(syncCommandSchema).min(1).max(SYNC_BATCH_MAX),
});
export type SyncBatch = z.infer<typeof syncBatchSchema>;

/** TRANSFER_RECEIVE's payload: the online receive body (one rule per field) plus the transfer id the route carries online. */
export const syncTransferReceivePayloadSchema = z.intersection(z.object({ transferId: z.string().uuid() }), receiveTransferSchema);
export type SyncTransferReceivePayload = z.infer<typeof syncTransferReceivePayloadSchema>;

export const SyncResultStatus = { APPLIED: 'APPLIED', DUPLICATE: 'DUPLICATE', REJECTED: 'REJECTED' } as const;
export type SyncResultStatusValue = (typeof SyncResultStatus)[keyof typeof SyncResultStatus];

/**
 * One command's outcome. APPLIED and DUPLICATE carry `resultId` (the movement, or the transfer for
 * TRANSFER_RECEIVE). REJECTED carries the error `code`, its `details`, and `fields` for a
 * VALIDATION_FAILED. A command with no result (the batch stopped on an unexpected error) stays queued.
 */
export const syncResultSchema = z.object({
  id: z.string(),
  status: z.nativeEnum(SyncResultStatus),
  resultId: z.string().optional(),
  code: z.string().optional(),
  details: z.record(z.unknown()).optional(),
  fields: z.array(z.object({ path: z.string(), code: z.string() })).optional(),
});
export type SyncResult = z.infer<typeof syncResultSchema>;

export const syncResponseSchema = z.object({ results: z.array(syncResultSchema) });
export type SyncResponse = z.infer<typeof syncResponseSchema>;
