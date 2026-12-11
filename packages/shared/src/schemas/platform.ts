import { z } from 'zod';
import { BillingInterval, PaymentMethod, PlanId, SubscriptionStatus } from '../enums';
import { emailField } from './auth';
import { invoiceSchema } from './billing';

/**
 * D-053: the platform-admin console. A separate realm from the tenant app: its own table
 * (`platform_admins`), its own token secret and audience, and no company session.
 */

/** The one-hour platform access token's lifetime, in seconds. There is no refresh token. */
export const PLATFORM_TOKEN_TTL_SECONDS = 3_600;

/** Whole KES, at most ten million in one entry: a typo guard, not a business rule. */
const amountKes = z.number().int().positive().max(10_000_000);
const reference = z.string().trim().min(1).max(100);
const paidAt = z.string().datetime({ offset: true });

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

export const platformLoginResultSchema = z
  .object({
    accessToken: z.string(),
    /** Seconds; always PLATFORM_TOKEN_TTL_SECONDS. Sign in again after it. */
    expiresIn: z.number().int().positive(),
    admin: platformAdminSchema,
  })
  .strict();
export type PlatformLoginResult = z.infer<typeof platformLoginResultSchema>;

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
    details: z.record(z.unknown()).optional(),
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
    openInvoiceTotalKes: z.number().int().nonnegative(),
    exportRequestedAt: z.string().datetime().nullable(),
    exportUsed: z.boolean(),
  })
  .strict();
export type PlatformCompanyRow = z.infer<typeof platformCompanyRowSchema>;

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
  })
  .strict();
export type PlatformPayment = z.infer<typeof platformPaymentSchema>;

/** `GET /platform/companies/:id`. */
export const platformCompanyDetailSchema = z
  .object({
    company: platformCompanyRowSchema,
    invoices: z.array(invoiceSchema),
    payments: z.array(platformPaymentSchema),
    /** The webhook events whose reference is one of this company's payment attempts. */
    paymentEvents: z.array(platformPaymentEventSchema),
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
    details: z.record(z.unknown()).nullable(),
    ip: z.string().nullable(),
    requestId: z.string().nullable(),
  })
  .strict();
export type PlatformAuditEntry = z.infer<typeof platformAuditEntrySchema>;

export const platformAuditListSchema = z
  .object({ items: z.array(platformAuditEntrySchema), nextCursor: z.string().nullable() })
  .strict();
export type PlatformAuditList = z.infer<typeof platformAuditListSchema>;
