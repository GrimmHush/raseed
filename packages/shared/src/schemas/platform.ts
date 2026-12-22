import { z } from 'zod';
import { BillingInterval, PaymentMethod, PlanId, SubscriptionStatus } from '../enums';
import { emailField } from './auth';
import { invoiceSchema } from './billing';
import { offsetDateTime } from './movement';
import { paddleBillingSchema } from './paddle-billing';

/**
 * D-053: the platform-admin console. A separate realm from the tenant app: its own table
 * (`platform_admins`), its own token secret and audience, and no company session.
 */

/** The one-hour platform access token's lifetime, in seconds. There is no refresh token. */
export const PLATFORM_TOKEN_TTL_SECONDS = 3_600;

/** Whole KES, at most ten million in one entry: a typo guard, not a business rule. */
const amountKes = z.number().int().positive().max(10_000_000);
const reference = z.string().trim().min(1).max(100);
const paidAt = offsetDateTime();

/** `POST /platform/auth/login`. The password is only capped, so a long body cannot burn argon2 CPU. */
export const platformLoginSchema = z
  .object({
    email: emailField,
    password: z.string().min(1).max(128),
  })
  .strict();
export type PlatformLoginInput = z.infer<typeof platformLoginSchema>;

/**
 * The create-admin CLI's input (`pnpm --filter @raseed/api platform:create-admin --email … --name …`,
 * password from `PLATFORM_ADMIN_PASSWORD`). There is no signup route. The password rule is the tenant one.
 */
export const platformAdminCreateSchema = z
  .object({
    email: emailField,
    name: z.string().trim().min(2).max(120),
    password: z.string().min(12).max(128),
  })
  .strict();
export type PlatformAdminCreateInput = z.infer<typeof platformAdminCreateSchema>;

export const platformAdminSchema =z.object({ id: z.string().uuid(), email: z.string(), name: z.string() }).strict();
export type PlatformAdmin = z.infer<typeof platformAdminSchema>;

/** A full platform session: the one-hour access token, issued only once the second factor has passed (M10 gap 7). */
export const platformSessionSchema = z
  .object({
    accessToken: z.string(),
    /** Seconds; always PLATFORM_TOKEN_TTL_SECONDS. Sign in again after it. */
    expiresIn: z.number().int().positive(),
    admin: platformAdminSchema,
  })
  .strict();
export type PlatformSession = z.infer<typeof platformSessionSchema>;

/** The two-step sign-in token's lifetime, in seconds (M10 gap 7). */
export const PLATFORM_MFA_TOKEN_TTL_SECONDS = 300;

/**
 * `POST /platform/auth/login` (M10 gap 7): the password step never returns a full token. `MFA_REQUIRED`: send a
 * code or a recovery code to /platform/auth/mfa/verify. `MFA_ENROLL_REQUIRED`: the admin has no authenticator
 * yet, so enrol through /platform/auth/mfa/enroll/start and /confirm (Ruling M10-b).
 */
export const platformLoginResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('MFA_REQUIRED'), mfaToken: z.string() }).strict(),
  z.object({ status: z.literal('MFA_ENROLL_REQUIRED'), mfaToken: z.string() }).strict(),
]);
export type PlatformLoginResult = z.infer<typeof platformLoginResultSchema>;

const mfaToken = z.string().min(1).max(2048);
/** Six digits; spaces a user may type between the groups are dropped. */
const totpCode = z
  .string()
  // abort: zod 3 made a failed check before a transform fatal (see catalog.ts).
  .max(16, { abort: true })
  .transform((v) => v.replace(/\s/g, ''))
  .pipe(z.string().regex(/^\d{6}$/));
const recoveryCode = z.string().trim().min(1).max(32);

/** `POST /platform/auth/mfa/enroll/start`, with an enrol-stage token. */
export const platformMfaEnrollStartSchema = z.object({ mfaToken }).strict();
export type PlatformMfaEnrollStartInput = z.infer<typeof platformMfaEnrollStartSchema>;

