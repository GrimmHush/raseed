import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** The tenant an incoming payment reference belongs to, found before any tenant context exists. */
export interface AttemptOwner {
  companyId: string;
  invoiceId: string;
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
 * inside runInTenant, as the app role in a system context. What it writes is platform-global:
 * payment_events here, platform_admins (Task 6).
 *
 * prisma.unsafeCrossTenantPlatform has THREE call sites in this file, each marked
 * "cross-tenant call N of 3": findAttemptByRef (1), recordEvent (2), updateEventOutcome (3).
 * Adding one costs nothing but a reviewer's attention -- keep this count honest. A new method
 * that reads a tenant table must say why it cannot run inside runInTenant instead.
 */
@Injectable()
export class PlatformDirectoryService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Which company and invoice a provider's payment reference belongs to. A webhook arrives with
   * no tenant, so this lookup is the reason the role exists. `null` for an unknown reference.
   */
  async findAttemptByRef(provider: string, providerRef: string): Promise<AttemptOwner | null> {
    // cross-tenant call 1 of 3 (payment_attempts, SELECT by the unique (provider, providerRef)).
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
    // cross-tenant call 2 of 3 (payment_events, platform-global; INSERT ... ON CONFLICT DO NOTHING).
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
    // cross-tenant call 3 of 3 (payment_events, platform-global; UPDATE one row by its key).
    const { count } = await this.prisma.unsafeCrossTenantPlatform.paymentEvent.updateMany({
      where: { provider, eventId, ...(opts ? { outcome: opts.onlyIf } : {}) },
      data: { outcome },
    });
    if (opts) return count === 1;
    if (count !== 1) throw new Error(`payment event ${provider}/${eventId} was not recorded; cannot set outcome ${outcome}`);
    return true;
  }
}
