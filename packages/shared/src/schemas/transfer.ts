import { z } from 'zod';
import { TransferStatus, type TransferStatusValue } from '../enums';
import { QTY_DP, QTY_INTEGER_DIGITS } from '../money';
import { decimalString, positiveDecimalString } from './decimal';
import { clientCommandId, occurredAt, optionalText, reasonText } from './movement';

export const dispatchTransferSchema = z
  .object({
    fromProjectId: z.string().uuid(),
    toProjectId: z.string().uuid(),
    occurredAt,
    /** D-126: optional, so an old client keeps today's behaviour; a replay answers the first transfer (200). */
    clientCommandId: clientCommandId.optional(),
    docNo: optionalText(100),
    note: optionalText(500),
    lines: z
      .array(z.object({ itemId: z.string().uuid(), qty: positiveDecimalString(QTY_DP, QTY_INTEGER_DIGITS) }))
      .min(1)
      .max(100),
  })
  .refine((v) => v.fromProjectId !== v.toProjectId, {
    message: 'Source and destination must differ',
    path: ['toProjectId'],
  })
  .refine((v) => new Set(v.lines.map((l) => l.itemId)).size === v.lines.length, {
    message: 'Each item may appear only once',
    path: ['lines'],
  });
export type DispatchTransferInput = z.infer<typeof dispatchTransferSchema>;

export const receiveTransferSchema = z
  .object({
    occurredAt,
    /** D-044, Task 1b: the offline command id; a replay answers the original receipt. */
    clientCommandId: clientCommandId.optional(),
    lines: z
      .array(z.object({ lineId: z.string().uuid(), receivedQty: decimalString(QTY_DP) }))
      .min(1)
      .max(100),
  })
  .refine((v) => new Set(v.lines.map((l) => l.lineId)).size === v.lines.length, {
    message: 'Each line may appear only once',
    path: ['lines'],
  });
export type ReceiveTransferInput = z.infer<typeof receiveTransferSchema>;

/** D-239: what has arrived since a short receipt. Any subset of the short lines; the service holds each to what is still missing. */
export const receiveRestSchema = z
  .object({
    occurredAt,
    /** As on a dispatch (D-126): online only, and a replay answers the transfer as it is now (200). */
    clientCommandId: clientCommandId.optional(),
    lines: z
      .array(
        z.object({
          lineId: z.string().uuid(),
          qty: positiveDecimalString(QTY_DP),
          /** What the sender saw as missing. When that is no longer so, part has been received since: refused, never added on top. */
          missingQty: positiveDecimalString(QTY_DP).optional(),
        }),
      )
      .min(1)
      .max(100),
  })
  .refine((v) => new Set(v.lines.map((l) => l.lineId)).size === v.lines.length, {
    message: 'Each line may appear only once',
    path: ['lines'],
  });
export type ReceiveRestInput = z.infer<typeof receiveRestSchema>;

export const cancelTransferSchema = z.object({ reason: reasonText });
export type CancelTransferInput = z.infer<typeof cancelTransferSchema>;

export const transferListQuerySchema = z.object({
  direction: z.enum(['incoming', 'outgoing']).optional(),
  status: z
    .enum(Object.values(TransferStatus) as [TransferStatusValue, ...TransferStatusValue[]])
    .optional(),
  projectId: z.string().uuid().optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type TransferListQuery = z.infer<typeof transferListQuerySchema>;

/** The projects a transfer may be sent to from `fromProjectId`. */
export const transferDestinationsQuerySchema = z.object({ fromProjectId: z.string().uuid() });
export type TransferDestinationsQuery = z.infer<typeof transferDestinationsQuerySchema>;
