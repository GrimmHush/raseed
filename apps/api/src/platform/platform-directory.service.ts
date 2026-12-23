import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PlatformAuditAction } from '@raseed/shared';
import { decodeCursor, encodeCursor } from '../audit/audit.service';
import { safeTrace } from '../common/errors/safe-error';
import { PrismaService } from '../prisma/prisma.service';

/**
 * The platform audit action that marks an unapplied payment resolved (M16, M15 ruling 36). A const, not an `action:`
 * literal: the tenant audit-label scanner (web locales/auditActions.test.ts) reads `action: '...'` values in this tree.
 */
export const UNAPPLIED_RESOLVED_ACTION = 'PAYMENT_UNAPPLIED_RESOLVED' satisfies PlatformAuditAction;

/** A `PAYMENT_UNAPPLIED_RESOLVED` marker as its readers use it: when, and the admin's note. */
export interface UnappliedResolution {
  at: Date;
  note: string | null;
}

/** The tenant an incoming payment reference belongs to, found before any tenant context exists. */
export interface AttemptOwner {
  companyId: string;
  invoiceId: string;
}

/** A company as the console lists it: the stored subscription row, resolved by the caller (D-048). */
export interface DirectoryCompany {
  id: string;
  name: string;
  createdAt: Date;
  /** M15 (C18): ISO 3166-1 alpha-2, or null. */
  country: string | null;
  subscription: {
    planId: string;
    interval: 'MONTHLY' | 'ANNUAL';
    status: 'TRIALING' | 'ACTIVE' | 'GRACE' | 'READ_ONLY' | 'CANCELLED';
    trialEndsAt: Date | null;
    periodEndsAt: Date | null;
    graceEndsAt: Date | null;
    cancelledAt: Date | null;
    cancelsAt: Date | null;
    exportUsed: boolean;
    exportRequestedAt: Date | null;
  } | null;
}

export interface DirectoryPaymentEvent {
  provider: string;
  eventId: string;
  reference: string | null;
  outcome: string;
  receivedAt: Date;
}

/** A platform_admins row. `passwordHash` leaves this service only for the login check. */
export interface DirectoryAdmin {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  active: boolean;
  sessionVersion: number;
  /** Set once the admin has enrolled an authenticator (M10 gap 7): the sign-in then asks for a code, else enrols. */
  totpEnabledAt: Date | null;
}

/** An admin's two-step state, for the MFA routes only (M10 gap 7). The secrets are AES-GCM blobs, never plaintext. */
export interface DirectoryAdminMfa {
  id: string;
  email: string;
  name: string;
  active: boolean;
  sessionVersion: number;
  totpSecretEnc: string | null;
  totpPendingEnc: string | null;
  totpEnabledAt: Date | null;
  totpLastStep: bigint | null;
}

/** One admin as `platform:admin list` shows them: no hash, secret or recovery code. */
export interface DirectoryAdminSummary {
  id: string;
  email: string;
  active: boolean;
  mfaEnrolled: boolean;
  createdAt: Date;
}

/** The price columns of a `plan_prices` row (KES whole shillings, USD whole dollars). */
export interface DirectoryPlanPriceInput {
  planId: string;
  effectiveFrom: Date;
  monthlyPriceKes: number;
  annualPriceKes: number;
  extraSeatPriceKes: number;
  extraProjectPriceKes: number;
  monthlyPriceUsd: number;
  annualPriceUsd: number;
  extraSeatPriceUsd: number;
  extraProjectPriceUsd: number;
  createdBy: string;
}

/** One `company_activity_weeks` row as the platform metrics read it (M18 Task 8): counts, codes, a plan and a status. */
export interface DirectoryActivityWeek {
  companyId: string;
  /** YYYY-MM-DD: the Monday in the company's zone. */
  weekStart: string;
  status: 'TRIALING' | 'ACTIVE' | 'GRACE' | 'READ_ONLY' | 'CANCELLED' | null;
  planId: string | null;
  interval: 'MONTHLY' | 'ANNUAL' | null;
  extraSeats: number;
  activeProjects: number;
  activeStorekeepers: number;
  movements: number;
  movementsViaQueue: number;
  cancellations: number;
  cancelReason: string | null;
  refundedKes: number;
  syncApplied: number;
  syncRejected: number;
}

/** A `plan_prices` row as the CLI reads it. */
export interface DirectoryPlanPrice extends DirectoryPlanPriceInput {
  id: string;
  createdAt: Date;
}

export interface PaymentEventInput {
  provider: string;
  eventId: string;
  reference: string | null;
  outcome: string;
}

/** One platform_audit_logs row to write (M10 Task 5). Never a typed email, password or code. */
export interface PlatformAuditInput {
  /** Null for a failed sign-in whose email matched no admin (Ruling M10-g). */
  platformAdminId: string | null;
  action: PlatformAuditAction;
  companyId?: string;
  details?: Prisma.InputJsonObject;
  ip?: string;
  requestId?: string;
}

/** A platform_audit_logs row as the console lists it, with the admin's name (null when the row has no admin). */
export interface DirectoryAuditRow {
  id: string;
  at: Date;
  action: string;
  admin: { id: string; name: string } | null;
  companyId: string | null;
  details: Prisma.JsonValue;
  ip: string | null;
  requestId: string | null;
}

