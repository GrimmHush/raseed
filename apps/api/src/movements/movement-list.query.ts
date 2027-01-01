import { MovementType, calendarDay, type MovementTypeValue } from '@raseed/shared';
import { z } from 'zod';

/** `GET /movements` (M38, D-241). `from` and `to` are company-zone days, inclusive (D-024), as on the item card. */
export const movementListQuerySchema = z
  .object({
    projectId: z.string().uuid().optional(),
    itemId: z.string().uuid().optional(),
    type: z.enum(Object.values(MovementType) as [MovementTypeValue, ...MovementTypeValue[]]).optional(),
    from: calendarDay.optional(),
    to: calendarDay.optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: 'from must not be after to',
    path: ['from'],
  });
export type MovementListQuery = z.infer<typeof movementListQuerySchema>;
