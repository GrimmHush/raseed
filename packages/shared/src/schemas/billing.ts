import { z } from 'zod';
import { BillingInterval, InvoiceKind, InvoiceStatus, PlanId, SubscriptionStatus } from '../enums';
import { paddleBillingSchema } from './paddle-billing';
import { EXTRA_SEATS_MAX } from './project';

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

/** The invoice kinds a company can create itself; SETUP_FEE is the platform admin's (D-053). */
const quotableKind = z.enum([InvoiceKind.SUBSCRIPTION, InvoiceKind.UPGRADE, InvoiceKind.EXTRA_SEAT, InvoiceKind.EXTRA_PROJECT]);
const planId = z.nativeEnum(PlanId);
const interval = z.nativeEnum(BillingInterval);
/** Extra seats bought in one purchase (D-050). */
export const EXTRA_SEATS_PURCHASE_MAX = 50;
const seatQty = z.number().int().min(1).max(EXTRA_SEATS_PURCHASE_MAX);

/** `POST /billing/checkout` (D-050): a new period. In ACTIVE the plan must stay the current one. */
export const checkoutSchema = z.object({ planId, interval }).strict();
export type CheckoutInput = z.infer<typeof checkoutSchema>;

/** `POST /billing/upgrade` (D-050, ACTIVE only): a larger plan for the rest of the period. */
export const upgradeSchema = z.object({ planId }).strict();
export type UpgradeInput = z.infer<typeof upgradeSchema>;

/** `POST /billing/extra-seats` (D-050, ACTIVE only): seats for one project for the rest of the period. */
export const extraSeatsPurchaseSchema = z.object({ projectId: z.string().uuid(), qty: seatQty }).strict();
export type ExtraSeatsPurchaseInput = z.infer<typeof extraSeatsPurchaseSchema>;

/** `PUT /billing/extra-seats` (D-233): sets one project's count, by the same rules as `PUT /billing/extra-projects`. */
export const extraSeatsSetSchema = z.object({ projectId: z.string().uuid(), extraSeats: z.number().int().min(0).max(EXTRA_SEATS_MAX) }).strict();
export type ExtraSeatsSetInput = z.infer<typeof extraSeatsSetSchema>;

/** Extra projects bought in one purchase (M8). */
export const EXTRA_PROJECTS_PURCHASE_MAX = 50;
/** The most extra projects a subscription can carry (M8): the PUT's maximum and the purchases' total (T4-b). */
export const EXTRA_PROJECTS_MAX = 500;

/** `POST /billing/extra-projects` (M8 R4, ACTIVE only): projects beyond the plan's limit for the rest of the period. */
export const extraProjectsPurchaseSchema = z.object({ qty: z.number().int().min(1).max(EXTRA_PROJECTS_PURCHASE_MAX) }).strict();
export type ExtraProjectsPurchaseInput = z.infer<typeof extraProjectsPurchaseSchema>;

/**
 * `PUT /billing/extra-projects` (M8 R4): set the count. A raise is free only while TRIALING (outside the
 * trial it is bought; in READ_ONLY and CANCELLED it is refused SUBSCRIPTION_READ_ONLY); a lower is allowed in
 * every status, READ_ONLY and CANCELLED included (T4-a), whenever the ACTIVE projects still fit.
 */
export const extraProjectsSetSchema = z.object({ extraProjects: z.number().int().min(0).max(EXTRA_PROJECTS_MAX) }).strict();
export type ExtraProjectsSetInput = z.infer<typeof extraProjectsSetSchema>;

/** The most extra seats taken off one project in one change. */
export const FEWER_SEATS_MAX = 500;

function buildPaddleChange() {
  /** The renewal the confirmed preview counted to: once it has passed, the same change costs far more (D-204). */
  const previewed = { nextBilledAt: z.string().datetime().nullish() };
  /** When more starts (D-229): now, for the rest of the period, or with the next payment. Left out: now. */
  const when = z.enum(['NOW', 'RENEWAL']).optional();
  const qty = (max: number) => z.number().int().min(1).max(max);
  return z.discriminatedUnion('kind', [
    // Another `interval` starts when the paid period ends, and so does a smaller plan. Left out, it stays as it is.
    // `extraProjects` (D-231): how many stay from the next payment, when the plan now covers some. Never more than there are.
    z.object({ kind: z.literal('PLAN'), planId, interval: z.nativeEnum(BillingInterval).optional(), extraProjects: z.number().int().min(0).max(EXTRA_PROJECTS_MAX).optional(), when, ...previewed }).strict(),
    z.object({ kind: z.literal('EXTRA_SEATS'), projectId: z.string().uuid(), qty: qty(EXTRA_SEATS_PURCHASE_MAX), when, ...previewed }).strict(),
    z.object({ kind: z.literal('EXTRA_PROJECTS'), qty: qty(EXTRA_PROJECTS_PURCHASE_MAX), when, ...previewed }).strict(),
    // Less always waits for the next payment: what is paid for is kept until then.
    z.object({ kind: z.literal('FEWER_SEATS'), projectId: z.string().uuid(), qty: qty(FEWER_SEATS_MAX), ...previewed }).strict(),
    z.object({ kind: z.literal('FEWER_PROJECTS'), qty: qty(EXTRA_PROJECTS_MAX), ...previewed }).strict(),
    // Takes back everything that waits.
    z.object({ kind: z.literal('KEEP'), ...previewed }).strict(),
  ]);
}
/**
 * M31 (D-203), D-229: a change to a card subscription. `POST /billing/paddle/change` makes it and charges for what starts
 * now; `POST /billing/paddle/change/preview` answers what that charge would be, and the next one. Marked pure because only
 * the API checks it: the web's first download leaves it out.
 */