/**
 * CROSS-TENANT. Every read and write here runs on prisma.unsafeCrossTenantPlatform -- the
 * raseed_platform role (docs/DECISIONS.md D-055) -- which sees companies, subscriptions,
 * invoices, payments and payment_attempts IN EVERY COMPANY, with no tenant context and no
 * tenancy extension. Nothing here is filtered by Row Level Security the way the rest of the
 * application is; a query written here without a WHERE clause returns every tenant's rows.
 *
 * This file is the ONLY place that name may be read. The shared lint config (eslint-shared.cjs) bans it by
 * PROPERTY NAME everywhere (aliasing, destructuring and `app.get(PrismaService)` included), and
 * apps/api/eslint.config.mjs lifts that ban for this one file -- while keeping the ban on
 * `unsafeCrossTenantAuth` in force here, as this file's ban stays in force in auth.service.ts.
 *
 * The role reads tenant tables but writes none (Ruling P-7): a tenant write that a platform
 * action causes -- a manual payment, a setup fee, the export flag -- goes through BillingService
 * or PlatformService inside runInTenant, as the app role in a system context. What it writes is
 * platform-global: payment_events, platform_admins and (insert-only) platform_audit_logs.
 *
 * prisma.unsafeCrossTenantPlatform has THIRTY-SIX call sites in this file, each marked
 * "cross-tenant call N of 36": findAttemptByRef (1), recordEvent (2), updateEventOutcome (3),
 * listCompanies (4), openInvoiceTotals (5), listEvents (6), findAdmin (7), createAdmin (8), findAdminSession (9),
 * insertPlatformAudit (10; behind recordPlatformAudit and recordPlatformAuditStrict), listPlatformAudit (11), and the MFA state of M10 Task 7: findAdminMfa (12),
 * setPendingTotp (13), confirmTotp (14), claimTotpStep (15), spendRecoveryCode (16), resetMfa (17), and the CLI's admin maintenance of M11 Task 7: listAdmins (18),
 * deactivateAdmin (19), reactivateAdmin (20), and the price CLI of M15 Task 2: listPlanPrices (21), insertPlanPrice (22),
 * and the job route of M15 Task 6: listCompanyIdsAfter (23), and the Paystack reconciliation of M15 Task 8:
 * findAttemptOwners (24), and the unapplied-payment resolve of M16 Task 2: findPaymentCompany (25), listUnappliedResolutions (26),
 * recordUnappliedResolution (27), and the terms CLI of M17c (C3): latestTermsVersion (28), insertTermsVersion (29), and the Resend
 * webhook of M17c (C4): findTermsEmailSendCompany (30), and the platform metrics of M18 Task 8 (D-172): listMetricsCompanies (31),
 * listMetricsMilestones (32), listPaidSubscriptionCompanies (33), listActivityWeeks (34), and the Paddle
 * webhook of M31 (D-201): findProviderCompany (35 and 36).
 * Adding one costs nothing but a reviewer's attention -- keep this count honest. A new method
 * that reads a tenant table must say why it cannot run inside runInTenant instead. (Only 1, 4, 5, 23, 24, 25, 30, 31-34, 35 and 36
 * read tenant tables: 4, 5, 23, 24 and 31-34 span every company, which no tenant context can do (31-34 are the
 * metrics' totals over every company: the count-only rollups M18-c lets this role read, and companies and invoices); 1, 25, 30, 35 and 36 find which
 * company a key belongs to, before any tenant context exists: 1 a payment reference (the Paystack webhook), 25 a payment
 * id (the resolve route is given no company), 30 a Resend message id (the Resend webhook; the platform role may read
 * only id, companyId and providerMessageId of terms_email_sends), 35 and 36 a Paddle transaction or subscription. The console's per-company detail reads through
 * runInTenant, D-053.)
 */
