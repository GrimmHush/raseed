import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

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
  subscription: {
    planId: string;
    interval: 'MONTHLY' | 'ANNUAL';
    status: 'TRIALING' | 'ACTIVE' | 'GRACE' | 'READ_ONLY' | 'CANCELLED';
    trialEndsAt: Date | null;
    periodEndsAt: Date | null;
    graceEndsAt: Date | null;
    cancelledAt: Date | null;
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
}

export interface PaymentEventInput {
  provider: string;
  eventId: string;
  reference: string | null;
  outcome: string;
}

/**
 * CROSS-TENANT. Every read and write here runs on prisma.unsafeCrossTenantPlatform -- the
 * raseed_platform role (docs/DECISIONS.md D-055) -- which sees companies, subscriptions,
 * invoices, payments and payment_attempts IN EVERY COMPANY, with no tenant context and no
 * tenancy extension. Nothing here is filtered by Row Level Security the way the rest of the
 * application is; a query written here without a WHERE clause returns every tenant's rows.
 *
 * This file is the ONLY place that name may be read. The root .eslintrc.cjs bans it by
 * PROPERTY NAME everywhere (aliasing, destructuring and `app.get(PrismaService)` included), and
 * apps/api/.eslintrc.cjs lifts that ban for this one file -- while keeping the ban on
 * `unsafeCrossTenantAuth` in force here, as this file's ban stays in force in auth.service.ts.
 *
 * The role reads tenant tables but writes none (Ruling P-7): a tenant write that a platform
 * action causes -- a manual payment, a setup fee, the export flag -- goes through BillingService
 * or PlatformService inside runInTenant, as the app role in a system context. What it writes is
 * platform-global: payment_events and platform_admins.
 *
 * prisma.unsafeCrossTenantPlatform has NINE call sites in this file, each marked
 * "cross-tenant call N of 9": findAttemptByRef (1), recordEvent (2), updateEventOutcome (3),
 * listCompanies (4), openInvoiceTotals (5), listEvents (6), findAdmin (7), createAdmin (8), findAdminSession (9).
 * Adding one costs nothing but a reviewer's attention -- keep this count honest. A new method
 * that reads a tenant table must say why it cannot run inside runInTenant instead. (Only 4 and 5
 * read tenant tables, and both span every company, which no tenant context can do. The console's
 * per-company detail reads through runInTenant, D-053.)
 */
@Injectable()
export class PlatformDirectoryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Which company and invoice a provider's payment reference belongs to. A webhook arrives with
   * no tenant, so this lookup is the reason the role exists. `null` for an unknown reference.
   */
  async findAttemptByRef(provider: string, providerRef: string): Promise<AttemptOwner | null> {
    // cross-tenant call 1 of 9 (payment_attempts, SELECT by the unique (provider, providerRef)).
    const attempt = await this.prisma.unsafeCrossTenantPlatform.paymentAttempt.findUnique({
      where: { provider_providerRef: { provider, providerRef } },
      select: { companyId: true, invoiceId: true },
    });
    return attempt ? { companyId: attempt.companyId, invoiceId: attempt.invoiceId } : null;
  }

  /**
   * Records a webhook event in payment_events, keyed (provider, eventId). A replay of the same
   * event inserts nothing and leaves the first row untouched: `inserted: false`. Derived from the
   * affected-row count of an ON CONFLICT DO NOTHING insert, not from a P2002, whose meta.target
   * is always null here (D-004).
   */
  async recordEvent(event: PaymentEventInput): Promise<{ inserted: boolean }> {
    // cross-tenant call 2 of 9 (payment_events, platform-global; INSERT ... ON CONFLICT DO NOTHING).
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
    // cross-tenant call 3 of 9 (payment_events, platform-global; UPDATE one row by its key).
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
   * Cross-tenant by nature: the console lists every company, which no tenant context can see.
   */
  async listCompanies(opts: { id?: string } = {}): Promise<DirectoryCompany[]> {
    // cross-tenant call 4 of 9 (companies + subscriptions, SELECT across every company).
    return this.prisma.unsafeCrossTenantPlatform.company.findMany({
      where: opts.id ? { id: opts.id } : {},
      select: {
        id: true,
        name: true,
        createdAt: true,
        subscription: {
          select: {
            planId: true,
            interval: true,
            status: true,
            trialEndsAt: true,
            periodEndsAt: true,
            graceEndsAt: true,
            cancelledAt: true,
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
    // cross-tenant call 5 of 9 (invoices, SELECT ... GROUP BY companyId across the listed companies).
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
    // cross-tenant call 6 of 9 (payment_events, platform-global; SELECT).
    return this.prisma.unsafeCrossTenantPlatform.paymentEvent.findMany({
      where: 'references' in filter ? { reference: { in: filter.references } } : { outcome: filter.outcome },
      select: { provider: true, eventId: true, reference: true, outcome: true, receivedAt: true },
      orderBy: [{ receivedAt: 'desc' }, { eventId: 'asc' }],
      take: 500,
    });
  }

  /** One platform admin by email (sign-in, the create script) or by id (the guard's session check). */
  async findAdmin(by: { email: string } | { id: string }): Promise<DirectoryAdmin | null> {
    // cross-tenant call 7 of 9 (platform_admins, platform-global; SELECT by a unique key).
    return this.prisma.unsafeCrossTenantPlatform.platformAdmin.findUnique({
      where: 'email' in by ? { email: by.email } : { id: by.id },
      select: { id: true, email: true, name: true, passwordHash: true, active: true, sessionVersion: true },
    });
  }

  /** The signed-in admin as the guard needs them on every request: no `passwordHash` (M7), which only the login check reads. */
  async findAdminSession(id: string): Promise<Omit<DirectoryAdmin, 'passwordHash'> | null> {
    // cross-tenant call 9 of 9 (platform_admins, platform-global; SELECT by primary key, no hash).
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
    // cross-tenant call 8 of 9 (platform_admins, platform-global; INSERT ... ON CONFLICT DO NOTHING).
    const { count } = await this.prisma.unsafeCrossTenantPlatform.platformAdmin.createMany({
      data: [{ email: admin.email, name: admin.name, passwordHash: admin.passwordHash }],
      skipDuplicates: true,
    });
    return { created: count === 1 };
  }
}