export const paddleChangeSchema = /* @__PURE__ */ buildPaddleChange();
export type PaddleChangeInput = z.infer<typeof paddleChangeSchema>;

/** `POST /billing/plan` (D-048, D-051): a free plan change in the trial, or a downgrade while ACTIVE. */
export const planChangeSchema = z.object({ planId }).strict();
export type PlanChangeInput = z.infer<typeof planChangeSchema>;

/**
 * M18 (owner answer O7, ruling M18-a, D-168): why a company cancels, asked on the cancel card. Codes only; the platform
 * metrics count them. Append-only: a stored code is never renamed (it lives in the append-only audit trail).
 */
export const CANCEL_REASONS = ['TOO_EXPENSIVE', 'MISSING_FEATURE', 'TOO_HARD', 'PROJECT_FINISHED', 'SWITCHED_TOOL', 'OTHER'] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];
/** The longest cancellation note (owner answer Q1 = A): it is kept for good in the append-only audit row. */
export const CANCEL_NOTE_MAX = 300;

/**
 * `POST /billing/cancel` (D-051): the body must confirm. M18 (O7, M18-a): an optional reason code and an optional short
 * note (trimmed, 1 to 300 characters), both stored in the SUBSCRIPTION_CANCELLED audit row's `after`. An older client's
 * `{ confirm: true }` still passes.
 */
export const cancelSchema = z
  .object({
    confirm: z.literal(true),
    reason: z.enum(CANCEL_REASONS).optional(),
    note: z.string().trim().min(1).max(CANCEL_NOTE_MAX).optional(),
  })
  .strict();
export type CancelInput = z.infer<typeof cancelSchema>;

/**
 * `GET /billing/quote` (D-050): what an invoice of this kind would cost now. Creates nothing. Query
 * strings arrive as text, so `qty` is coerced. Each kind names the fields it needs.
 */
export const billingQuoteQuerySchema = z
  .object({
    kind: quotableKind,
    planId: planId.optional(),
    interval: interval.optional(),
    projectId: z.string().uuid().optional(),
    qty: z.coerce.number().pipe(seatQty).optional(),
  })
  .strict()
  .superRefine((q, ctx) => {
    const need = (field: keyof typeof q) => {
      if (q[field] === undefined) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: 'required' });
    };
    if (q.kind === InvoiceKind.SUBSCRIPTION) (['planId', 'interval'] as const).forEach(need);
    if (q.kind === InvoiceKind.UPGRADE) need('planId');
    if (q.kind === InvoiceKind.EXTRA_SEAT) (['projectId', 'qty'] as const).forEach(need);
    if (q.kind === InvoiceKind.EXTRA_PROJECT) need('qty');
  });
export type BillingQuoteQuery = z.infer<typeof billingQuoteQuerySchema>;

/** Shown as `INV-000123` (D-050). */
export function formatInvoiceNumber(n: number): string {
  return `INV-${String(n).padStart(6, '0')}`;
}

/** A row of the platform price list (`GET /billing/plans`). Prices are whole KES and come from the database. */
export const billingPlanSchema = z
  .object({
    id: planId,
    monthlyPriceKes: z.number().int().nonnegative(),
    annualPriceKes: z.number().int().nonnegative(),
    maxProjects: z.number().int().positive().nullable(),
    seatsPerProject: z.number().int().positive(),
    extraSeatPriceKes: z.number().int().nonnegative(),
    /** The MONTHLY price of one extra project, on every plan (M8). */
    extraProjectPriceKes: z.number().int().nonnegative(),
    /** USD reference prices, whole dollars, display only: invoices and charges stay in KES (M8 R6). */
    monthlyPriceUsd: z.number().int().nonnegative(),
    annualPriceUsd: z.number().int().nonnegative(),
    extraSeatPriceUsd: z.number().int().nonnegative(),
    extraProjectPriceUsd: z.number().int().nonnegative(),
  })
  .strict();
export type BillingPlan = z.infer<typeof billingPlanSchema>;

export const invoiceSchema = z
  .object({
    id: z.string().uuid(),
    number: z.number().int().positive(),
    /** `INV-000123`. */
    displayNumber: z.string(),
    kind: z.nativeEnum(InvoiceKind),
    status: z.nativeEnum(InvoiceStatus),
    amountKes: z.number().int().nonnegative(),
    /** What paying it does: `{ planId, interval, ... }` per kind (D-050). */
    effect: z.record(z.string(), z.unknown()),
    description: z.string(),
    createdAt: z.string().datetime(),
    paidAt: z.string().datetime().nullable(),
    voidedAt: z.string().datetime().nullable(),
  })
  .strict();