/** The new secret, for the QR code (`otpauthUri`) and for typing in by hand (`secret`, base32). Shown once. */
export const platformMfaEnrollStartResultSchema = z.object({ otpauthUri: z.string(), secret: z.string() }).strict();
export type PlatformMfaEnrollStartResult = z.infer<typeof platformMfaEnrollStartResultSchema>;

/** `POST /platform/auth/mfa/enroll/confirm`: the first code from the authenticator. */
export const platformMfaEnrollConfirmSchema = z.object({ mfaToken, code: totpCode }).strict();
export type PlatformMfaEnrollConfirmInput = z.infer<typeof platformMfaEnrollConfirmSchema>;

/** A full session plus the 10 single-use recovery codes, shown this once and never again (Ruling M10-c). */
export const platformMfaEnrollConfirmResultSchema = platformSessionSchema.extend({ recoveryCodes: z.array(z.string()) }).strict();
export type PlatformMfaEnrollConfirmResult = z.infer<typeof platformMfaEnrollConfirmResultSchema>;

/** `POST /platform/auth/mfa/verify`: exactly one of a code and a recovery code. */
export const platformMfaVerifySchema = z
  .object({ mfaToken, code: totpCode.optional(), recoveryCode: recoveryCode.optional() })
  .strict()
  .refine((v) => (v.code === undefined) !== (v.recoveryCode === undefined), {
    message: 'Send exactly one of code and recoveryCode',
    path: ['code'],
  });
export type PlatformMfaVerifyInput = z.infer<typeof platformMfaVerifySchema>;

/** A full session; `recoveryCodesRemaining` only when a recovery code was spent. */
export const platformMfaVerifyResultSchema = platformSessionSchema
  .extend({ recoveryCodesRemaining: z.number().int().min(0).optional() })
  .strict();
export type PlatformMfaVerifyResult = z.infer<typeof platformMfaVerifyResultSchema>;

/** The methods a platform admin records by hand. Card and M-Pesa arrive through the provider. */
export const MANUAL_PAYMENT_METHODS = [PaymentMethod.BANK_TRANSFER, PaymentMethod.OTHER] as const;

/** `POST /platform/companies/:id/payments`: a bank transfer (or other) against one invoice, through `applyPayment` (D-050). */
export const platformManualPaymentSchema = z
  .object({
    invoiceId: z.string().uuid(),
    amountKes,
    method: z.enum(MANUAL_PAYMENT_METHODS),
    reference,
    paidAt,
    note: z.string().trim().max(500).optional(),
  })
  .strict();
export type PlatformManualPaymentInput = z.infer<typeof platformManualPaymentSchema>;

/** The amounts the console suggests for a setup fee (HANDOVER section 5). The amount sent is whatever was entered. */
export const SETUP_FEE_SUGGESTIONS_KES = { withoutMigration: 20_000, withMigration: 30_000 } as const;

/** `POST /platform/companies/:id/setup-fee`: creates a PAID `SETUP_FEE` invoice with its payment. */
export const platformSetupFeeSchema = z
  .object({
    withMigration: z.boolean(),
    amountKes,
    reference,
    paidAt,
    /** Optional; BANK_TRANSFER when omitted. */
    method: z.enum(MANUAL_PAYMENT_METHODS).optional(),
  })
  .strict();
export type PlatformSetupFeeInput = z.infer<typeof platformSetupFeeSchema>;

