import { z } from 'zod';
import { BillingInterval, PlanId, SubscriptionStatus } from '../enums';

/**
 * `GET /me`'s `company.subscription` (D-049): the subscription as resolved at the server's clock, not the
 * stored row. `writable` is false in READ_ONLY and CANCELLED; the server refuses writes and exports then.
 * Dates are ISO instants. Strict: the row's other columns (id, cancellation, export state) are not sent.
 */
export const meSubscriptionSchema = z
  .object({
    status: z.nativeEnum(SubscriptionStatus),
    planId: z.nativeEnum(PlanId),
    interval: z.nativeEnum(BillingInterval),
    trialEndsAt: z.string().datetime().nullable(),
    periodEndsAt: z.string().datetime().nullable(),
    graceEndsAt: z.string().datetime().nullable(),
    /** Whole days until the trial, period or grace ends (D-048). Null in READ_ONLY and CANCELLED. */
    daysLeft: z.number().int().nonnegative().nullable(),
    writable: z.boolean(),
  })
  .strict();
export type MeSubscription = z.infer<typeof meSubscriptionSchema>;