export type Invoice = z.infer<typeof invoiceSchema>;

/** `GET /billing/quote`: the amount, and for a new period the dates it would cover if paid now. */
export const billingQuoteSchema = z
  .object({
    kind: quotableKind,
    amountKes: z.number().int().nonnegative(),
    planId,
    interval,
    periodStartsAt: z.string().datetime().nullable(),
    periodEndsAt: z.string().datetime().nullable(),
  })
  .strict();
export type BillingQuote = z.infer<typeof billingQuoteSchema>;

/** `GET /billing/summary`: the resolved subscription, its plan, usage, and the open invoices. */
export const billingSummarySchema = z
  .object({
    subscription: meSubscriptionSchema
      .extend({
        cancelledAt: z.string().datetime().nullable(),
        /** M17 (O1): when a scheduled cancel takes effect (full access until then); null when none is scheduled. */
        cancelsAt: z.string().datetime().nullable(),
        exportRequestedAt: z.string().datetime().nullable(),
        exportUsed: z.boolean(),
        /** Projects bought beyond the plan's limit (M8). */
        extraProjects: z.number().int().nonnegative(),
      })
      .strict(),
    plan: billingPlanSchema,
    usage: z
      .object({
        projects: z.object({ used: z.number().int().nonnegative(), max: z.number().int().positive().nullable() }).strict(),
        seats: z.array(
          z
            .object({
              projectId: z.string().uuid(),
              name: z.string(),
              used: z.number().int().nonnegative(),
              total: z.number().int().nonnegative(),
              extraSeats: z.number().int().nonnegative(),
            })
            .strict(),
        ),
      })
      .strict(),
    openInvoices: z.array(invoiceSchema),
    /** M15 (C18, D-123): the methods the pay form offers this company, in display order (`paymentMethodsFor`). */
    paymentMethods: z.array(z.enum(['MPESA', 'CARD'])),
    /** M31 (D-203): the card subscription and its payments, when Paddle takes them; null otherwise. */
    paddle: paddleBillingSchema.nullable(),
  })
  .strict();
export type BillingSummary = z.infer<typeof billingSummarySchema>;

/** A method the pay endpoint takes (D-052). */
export type PayMethod = 'MPESA' | 'CARD';

/**
 * M15 (C18, D-123): M-Pesa is offered unless the company's country is set and is not KE; a null country keeps today's
 * behaviour (offered). Card is always offered. The pay endpoint refuses MPESA by the same rule.
 */
export function paymentMethodsFor(country: string | null): PayMethod[] {
  return country === null || country === 'KE' ? ['MPESA', 'CARD'] : ['CARD'];
}

/**
 * The hold on a second Pay for the same company (C14, D-123; fix round 1: per company, 180 s, the M-Pesa
 * approval window), in milliseconds. Also the age past which a verify `abandoned` counts as failed.
 */
export const PAYMENT_HOLD_MS = 180_000;

/**
 * `GET /billing/invoices/:id/attempt` (M15, C21, D-123): how the invoice's latest payment attempt stands.
 * NONE: no attempt yet. PAID: the invoice is paid. FAILED: the attempt is known to have failed (`reason` is the
 * provider's text, when it gave one). PENDING: anything else, including a provider that could not be asked.
 */
export const paymentAttemptStatusSchema = z
  .object({
    status: z.enum(['NONE', 'PENDING', 'FAILED', 'PAID']),
    reason: z.string().max(60).nullable(),
  })
  .strict();
export type PaymentAttemptStatus = z.infer<typeof paymentAttemptStatusSchema>;

/**
 * `POST /billing/invoices/:id/pay` (D-052): start paying an OPEN invoice through the configured provider.
 * `phone` is the M-Pesa number; `email` is needed only when the provider requires one and the user has none
 * (`BILLING_EMAIL_REQUIRED`).
 */
export const payInvoiceSchema = z
  .object({
    method: z.enum(['MPESA', 'CARD']),
    phone: z.string().trim().min(9).max(20).regex(/^\+?[0-9 ]+$/).optional(),
    email: z.string().trim().email().max(254).optional(),
  })
  .strict();
export type PayInvoiceInput = z.infer<typeof payInvoiceSchema>;

/** What the pay endpoint answers: an M-Pesa prompt was sent to the phone, or a checkout page to open. */
export const payInvoiceResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('STK_SENT') }).strict(),
  z.object({ kind: z.literal('REDIRECT'), url: z.string().url() }).strict(),
]);
export type PayInvoiceResult = z.infer<typeof payInvoiceResultSchema>;

/** `POST /billing/fake/complete` (D-052, fake provider only): completes the attempt with this reference. */
export const fakeCompleteSchema = z.object({ ref: z.string().min(1).max(100) }).strict();
export type FakeCompleteInput = z.infer<typeof fakeCompleteSchema>;