/** What a recorded payment did (D-050). UNAPPLIED is a 200: the payment is kept, the invoice unchanged. */
export const platformPaymentResultSchema = z
  .object({
    outcome: z.enum(['APPLIED', 'UNAPPLIED']),
    paymentId: z.string().uuid(),
    invoiceId: z.string().uuid(),
    reason: z.string().optional(),
    details: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
export type PlatformPaymentResult = z.infer<typeof platformPaymentResultSchema>;

/** One row of `GET /platform/companies`. `status` is RESOLVED at the server's clock (D-048), never the stored column. */
export const platformCompanyRowSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string(),
    createdAt: z.string().datetime(),
    /** Null only for a company with no subscription row (a hand-made fixture). */
    status: z.nativeEnum(SubscriptionStatus).nullable(),
    planId: z.nativeEnum(PlanId).nullable(),
    interval: z.nativeEnum(BillingInterval).nullable(),
    /** The trial end while TRIALING, the period end otherwise. */
    trialEndsAt: z.string().datetime().nullable(),
    periodEndsAt: z.string().datetime().nullable(),
    graceEndsAt: z.string().datetime().nullable(),
    daysLeft: z.number().int().nonnegative().nullable(),
    cancelledAt: z.string().datetime().nullable(),
    /** M17 (O1): a scheduled cancel's effective instant ("Cancels on"); kept after it took effect. */
    cancelsAt: z.string().datetime().nullable(),
    openInvoiceTotalKes: z.number().int().nonnegative(),
    exportRequestedAt: z.string().datetime().nullable(),
    exportUsed: z.boolean(),
    /** M15 (C18, D-123): ISO 3166-1 alpha-2, or null (unknown: M-Pesa stays offered). */
    country: z.string().length(2).nullable(),
  })
  .strict();
export type PlatformCompanyRow = z.infer<typeof platformCompanyRowSchema>;

/** `PUT /platform/companies/:id/country` (M15, C18, D-123): set or clear a company's country. */
export const platformCompanyCountrySchema = z
  .object({ country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/).nullable() })
  .strict();
export type PlatformCompanyCountryInput = z.infer<typeof platformCompanyCountrySchema>;

export const platformCompanyListSchema = z.object({ companies: z.array(platformCompanyRowSchema) }).strict();
export type PlatformCompanyList = z.infer<typeof platformCompanyListSchema>;

/** A payment_events row (D-052): RECEIVED | APPLIED | UNAPPLIED | UNMATCHED | IGNORED. */
export const platformPaymentEventSchema = z
  .object({
    provider: z.string(),
    eventId: z.string(),
    reference: z.string().nullable(),
    outcome: z.string(),
    receivedAt: z.string().datetime(),
  })
  .strict();
export type PlatformPaymentEvent = z.infer<typeof platformPaymentEventSchema>;

export const platformPaymentSchema = z
  .object({
    id: z.string().uuid(),
    invoiceId: z.string().uuid(),
    amountKes: z.number().int().positive(),
    method: z.nativeEnum(PaymentMethod),
    provider: z.string().nullable(),
    providerRef: z.string().nullable(),
    paidAt: z.string().datetime(),
    recordedById: z.string().uuid().nullable(),
    platformAdminId: z.string().uuid().nullable(),
    note: z.string().nullable(),
    /** False when `applyPayment` kept it unapplied (a `PAYMENT_UNAPPLIED` audit); `unappliedReason` says why. */
    applied: z.boolean(),
    unappliedReason: z.string().nullable(),
    /**
     * M16 (M15 ruling 36): when a platform admin resolved this unapplied payment (a `PAYMENT_UNAPPLIED_RESOLVED`
     * platform audit row), and the note they gave. Both null while unresolved, and always for an applied payment.
     */
    resolvedAt: z.string().datetime().nullable(),
    resolvedNote: z.string().nullable(),
    /** M17c (C8): the KES refunded against this payment on record (`payment_refunds`, `billing:refund`); 0 when none. */
    refundedKes: z.number().int().nonnegative(),
  })
  .strict();
export type PlatformPayment = z.infer<typeof platformPaymentSchema>;

/**
 * `POST /platform/payments/:id/resolve` (M16, M15 ruling 36): an admin marks an unapplied payment dealt with (refunded,
 * or applied by hand some other way). The payment row is not changed (payments are insert-only): the marker is a
 * `PAYMENT_UNAPPLIED_RESOLVED` platform audit row carrying the note, and the Paystack reconciliation stops counting it.
 */
export const platformResolvePaymentSchema = z.object({ note: z.string().trim().min(1).max(500) }).strict();
export type PlatformResolvePaymentInput = z.infer<typeof platformResolvePaymentSchema>;

/** The answer of a resolve: which payment, of which company, and when. */
export const platformPaymentResolvedSchema = z
  .object({ paymentId: z.string().uuid(), companyId: z.string().uuid(), resolvedAt: z.string().datetime() })
  .strict();
