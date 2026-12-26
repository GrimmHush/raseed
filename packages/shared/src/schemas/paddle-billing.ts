import { z } from 'zod';
import { BillingInterval, PlanId } from '../enums';

/** Amounts are in the currency's smallest unit (cents). */
export const paddlePreviewSchema = z
  .object({
    currency: z.string().length(3),
    netMinor: z.number().int(),
    taxMinor: z.number().int(),
    totalMinor: z.number().int(),
    /** The rest of the period costs less than a card can be charged, so today's charge is the smallest one (D-204). */
    atMinimum: z.boolean(),
    /** The next regular payment, tax included; null when none is due. */
    nextTotalMinor: z.number().int().nullable(),
    nextBilledAt: z.string().datetime().nullable(),
    /** Nothing is charged today: the change starts at `nextBilledAt` (D-227). */
    atRenewal: z.boolean().optional(),
  })
  .strict();
export type PaddlePreview = z.infer<typeof paddlePreviewSchema>;

export const paddlePaymentSchema = z
  .object({
    id: z.string().uuid(),
    invoiceNumber: z.string().nullable(),
    /** Paddle's word for why it was taken: `api`, `subscription_recurring`, `subscription_update`, ... */
    origin: z.string(),
    currency: z.string().length(3),
    netMinor: z.number().int(),
    taxMinor: z.number().int(),
    totalMinor: z.number().int(),
    paidAt: z.string().datetime(),
    /** Refunds, credits and chargebacks of it, with Paddle's status (`approved`, `pending_approval`, `rejected`). */
    adjustments: z.array(z.object({ action: z.string(), status: z.string(), totalMinor: z.number().int() }).strict()),
  })
  .strict();
export type PaddlePayment = z.infer<typeof paddlePaymentSchema>;

/** The company's card subscription and its payments, newest first (at most PADDLE_PAYMENTS_SHOWN). */
export const paddleBillingSchema = z
  .object({
    subscription: z
      .object({
        status: z.enum(['active', 'past_due', 'paused', 'trialing']),
        nextBilledAt: z.string().datetime().nullable(),
        cancelsAt: z.string().datetime().nullable(),
        /** The billing period it renews on, when that is another than today's (D-227). */
        nextInterval: z.nativeEnum(BillingInterval).nullable().optional(),
        /** What the company has from its next payment, when that is not what it has today (D-229). */
        next: z
          .object({
            planId: z.nativeEnum(PlanId),
            interval: z.nativeEnum(BillingInterval),
            extraProjects: z.number().int(),
            extraSeats: z.number().int(),
            /** The projects whose extra seats change, with how many each then has. */
            seats: z.array(z.object({ projectId: z.string().uuid(), name: z.string(), extraSeats: z.number().int() }).strict()),
          })
          .strict()
          .nullable()
          .optional(),
      })
      .strict()
      .nullable(),
    /** The card the subscription is charged to (D-221): Paddle's word for the brand, and the last four digits. Absent on the console. */
    card: z.object({ type: z.string(), last4: z.string() }).strict().nullable().optional(),
    payments: z.array(paddlePaymentSchema),
    /** The subscription that paid for this period is over at Paddle: its cancel cannot be undone. Absent on the console. */
    ended: z.boolean().optional(),
  })
  .strict();
export type PaddleBilling = z.infer<typeof paddleBillingSchema>;
export const PADDLE_PAYMENTS_SHOWN = 100;
