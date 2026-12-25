import { z } from 'zod';
import { EditRequestKind, EditRequestStatus, type EditRequestStatusValue } from '../enums';
import { createIssueSchema, reasonText } from './movement';

export const createEditRequestSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal(EditRequestKind.VOID),
    movementId: z.string().uuid(),
    reason: reasonText,
  }),
  z.object({
    kind: z.literal(EditRequestKind.CORRECT),
    movementId: z.string().uuid(),
    reason: reasonText,
    /** Validated by the service against the target movement's type. Required, but any shape here. */
    replacement: z.unknown().refine((v) => v !== undefined, { message: 'Required' }),
  }),
  /**
   * An over-plan issue held for a stores manager (D-026). It names no movement: the issue is
   * written on approval, from `proposed`, which is parsed here as the issue body it will become.
   */
  z.object({
    kind: z.literal(EditRequestKind.ISSUE),
    reason: reasonText,
    proposed: createIssueSchema,
  }),
]);
export type CreateEditRequestInput = z.infer<typeof createEditRequestSchema>;

export const decideEditRequestSchema = z.object({ note: z.string().trim().max(1000).optional() });
export type DecideEditRequestInput = z.infer<typeof decideEditRequestSchema>;

/** The decided requests on the requester's screen (D-219). An id that is not theirs is ignored, never confirmed. */
export const editRequestsSeenSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(100) });
export type EditRequestsSeenInput = z.infer<typeof editRequestsSeenSchema>;

export const editRequestListQuerySchema = z.object({
  status: z
    .enum(Object.values(EditRequestStatus) as [EditRequestStatusValue, ...EditRequestStatusValue[]])
    .optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type EditRequestListQuery = z.infer<typeof editRequestListQuerySchema>;