export type PlatformPaymentResolved = z.infer<typeof platformPaymentResolvedSchema>;

/** `GET /platform/companies/:id`. */
export const platformCompanyDetailSchema = z
  .object({
    company: platformCompanyRowSchema,
    invoices: z.array(invoiceSchema),
    payments: z.array(platformPaymentSchema),
    /** The webhook events whose reference is one of this company's payment attempts. */
    paymentEvents: z.array(platformPaymentEventSchema),
    /** M31 (D-203): the card subscription and its payments through Paddle. `unapplied`: the payments that gave no access, by id. */
    paddle: paddleBillingSchema.extend({ subscriptionId: z.string().nullable(), unapplied: z.record(z.string(), z.string()) }).strict(),
    counts: z
      .object({
        projects: z.number().int().nonnegative(),
        activeProjects: z.number().int().nonnegative(),
        users: z.number().int().nonnegative(),
        activeUsers: z.number().int().nonnegative(),
        /** Seats on ACTIVE projects: the plan's seats per project plus each project's extra seats. */
        seatCapacity: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();
export type PlatformCompanyDetail = z.infer<typeof platformCompanyDetailSchema>;

/** `GET /platform/payment-events/unmatched`: events whose reference matched no payment attempt, so no company. */
export const platformUnmatchedEventsSchema = z.object({ events: z.array(platformPaymentEventSchema) }).strict();
export type PlatformUnmatchedEvents = z.infer<typeof platformUnmatchedEventsSchema>;

/**
 * M10 Task 5 (gap 12, Ruling M10-g): what `platform_audit_logs` records. APPEND-ONLY, like the error codes: a
 * stored row keeps its code forever, so a code is never renamed or removed. Each needs an en and an ar label in
 * the web's `platform.json` `audit.actions`.
 */
export const PLATFORM_AUDIT_ACTIONS = [
  'PLATFORM_SIGNED_IN',
  'PLATFORM_SIGN_IN_FAILED',
  'PLATFORM_MFA_ENROLLED',
  'PLATFORM_MFA_FAILED',
  'PLATFORM_RECOVERY_CODE_USED',
  'PLATFORM_MFA_RESET',
  'COMPANY_VIEWED',
  'PAYMENT_RECORDED',
  'SETUP_FEE_RECORDED',
  'EXPORT_SERVED',
  'EXPORT_RESET',
  'PLATFORM_ADMIN_DEACTIVATED',
  'PLATFORM_ADMIN_REACTIVATED',
  // M14 (D-109): the refusal that trips the per-account sign-in lock, once per window.
  'PLATFORM_SIGN_IN_LOCKED',
  // M15 (D-117): a price row added by the billing:set-price CLI.
  'PLAN_PRICE_SCHEDULED',
  // M15 (C18, D-123): the platform admin set or cleared a company's country.
  'PLATFORM_COMPANY_COUNTRY_SET',
  // M16 (M15 ruling 36): an unapplied payment marked resolved; `details: { paymentId, invoiceId, note }`. The row IS
  // the resolved state (payments are insert-only), read by the console and the Paystack reconciliation.
  'PAYMENT_UNAPPLIED_RESOLVED',
  // M16 Task 3 (O1, M16-e): a company deleted by the tenant:delete CLI; `details: { via, rule, since, exportUsed,
  // exportOffered, billingSaved, counts }` (row counts per tenant table, never a name). Written by the owner role.
  'COMPANY_DELETED',
  // M17c (C3): a Terms version published by the legal:publish CLI; `details: { via, version, effectiveAt, isMaterial }`.
  'TERMS_VERSION_PUBLISHED',
  // M19 (T4, D-180): a subscription changed by the billing:override CLI (HANDOVER item 15); `details: { via, by, reason,
  // ops, voidedInvoices }`. Null admin id; the tenant's own SUBSCRIPTION_OVERRIDDEN row carries no reason or operator.
  'SUBSCRIPTION_OVERRIDDEN',
  // M19 (T5, audit-24 row 30, ruling M19-f, D-181): four operator CLIs that wrote no row. Null admin id (the CLI has no
  // signed-in admin); `details` hold ids and counts only, never an email or a name. Written through
  // `recordPlatformAuditStrict`; for the two exports BEFORE anything reaches stdout, so an export with no row is never served.
  // platform:create-admin; `details: { via, targetAdminId }`.
  'PLATFORM_ADMIN_CREATED',
  // tenant:delete billing-export; `details: { via, invoices, payments, refunds }` (counts).
  'BILLING_EXPORT_SERVED',
  // privacy:user-export; `details: { via, companyId, targetUserId, targetAdminId }` (null where the person is not one).
  'PERSONAL_DATA_EXPORTED',
  // valuation:recompute --execute; `details: { via, companyId, itemId, ledgers, changedMovements, stopped }`.
  'VALUATION_RECOMPUTED',
] as const;
export type PlatformAuditAction = (typeof PLATFORM_AUDIT_ACTIONS)[number];

/** `GET /platform/audit`: newest first, keyset-paged by an opaque `(at, id)` cursor. */
export const platformAuditQuerySchema = z
  .object({
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
export type PlatformAuditQuery = z.infer<typeof platformAuditQuerySchema>;

/** One platform_audit_logs row. `admin` is null for a failed sign-in whose email matched no admin. */
export const platformAuditEntrySchema = z
  .object({
    id: z.string().uuid(),
    at: z.string().datetime(),
    /** A string, not the enum: a newer API's code must not fail an older console's parse. */
    action: z.string(),
    admin: z.object({ id: z.string().uuid(), name: z.string() }).strict().nullable(),
    companyId: z.string().uuid().nullable(),
    /** Null when the company no longer exists (the column has no foreign key). */
    companyName: z.string().nullable(),
    details: z.record(z.string(), z.unknown()).nullable(),
    ip: z.string().nullable(),
    requestId: z.string().nullable(),
  })
  .strict();
export type PlatformAuditEntry = z.infer<typeof platformAuditEntrySchema>;

export const platformAuditListSchema = z
  .object({ items: z.array(platformAuditEntrySchema), nextCursor: z.string().nullable() })
  .strict();
export type PlatformAuditList = z.infer<typeof platformAuditListSchema>;

/**
 * `GET /platform/metrics` (M18 Task 8; owner answer O1; rulings M18-a, M18-b and M18-c; D-172): how many weeks, newest
 * last, ending with the week in progress. Default 12, at most 26 (half a year).
 */
export const platformMetricsQuerySchema = z
  .object({ weeks: z.coerce.number().int().min(1).max(26).default(12) })
  .strict();
export type PlatformMetricsQuery = z.infer<typeof platformMetricsQuerySchema>;

/** A count, never negative. */
const count = z.number().int().nonnegative();
/** A share in [0, 1], or null when its denominator is 0 (or, for the rollup's numbers, when no company has a row). */
const share = z.number().min(0).max(1).nullable();

/**
 * One week of `GET /platform/metrics`. Counts, codes and derived ratios only, with no company id, name or user. They are
 * aggregates; with one reporting company they equal its figures. Definitions in `docs/analytics-events.md`. The companies in `JOBS_SKIP_COMPANY_IDS` (the synthetic
 * tenant) are left out of every number.
 *
 * Two kinds of number:
 * - **cohort** numbers, about the companies that signed up that week (their own zone's Monday), read from `companies`,
 *   `company_milestones` and PAID SUBSCRIPTION `invoices`: always present (0 for a week with no signup);
 * - **activity** numbers, summed over that week's `company_activity_weeks` rows: null when no company has a row for the
 *   week (`reportingCompanies` 0), because the rollup job had not run then (weeks before its first run are not
 *   backfilled), never 0.
 */
export const platformMetricsWeekSchema = z
  .object({
    /** The Monday the week starts on (YYYY-MM-DD): each company's row is keyed by the Monday in its own zone. */
    weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    // ---- the signup cohort
    signups: count,
    /** Of `signups`, the companies activated (M18-b: `company_milestones.activatedAt`, 10 storekeeper movements in 72 h). */
    activated: count,
    /** Of `signups`, the companies whose 72-hour window is still open and that are not activated yet. */
    activationPending: count,
    /** `activated / signups`; null with no signup. Read it with `activationPending`: an open window may still activate. */
    activationRate: share,
    /** Of `signups`, the companies with a PAID SUBSCRIPTION invoice (trial to paid), so far. */
    paid: count,
    trialToPaidRate: share,
    /** The median hours from signup to the first counted movement, over the cohort companies that have one; null if none. */
    medianHoursToFirstMovement: z.number().nonnegative().nullable(),
    /** Of `signups`, by the source the owner gave (M26, D-197); `UNKNOWN`: none given. Every key is always present. */
    signupsBySource: z
      .object({ SEARCH: count, SOCIAL: count, REFERRAL: count, SALES: count, OTHER: count, UNKNOWN: count })
      .strict(),
    // ---- the rollup (company_activity_weeks)
    /** Companies with a rollup row for the week: the denominator of everything below. */
    reportingCompanies: count,
    /** Companies with at least one counted movement in the week. */
    activeCompanies: count.nullable(),
    /** Storekeepers (current role) who recorded a counted movement, summed over the companies. */
    activeStorekeepers: count.nullable(),
    movements: count.nullable(),
    /** Projects with a counted movement, summed over the companies. */
    activeProjects: count.nullable(),
    /** `movements / activeProjects`; null with no active project. */
    movementsPerActiveProject: z.number().nonnegative().nullable(),
    /** Counted movements that came through the offline queue (`/sync/commands`). */
    movementsViaQueue: count.nullable(),
    viaQueueShare: share,
    /**
     * Offline-queue commands the server applied and refusals (REJECTED, but not SUBSCRIPTION_READ_ONLY; a retried command
     * counts again), summed over the companies (M26).
     */
    syncApplied: count.nullable(),
    syncRejected: count.nullable(),
    /** `syncRejected / (syncApplied + syncRejected)`; null when neither happened. */
    syncIssueRate: share,
    /**
     * Monthly recurring revenue, whole KES, at LIST price: the week's ACTIVE or GRACE companies, each its plan's price at
     * the week's end (annual ÷ 12) plus its extra seats on active projects. Extra projects are not included.
     */
    mrrKes: count.nullable(),
    /** MRR of companies with none the week before (a first payment, or a return). */
    newMrrKes: count.nullable(),
    /** The rise of companies that had MRR both weeks (a plan change, seats, or a list-price rise). */
    expansionMrrKes: count.nullable(),
    /** The fall of companies that had MRR both weeks. */
    contractionMrrKes: count.nullable(),
    /** MRR the week before of companies with none this week (cancelled, read-only, or back to a trial). */
    churnedMrrKes: count.nullable(),
    /** `SUBSCRIPTION_CANCELLED` rows (every cancel; an undo is not subtracted). */
    cancellations: count.nullable(),
    /**
     * Company-weeks with at least one cancel, by the reason code of the week's latest cancel (M18-a; never the note).
     * `NONE`: the latest cancel gave no reason. Null as `cancellations` is.
     */
    cancelReasons: z
      .object({
        TOO_EXPENSIVE: count,
        MISSING_FEATURE: count,
        TOO_HARD: count,
        PROJECT_FINISHED: count,
        SWITCHED_TOOL: count,
        OTHER: count,
        NONE: count,
      })
      .strict()
      .nullable(),
    /** KES refunded in the week (`payment_refunds`). */
    refundedKes: count.nullable(),
  })
  .strict();
export type PlatformMetricsWeek = z.infer<typeof platformMetricsWeekSchema>;

export const platformMetricsSchema = z
  .object({
    /** The server's clock when the numbers were read. */
    generatedAt: z.string().datetime(),
    /** Oldest first; the last is the week in progress. */
    weeks: z.array(platformMetricsWeekSchema),
  })
  .strict();
export type PlatformMetrics = z.infer<typeof platformMetricsSchema>;