@Injectable()
export class PlatformDirectoryService {
  private readonly logger = new Logger(PlatformDirectoryService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Which company and invoice a provider's payment reference belongs to. A webhook arrives with
   * no tenant, so this lookup is the reason the role exists. `null` for an unknown reference.
   */
  async findAttemptByRef(provider: string, providerRef: string): Promise<AttemptOwner | null> {
    // cross-tenant call 1 of 36 (payment_attempts, SELECT by the unique (provider, providerRef)).
    const attempt = await this.prisma.unsafeCrossTenantPlatform.paymentAttempt.findUnique({
      where: { provider_providerRef: { provider, providerRef } },
      select: { companyId: true, invoiceId: true },
    });
    return attempt ? { companyId: attempt.companyId, invoiceId: attempt.invoiceId } : null;
  }

  /**
   * M31 (D-201): which company a Paddle event belongs to: by the transaction, else the subscription, else the reference our
   * server put on the checkout. Null when none is known. The webhook has no tenant, and the platform role may read only
   * the ids of these two tables.
   */
  async findProviderCompany(
    provider: string,
    key: { transactionId: string | null; subscriptionId: string | null; reference: string | null },
  ): Promise<string | null> {
    const byTransaction = async (where: { transactionId: string } | { reference: string }) =>
      // cross-tenant call 35 of 36 (provider_transactions, SELECT companyId by a unique key).
      this.prisma.unsafeCrossTenantPlatform.providerTransactionRecord.findFirst({ where: { provider, ...where }, select: { companyId: true } });
    const bySubscription = async (subscriptionId: string) =>
      // cross-tenant call 36 of 36 (provider_subscriptions, SELECT companyId by a unique key).
      this.prisma.unsafeCrossTenantPlatform.providerSubscription.findFirst({ where: { provider, subscriptionId }, select: { companyId: true } });
    const found =
      (key.transactionId ? await byTransaction({ transactionId: key.transactionId }) : null) ??
      (key.subscriptionId ? await bySubscription(key.subscriptionId) : null) ??
      (key.reference ? await byTransaction({ reference: key.reference }) : null);
    return found?.companyId ?? null;
  }

  /**
   * Records a webhook event in payment_events, keyed (provider, eventId). A replay of the same
   * event inserts nothing and leaves the first row untouched: `inserted: false`. Derived from the
   * affected-row count of an ON CONFLICT DO NOTHING insert, not from a P2002, whose meta.target
   * is always null here (D-004).
   */
  async recordEvent(event: PaymentEventInput): Promise<{ inserted: boolean }> {
    // cross-tenant call 2 of 36 (payment_events, platform-global; INSERT ... ON CONFLICT DO NOTHING).
    const { count } = await this.prisma.unsafeCrossTenantPlatform.paymentEvent.createMany({
      data: [{ provider: event.provider, eventId: event.eventId, reference: event.reference, outcome: event.outcome }],
      skipDuplicates: true,
    });
    return { inserted: count === 1 };
  }

  /**
   * Sets the outcome of a recorded event once the tenant transaction has committed.
   *
   * Unconditional (no `onlyIf`): THROWS when no row matches (D-052, Task 5a review). The webhook flow
   * always records RECEIVED first, so a missing row is a bug, not a case to paper over with an upsert;
   * the webhook then answers 500 and the provider retries, which the payment row keeps idempotent (A1).
   *
   * With `onlyIf`, the row changes only while its outcome is still that value, and the result says
   * whether it did; no throw. A replay uses it to fill in an outcome a crash lost (RECEIVED) without
   * overwriting one already written.
   */
  async updateEventOutcome(provider: string, eventId: string, outcome: string, opts?: { onlyIf: string }): Promise<boolean> {
    // cross-tenant call 3 of 36 (payment_events, platform-global; UPDATE one row by its key).
    const { count } = await this.prisma.unsafeCrossTenantPlatform.paymentEvent.updateMany({
      where: { provider, eventId, ...(opts ? { outcome: opts.onlyIf } : {}) },
      data: { outcome },
    });
    if (opts) return count === 1;
    if (count !== 1) throw new Error(`payment event ${provider}/${eventId} was not recorded; cannot set outcome ${outcome}`);
    return true;
  }

  // ---------------------------------------------------------------- the platform-admin console (D-053)

  /**
   * Every company (or the one with `id`) with its STORED subscription row, newest first. The caller
   * resolves the status with `resolveSubscription` at the Clock (D-048); nothing here writes it through.
   * Cross-tenant by nature: the console lists every company, which no tenant context can see. `ids` narrows it to
   * those companies (the audit view's names); an id that matches no company is simply absent.
   *
   * `page` (M15 Task 13, D-129) is the console's opt-in keyset page: at most `take` companies after `after` in this same
   * order, `(createdAt DESC, id ASC)`. The caller decodes the cursor and takes one row more to learn whether a next page
   * exists.
   */
  async listCompanies(
    opts: { id?: string; ids?: string[]; page?: { after: { at: Date; id: string } | null; take: number } } = {},
  ): Promise<DirectoryCompany[]> {
    if (opts.ids && opts.ids.length === 0) return [];
    const after = opts.page?.after;
    // cross-tenant call 4 of 36 (companies + subscriptions, SELECT across every company).
    return this.prisma.unsafeCrossTenantPlatform.company.findMany({
      where: opts.id
        ? { id: opts.id }
        : opts.ids
          ? { id: { in: opts.ids } }
          : after
            ? { OR: [{ createdAt: { lt: after.at } }, { createdAt: after.at, id: { gt: after.id } }] }
            : {},
      ...(opts.page && { take: opts.page.take }),
      select: {
        id: true,
        name: true,
        createdAt: true,
        country: true,
        subscription: {
          select: {
            planId: true,
            interval: true,
            status: true,
            trialEndsAt: true,
            periodEndsAt: true,
            graceEndsAt: true,
            cancelledAt: true,
            cancelsAt: true,
            exportUsed: true,
            exportRequestedAt: true,
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
  }

  /** Sum of OPEN invoice amounts per company (whole KES), for the listing. Companies with none are absent. */
  async openInvoiceTotals(companyIds: string[]): Promise<Map<string, number>> {
    if (companyIds.length === 0) return new Map();
    // cross-tenant call 5 of 36 (invoices, SELECT ... GROUP BY companyId across the listed companies).
    const rows = await this.prisma.unsafeCrossTenantPlatform.invoice.groupBy({
      by: ['companyId'],
      where: { status: 'OPEN', companyId: { in: companyIds } },
      _sum: { amountKes: true },
    });
    return new Map(rows.map((r) => [r.companyId, r._sum.amountKes ?? 0]));
  }

  /**
   * payment_events (platform-global), newest first: those whose reference is one of `references` (a
   * company's attempts), or those with `outcome` (UNMATCHED: no company at all). At most 500.
   */
  async listEvents(filter: { references: string[] } | { outcome: string }): Promise<DirectoryPaymentEvent[]> {
    if ('references' in filter && filter.references.length === 0) return [];
    // cross-tenant call 6 of 36 (payment_events, platform-global; SELECT).
    return this.prisma.unsafeCrossTenantPlatform.paymentEvent.findMany({
      where: 'references' in filter ? { reference: { in: filter.references } } : { outcome: filter.outcome },
      select: { provider: true, eventId: true, reference: true, outcome: true, receivedAt: true },
      orderBy: [{ receivedAt: 'desc' }, { eventId: 'asc' }],
      take: 500,
    });
  }

  /** One platform admin by email (sign-in, the create script) or by id (the guard's session check). */
  async findAdmin(by: { email: string } | { id: string }): Promise<DirectoryAdmin | null> {
    // cross-tenant call 7 of 36 (platform_admins, platform-global; SELECT by a unique key).
    return this.prisma.unsafeCrossTenantPlatform.platformAdmin.findUnique({
      where: 'email' in by ? { email: by.email } : { id: by.id },
      select: { id: true, email: true, name: true, passwordHash: true, active: true, sessionVersion: true, totpEnabledAt: true },
    });
  }

  /** The signed-in admin as the guard needs them on every request: no `passwordHash` (M7), which only the login check reads. */
  async findAdminSession(id: string): Promise<Omit<DirectoryAdmin, 'passwordHash' | 'totpEnabledAt'> | null> {
    // cross-tenant call 9 of 36 (platform_admins, platform-global; SELECT by primary key, no hash).
    return this.prisma.unsafeCrossTenantPlatform.platformAdmin.findUnique({
      where: { id },
      select: { id: true, email: true, name: true, active: true, sessionVersion: true },
    });
  }

  /**
   * Inserts a platform admin (the CLI script only; there is no signup route). `created: false` when the
   * email is taken -- from the affected-row count of an ON CONFLICT DO NOTHING insert, never a P2002 (D-004).
   */
  async createAdmin(admin: { email: string; name: string; passwordHash: string }): Promise<{ created: boolean }> {
    // cross-tenant call 8 of 36 (platform_admins, platform-global; INSERT ... ON CONFLICT DO NOTHING).
    const { count } = await this.prisma.unsafeCrossTenantPlatform.platformAdmin.createMany({
      data: [{ email: admin.email, name: admin.name, passwordHash: admin.passwordHash }],
      skipDuplicates: true,
    });
    return { created: count === 1 };
  }

  // ---------------------------------------------------------------- the platform audit trail (M10 Task 5)

  /**
   * Appends one platform_audit_logs row. BEST-EFFORT, as D-009's audit writes outside a transaction: a failure is
   * logged at error and swallowed, so it never fails the sign-in or action it records. Its own statement on the
   * platform connection, never inside a tenant transaction, so a rolled-back tenant write cannot take it along.
   */
  async recordPlatformAudit(entry: PlatformAuditInput): Promise<void> {
    try {
      await this.recordPlatformAuditStrict(entry);
    } catch (error) {
      this.logger.error({
        msg: 'platform audit write failed',
        action: entry.action,
        platformAdminId: entry.platformAdminId,
        companyId: entry.companyId,
        requestId: entry.requestId,
        // safeTrace (M9), as auth.service.ts logs: a Prisma error's message prints the call's argument values.
        err: safeTrace(error),
      });
    }
  }

  /**
   * M19 (T4, ruling M19-f, D-180): the same row, but a failed write THROWS. For the operator CLIs, which must tell the
   * operator when a change committed without its platform row (`billing:override` exits 1 and says so) rather than
   * log it to a console nobody reads. Its own statement on the platform connection, after the tenant commit.
   */
  async recordPlatformAuditStrict(entry: PlatformAuditInput): Promise<void> {
    await this.insertPlatformAudit(entry);
  }

  private async insertPlatformAudit(entry: PlatformAuditInput): Promise<void> {
    // cross-tenant call 10 of 36 (platform_audit_logs, platform-global; INSERT only, append-only by grant and trigger).
    await this.prisma.unsafeCrossTenantPlatform.platformAuditLog.create({
      data: {
        platformAdminId: entry.platformAdminId,
        action: entry.action,
        companyId: entry.companyId ?? null,
        details: entry.details,
        ip: entry.ip ?? null,
        requestId: entry.requestId ?? null,
      },
      select: { id: true },
    });
  }

  /** platform_audit_logs newest first, keyset-paged by an opaque `(at, id)` cursor (AuditService.list's style). */
  async listPlatformAudit(query: { cursor?: string; limit: number }): Promise<{ items: DirectoryAuditRow[]; nextCursor: string | null }> {
    const limit = Math.min(Math.max(query.limit, 1), 100);
    const after = query.cursor ? decodeCursor(query.cursor) : null;
    // cross-tenant call 11 of 36 (platform_audit_logs + platform_admins' names, platform-global; SELECT).
    const found = await this.prisma.unsafeCrossTenantPlatform.platformAuditLog.findMany({
      where: after ? { OR: [{ at: { lt: after.at } }, { at: after.at, id: { lt: after.id } }] } : {},
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        at: true,
        action: true,
        companyId: true,
        details: true,
        ip: true,
        requestId: true,
        platformAdmin: { select: { id: true, name: true } },
      },
    });
    const page = found.slice(0, limit);
    return {
      items: page.map(({ platformAdmin, ...row }) => ({ ...row, admin: platformAdmin })),
      nextCursor: found.length > page.length ? encodeCursor(page[page.length - 1]!) : null,
    };
  }

  // ---------------------------------------------------------------- platform-admin MFA (M10 Task 7, gap 7)
  //
  // Every write below is ONE conditional statement whose WHERE carries the precondition, and the caller requires
  // exactly one affected row: a concurrent request that lost the race sees 0 and is refused (Review Focus 1).

  /** The two-step state of one admin, by id (the MFA token's `sub`). No password hash. */
  async findAdminMfa(id: string): Promise<DirectoryAdminMfa | null> {
    // cross-tenant call 12 of 36 (platform_admins, platform-global; SELECT by primary key).
    return this.prisma.unsafeCrossTenantPlatform.platformAdmin.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        name: true,
        active: true,
        sessionVersion: true,
        totpSecretEnc: true,
        totpPendingEnc: true,
        totpEnabledAt: true,
        totpLastStep: true,
      },
    });
  }

  /**
   * Stores (or replaces) the enrolment in progress. Only while the admin is active, not yet enrolled, and still on
   * the session version the enrol-stage token carries. `false` when any of that no longer holds.
   */
  async setPendingTotp(id: string, sessionVersion: number, pendingEnc: string): Promise<boolean> {
    // cross-tenant call 13 of 36 (platform_admins, platform-global; conditional UPDATE of one row).
    const { count } = await this.prisma.unsafeCrossTenantPlatform.platformAdmin.updateMany({
      where: { id, sessionVersion, active: true, totpEnabledAt: null },
      data: { totpPendingEnc: pendingEnc },
    });
    return count === 1;
  }

  /**
   * Completes enrolment: the pending secret the code was checked against becomes the secret, the code's step is
   * spent, the recovery-code hashes are stored, and `sessionVersion` is bumped so every outstanding MFA token dies.
   * Guarded by `totp_pending_enc` = the verified blob, so an enrol/start that raced in a new secret makes this a
   * no-op. `false` when the precondition failed.
   */
  async confirmTotp(entry: {
    id: string;
    sessionVersion: number;
    pendingEnc: string;
    step: bigint;
    recoveryCodeHashes: string[];
    at: Date;
  }): Promise<boolean> {
    // cross-tenant call 14 of 36 (platform_admins, platform-global; conditional UPDATE of one row).
    const { count } = await this.prisma.unsafeCrossTenantPlatform.platformAdmin.updateMany({
      where: { id: entry.id, sessionVersion: entry.sessionVersion, active: true, totpEnabledAt: null, totpPendingEnc: entry.pendingEnc },
      data: {
        totpSecretEnc: entry.pendingEnc,
        totpPendingEnc: null,
        totpEnabledAt: entry.at,
        totpLastStep: entry.step,
        recoveryCodeHashes: entry.recoveryCodeHashes,
        sessionVersion: { increment: 1 },
      },
    });
    return count === 1;
  }

  /**
   * Spends one TOTP step: `UPDATE ... SET totp_last_step = $step WHERE id = $id AND (totp_last_step IS NULL OR
   * totp_last_step < $step)`. `false` is a replay (or a race lost to a parallel verify with the same code).
   */
  async claimTotpStep(id: string, step: bigint): Promise<boolean> {
    // cross-tenant call 15 of 36 (platform_admins, platform-global; conditional UPDATE of one row).
    const { count } = await this.prisma.unsafeCrossTenantPlatform.platformAdmin.updateMany({
      where: { id, totpEnabledAt: { not: null }, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
      data: { totpLastStep: step },
    });
    return count === 1;
  }

  /**
   * Spends one recovery code by its hash with `array_remove`, in one statement that only matches while the hash is
   * still there, so two requests with the same code cannot both succeed. The number left, or `null` when the code
   * was not (or no longer) there.
   */
  async spendRecoveryCode(id: string, hash: string): Promise<number | null> {
    // cross-tenant call 16 of 36 (platform_admins, platform-global; conditional UPDATE of one row).
    const rows = await this.prisma.unsafeCrossTenantPlatform.$queryRaw<{ remaining: number }[]>`
      UPDATE platform_admins
         SET recovery_code_hashes = array_remove(recovery_code_hashes, ${hash})
       WHERE id = ${id}::uuid AND totp_enabled_at IS NOT NULL AND ${hash} = ANY(recovery_code_hashes)
      RETURNING cardinality(recovery_code_hashes)::int AS remaining`;
    return rows.length === 1 ? rows[0]!.remaining : null;
  }

  /**
   * The CLI reset (`platform:reset-mfa`): clears every MFA column and bumps `sessionVersion`, so the admin's next
   * sign-in enrols again and every token they hold dies. The admin's id, or `null` for an unknown email.
   * With `passwordHash` (an argon2 hash, Ruling R15), the password is replaced in the same statement.
   */
  async resetMfa(email: string, passwordHash: string | null = null): Promise<{ id: string } | null> {
    // cross-tenant call 17 of 36 (platform_admins, platform-global; UPDATE one row by its unique email).
    const rows = await this.prisma.unsafeCrossTenantPlatform.$queryRaw<{ id: string }[]>`
      UPDATE platform_admins
         SET "passwordHash" = COALESCE(${passwordHash}::text, "passwordHash"),
             totp_secret_enc = NULL,
             totp_pending_enc = NULL,
             totp_enabled_at = NULL,
             totp_last_step = NULL,
             recovery_code_hashes = ARRAY[]::text[],
             "sessionVersion" = "sessionVersion" + 1
       WHERE email = ${email}
      RETURNING id::text AS id`;
    return rows[0] ?? null;
  }

  // ---------------------------------------------------------------- admin maintenance (M11 Task 7, Ruling M11-j)

  /** Every platform admin, oldest first, for `platform:admin list`. Never a hash, a secret or a recovery code. */
  async listAdmins(): Promise<DirectoryAdminSummary[]> {
    // cross-tenant call 18 of 36 (platform_admins, platform-global; SELECT, no secret column).
    const rows = await this.prisma.unsafeCrossTenantPlatform.platformAdmin.findMany({
      select: { id: true, email: true, active: true, totpEnabledAt: true, createdAt: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(({ totpEnabledAt, ...row }) => ({ ...row, mfaEnrolled: totpEnabledAt !== null }));
  }

  /**
   * Deactivates one admin and bumps `sessionVersion`, so every token they hold dies at once (Ruling M11-j). ONE
   * statement: it takes a row lock on every active admin first, then updates only while the target is active AND
   * another active admin remains, so two parallel deactivations of the last two admins cannot both succeed. The
   * admin's id, or `null` when nothing changed (unknown email, already inactive, or the last active admin: the
   * caller tells those apart with `findAdmin`).
   */
  async deactivateAdmin(email: string): Promise<{ id: string } | null> {
    // cross-tenant call 19 of 36 (platform_admins, platform-global; one conditional UPDATE by the unique email).
    const rows = await this.prisma.unsafeCrossTenantPlatform.$queryRaw<{ id: string }[]>`
      WITH locked AS (SELECT id FROM platform_admins WHERE active ORDER BY id FOR UPDATE)
      UPDATE platform_admins
         SET active = false, "sessionVersion" = "sessionVersion" + 1
       WHERE email = ${email} AND active AND (SELECT count(*) FROM locked) > 1
      RETURNING id::text AS id`;
    return rows[0] ?? null;
  }

  /** Reactivates one inactive admin. Their MFA enrolment is left as it was. `null` when unknown or already active. */
  async reactivateAdmin(email: string): Promise<{ id: string } | null> {
    // cross-tenant call 20 of 36 (platform_admins, platform-global; one conditional UPDATE by the unique email).
    const rows = await this.prisma.unsafeCrossTenantPlatform.$queryRaw<{ id: string }[]>`
      UPDATE platform_admins SET active = true WHERE email = ${email} AND NOT active RETURNING id::text AS id`;
    return rows[0] ?? null;
  }

  // ---------------------------------------------------------------- the Terms versions (M17c, C3)

  /** The latest published Terms version (`ORDER BY version DESC`: string order is version order), for legal:publish. */
  async latestTermsVersion(): Promise<{ version: string; publishedAt: Date; effectiveAt: Date; isMaterial: boolean } | null> {
    // cross-tenant call 28 of 36 (terms_versions, platform-global; SELECT).
    return this.prisma.unsafeCrossTenantPlatform.termsVersion.findFirst({
      select: { version: true, publishedAt: true, effectiveAt: true, isMaterial: true },
      orderBy: { version: 'desc' },
    });
  }

  /**
   * Publishes one Terms version. `created: false` when that version exists already -- from the affected-row count of an
   * ON CONFLICT DO NOTHING insert, never a P2002 (D-004). The server stamps `publishedAt` (trigger
   * terms_versions_published_now) and the CHECKs hold T3's 30 days. The role can insert, never update or delete.
   * `effectiveAt` is raised to the database's now() when it is earlier: `--effective-at now` is the CLI's clock, a few
   * milliseconds before the stamp, and would otherwise fail effectiveAt >= publishedAt. The CLI has already refused any
   * date before its own now, so nothing else is moved. A created row comes back with the `publishedAt` and `effectiveAt`
   * the database stored (RETURNING), which the CLI audits and prints (fix round 1, M5). The database refuses, 23514, a
   * version that breaks the publishing rules under its lock (trigger terms_versions_rules, M6).
   */
  async insertTermsVersion(row: {
    version: string;
    effectiveAt: Date;
    isMaterial: boolean;
    summaryEn: string;
    summaryAr: string;
    bodyEn: string;
    bodyAr: string;
    createdBy: string;
  }): Promise<{ created: false } | { created: true; publishedAt: Date; effectiveAt: Date }> {
    // cross-tenant call 29 of 36 (terms_versions, platform-global; INSERT ... ON CONFLICT DO NOTHING RETURNING).
    const rows = await this.prisma.unsafeCrossTenantPlatform.$queryRaw<{ publishedAt: Date; effectiveAt: Date }[]>`
      INSERT INTO terms_versions (version, "effectiveAt", "isMaterial", "summaryEn", "summaryAr", "bodyEn", "bodyAr", "createdBy")
      VALUES (${row.version}, GREATEST(${row.effectiveAt}::timestamptz, now()), ${row.isMaterial}, ${row.summaryEn}, ${row.summaryAr},
              ${row.bodyEn}, ${row.bodyAr}, ${row.createdBy})
      ON CONFLICT (version) DO NOTHING
      RETURNING "publishedAt", "effectiveAt"`;
    const stored = rows[0];
    return stored ? { created: true, publishedAt: stored.publishedAt, effectiveAt: stored.effectiveAt } : { created: false };
  }

  /**
   * M17c (C4): which company a terms-change email belongs to, by the email provider's message id; null when none does
   * (every other email shares the provider account). `POST /webhooks/resend` has no tenant, so only a read across every
   * company can find the one to open. The platform role reads `terms_email_sends` through its `platform_directory`
   * policy and cannot write it: the webhook updates the row as the app role, in that company's context.
   */
  async findTermsEmailSendCompany(providerMessageId: string): Promise<string | null> {
    // cross-tenant call 30 of 36 (terms_email_sends, SELECT companyId by the unique providerMessageId).
    const row = await this.prisma.unsafeCrossTenantPlatform.termsEmailSend.findUnique({ where: { providerMessageId }, select: { companyId: true } });
    return row?.companyId ?? null;
  }

  // ---------------------------------------------------------------- the price list (M15 Task 2, D-117)

  /** Every `plan_prices` row, oldest first per plan, for `billing:set-price list` and the CLI's checks. */
  async listPlanPrices(): Promise<DirectoryPlanPrice[]> {
    // cross-tenant call 21 of 36 (plan_prices, platform-global; SELECT).
    return this.prisma.unsafeCrossTenantPlatform.planPrice.findMany({
      select: {
        id: true,
        planId: true,
        effectiveFrom: true,
        monthlyPriceKes: true,
        annualPriceKes: true,
        extraSeatPriceKes: true,
        extraProjectPriceKes: true,
        monthlyPriceUsd: true,
        annualPriceUsd: true,
        extraSeatPriceUsd: true,
        extraProjectPriceUsd: true,
        createdBy: true,
        createdAt: true,
      },
      orderBy: [{ planId: 'asc' }, { effectiveFrom: 'asc' }],
    });
  }

  /**
   * Appends one price row. `created: false` when the plan already has a row at that `effectiveFrom` -- from the
   * affected-row count of an ON CONFLICT DO NOTHING insert, never a P2002 (D-004). The role can insert, never update
   * or delete (P-e).
   */
  async insertPlanPrice(row: DirectoryPlanPriceInput): Promise<{ created: boolean }> {
    // cross-tenant call 22 of 36 (plan_prices, platform-global; INSERT ... ON CONFLICT DO NOTHING).
    const { count } = await this.prisma.unsafeCrossTenantPlatform.planPrice.createMany({ data: [row], skipDuplicates: true });
    return { created: count === 1 };
  }

  /**
   * The ids of up to `limit` companies after `cursor`, in id order (keyset paging), for the job route (M15 Task 6,
   * D-122): it pages every company and runs each one's work inside runInTenant, which no tenant context can list.
   * Ids only; nothing else of the company is read here.
   */
  async listCompanyIdsAfter(cursor: string | null, limit: number): Promise<string[]> {
    // cross-tenant call 23 of 36 (companies, SELECT id only, keyset by id across every company).
    const rows = await this.prisma.unsafeCrossTenantPlatform.company.findMany({
      where: cursor === null ? {} : { id: { gt: cursor } },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: limit,
    });
    return rows.map((row) => row.id);
  }

  /**
   * Which company each of these provider references belongs to, for the Paystack reconciliation's unknown references
   * (M15 Task 8, D-124): a transaction the provider lists whose reference is no company's attempt belongs to nobody,
   * and only a read across every company can tell. reference -> companyId and nothing else (no invoice, no amount);
   * a reference no attempt has is absent.
   */
  async findAttemptOwners(provider: string, references: readonly string[]): Promise<Map<string, string>> {
    if (references.length === 0) return new Map();
    // cross-tenant call 24 of 36 (payment_attempts, SELECT providerRef and companyId by the unique (provider, providerRef)).
    const rows = await this.prisma.unsafeCrossTenantPlatform.paymentAttempt.findMany({
      where: { provider, providerRef: { in: [...references] } },
      select: { providerRef: true, companyId: true },
    });
    return new Map(rows.map((row) => [row.providerRef, row.companyId]));
  }

  // ---------------------------------------------------------------- resolving an unapplied payment (M16 Task 2)

  /**
   * Which company a payment belongs to, by its id; null when there is no such payment. `POST /platform/payments/:id/resolve`
   * is given a payment id and nothing else, so only a read across every company can find the tenant to open.
   */
  async findPaymentCompany(paymentId: string): Promise<string | null> {
    // cross-tenant call 25 of 36 (payments, SELECT companyId by primary key).
    const row = await this.prisma.unsafeCrossTenantPlatform.payment.findUnique({ where: { id: paymentId }, select: { companyId: true } });
    return row?.companyId ?? null;
  }

  /**
   * The company's `PAYMENT_UNAPPLIED_RESOLVED` markers, by payment id (the earliest when there is more than one), limited
   * to `paymentIds` when given. The marker row IS the resolved state: payments are insert-only and app role reads no
   * platform_audit_logs, so the console and the Paystack reconciliation both ask here.
   */
  async listUnappliedResolutions(companyId: string, paymentIds?: readonly string[]): Promise<Map<string, UnappliedResolution>> {
    if (paymentIds !== undefined && paymentIds.length === 0) return new Map();
    // cross-tenant call 26 of 36 (platform_audit_logs, platform-global; SELECT one company's resolve markers).
    const rows = await this.prisma.unsafeCrossTenantPlatform.platformAuditLog.findMany({
      where: {
        action: UNAPPLIED_RESOLVED_ACTION,
        companyId,
        ...(paymentIds !== undefined ? { OR: paymentIds.map((id) => ({ details: { path: ['paymentId'], equals: id } })) } : {}),
      },
      orderBy: [{ at: 'asc' }, { id: 'asc' }],
      select: { at: true, details: true },
    });
    const found = new Map<string, UnappliedResolution>();
    for (const row of rows) {
      const details = row.details as { paymentId?: unknown; note?: unknown } | null;
      if (typeof details?.paymentId !== 'string' || found.has(details.paymentId)) continue;
      found.set(details.paymentId, { at: row.at, note: typeof details.note === 'string' ? details.note : null });
    }
    return found;
  }

  /**
   * Writes one `PAYMENT_UNAPPLIED_RESOLVED` marker and answers when it was written. NOT best-effort, unlike
   * `recordPlatformAudit`: the row is the resolved state, so a failed write throws and the request fails rather than
   * answering 200 with nothing resolved. The caller serialises it (PlatformService.resolvePayment).
   */
  async recordUnappliedResolution(entry: {
    platformAdminId: string;
    companyId: string;
    paymentId: string;
    invoiceId: string;
    note: string;
    ip?: string;
    requestId?: string;
  }): Promise<Date> {
    // cross-tenant call 27 of 36 (platform_audit_logs, platform-global; INSERT only, append-only by grant and trigger).
    const row = await this.prisma.unsafeCrossTenantPlatform.platformAuditLog.create({
      data: {
        platformAdminId: entry.platformAdminId,
        action: UNAPPLIED_RESOLVED_ACTION,
        companyId: entry.companyId,
        details: { paymentId: entry.paymentId, invoiceId: entry.invoiceId, note: entry.note },
        ip: entry.ip ?? null,
        requestId: entry.requestId ?? null,
      },
      select: { at: true },
    });
    return row.at;
  }

  // ---------------------------------------------------------------- the platform metrics (M18 Task 8, D-172)
  //
  // `GET /platform/metrics` is totals over every company, which no tenant context can read. Each read below is narrow:
  // ids, dates, zones, counts and codes, never a name, a user, a movement or an amount of one payment. The caller
  // (PlatformService.metrics, through computeMetrics) leaves out JOBS_SKIP_COMPANY_IDS.

  /** Every company's id, signup instant, zone (its weeks are Mondays in that zone) and signup source. Never the name. */
  async listMetricsCompanies(): Promise<{ id: string; createdAt: Date; timezone: string; signupSource: string | null }[]> {
    // cross-tenant call 31 of 36 (companies, SELECT id, createdAt, timezone and signupSource across every company).
    return this.prisma.unsafeCrossTenantPlatform.company.findMany({ select: { id: true, createdAt: true, timezone: true, signupSource: true } });
  }

  /** Every company's activation instant and first counted movement (the M18 T7 rollup, `company_milestones`). */
  async listMetricsMilestones(): Promise<{ companyId: string; activatedAt: Date | null; firstMovementAt: Date | null }[]> {
    // cross-tenant call 32 of 36 (company_milestones, count-only rollup, SELECT across every company; M18-c policy).
    return this.prisma.unsafeCrossTenantPlatform.companyMilestone.findMany({ select: { companyId: true, activatedAt: true, firstMovementAt: true } });
  }

  /** The ids of the companies with a PAID SUBSCRIPTION invoice (trial to paid). Ids only, never an amount. */
  async listPaidSubscriptionCompanies(): Promise<string[]> {
    // cross-tenant call 33 of 36 (invoices, SELECT DISTINCT companyId of PAID SUBSCRIPTION invoices across every company).
    const rows = await this.prisma.unsafeCrossTenantPlatform.invoice.findMany({
      where: { kind: 'SUBSCRIPTION', status: 'PAID' },
      select: { companyId: true },
      distinct: ['companyId'],
    });
    return rows.map((r) => r.companyId);
  }

  /** The `company_activity_weeks` rows of the weeks from Monday `fromWeek` (YYYY-MM-DD) on, every company. */
  async listActivityWeeks(fromWeek: string): Promise<DirectoryActivityWeek[]> {
    // cross-tenant call 34 of 36 (company_activity_weeks, count-only rollup, SELECT across every company; M18-c policy).
    const rows = await this.prisma.unsafeCrossTenantPlatform.companyActivityWeek.findMany({
      where: { weekStart: { gte: new Date(`${fromWeek}T00:00:00Z`) } },
      select: {
        companyId: true,
        weekStart: true,
        status: true,
        planId: true,
        interval: true,
        extraSeats: true,
        activeProjects: true,
        activeStorekeepers: true,
        movements: true,
        movementsViaQueue: true,
        cancellations: true,
        cancelReason: true,
        refundedKes: true,
        syncApplied: true,
        syncRejected: true,
      },
    });
    return rows.map((r) => ({ ...r, weekStart: r.weekStart.toISOString().slice(0, 10) }));
  }
}
