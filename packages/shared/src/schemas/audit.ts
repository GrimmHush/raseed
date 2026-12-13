import { z } from 'zod';
import { instant } from './movement';

export const auditListQuerySchema = z
  .object({
    entity: z.string().trim().min(1).max(100).optional(),
    entityId: z.string().trim().min(1).max(100).optional(),
    actorId: z.string().uuid().optional(),
    /** D-109: one action code, e.g. USER_LOGIN_FAILED, to see a user's sign-in events with entity=User&entityId. */
    action: z.string().trim().min(1).max(100).optional(),
    from: instant.optional(),
    to: instant.optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: 'from must not be after to',
    path: ['from'],
  });
export type AuditListQuery = z.infer<typeof auditListQuerySchema>;
