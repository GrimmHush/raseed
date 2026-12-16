import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  ERROR_CODES,
  PAYMENT_HOLD_MS,
  paymentMethodsFor,
  type PayInvoiceInput,
  type PayInvoiceResult,
  type PaymentAttemptStatus,
} from '@raseed/shared';
import { Clock } from '../common/clock';
import { DomainException } from '../common/errors/domain.exception';
import { getEnv } from '../config/env';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';
import type { AccessPayload } from '../auth/token.service';
import { requireUserId, type TenantContext } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';
import type { TenantDb } from '../tenancy/tenant.extension';
import { TenantSessionCheck, type SubscriptionGate } from '../tenancy/tenant-session-check';
import {
  mpesaPhoneRequired,
  outcomeReason,
  providerUnavailable,
  type InitiateRequest,
  type PaymentProvider,
  type VerifyResult,
} from './providers/payment-provider';
import { PaymentProviderRegistry } from './providers/provider.registry';

/** `rsd_<invoice uuid without dashes>_<attempt n>` (D-052). At most 4 + 32 + 1 + digits: well under 100. */
export function providerReference(invoiceId: string, attempt: number): string {
  return `rsd_${invoiceId.replace(/-/g, '')}_${attempt}`;
}

/** `providerReference`'s exact shape: the invoice uuid's 32 lower-case hex digits and an attempt number from 1. */
const PROVIDER_REFERENCE = /^rsd_([0-9a-f]{32})_([1-9][0-9]{0,8})$/;

/** The parts of a reference `providerReference` wrote; null for any other string (M15 Task 8, D-124). */
export function parseProviderReference(reference: string): { invoiceHex: string; attempt: number } | null {
  const match = PROVIDER_REFERENCE.exec(reference);
  return match ? { invoiceHex: match[1]!, attempt: Number(match[2]) } : null;
}

/** C21 (D-123): an MPESA attempt is first verified with the provider once it is this old (the push takes a moment). */
export const VERIFY_AFTER_MS = 15_000;
/** C21: at most one provider verify call per attempt per this many milliseconds, whatever the number of pollers. */
export const VERIFY_INTERVAL_MS = 10_000;
/** The verify rate map's hard cap: past it the oldest stamps go first (they are past the interval in practice). */
const VERIFY_STAMPS_MAX = 10_000;

/** The n of `rsd_<invoice>_<n>` (0 for a reference of another shape). */
export function attemptNumber(providerRef: string): number {
  const match = /_(\d+)$/.exec(providerRef);
  return match ? Number(match[1]) : 0;
}

/**
 * A refusal that means nothing was started at the provider: the only initiate failures that release the hold.
 * PAYMENT_REQUEST_DECLINED is the provider refusing to start it (Paystack: a 4xx other than 401, 403 and 429,
 * `status: false`, a `failed` charge, or a step this app does not support); VALIDATION_FAILED is the phone refused
 * before any call. Everything else, above all a 503 PAYMENT_PROVIDER_UNAVAILABLE (a timeout, a transport error, a 5xx,
 * a 429, our key refused), is an UNKNOWN outcome:
 * Paystack may already have sent the M-Pesa prompt, so the hold stands and verify or the webhook learns the truth.
 */
function isDefiniteRefusal(error: unknown): boolean {
  return (
    error instanceof DomainException &&
    (error.code === ERROR_CODES.PAYMENT_REQUEST_DECLINED || error.code === ERROR_CODES.VALIDATION_FAILED)
  );
}

/** How an outcome row came to be written (`payment_attempt_outcomes.source`). */
export type OutcomeSource = 'INITIATE' | 'VERIFY' | 'WEBHOOK';

/** What a `@ManualTenantTransaction` route hands the service so it can open its own transaction (A5). */
export interface PaySession {
  partial: Omit<TenantContext, 'db'>;
  auth: AccessPayload;
  gate: SubscriptionGate;
}

/**
 * D-052: `POST /billing/invoices/:id/pay` (MANAGEMENT, `@AllowWhenReadOnly()`: a READ_ONLY or
 * CANCELLED company must be able to pay). A `@ManualTenantTransaction` route (Task 5c): the
 * provider's HTTP call is made after the database work has committed, never inside a transaction.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  /**
   * C21: when this process last asked the provider about an attempt (Clock ms, keyed by attempt id). In-process only:
   * with several API instances each may call once per interval, which is still bounded. Entries older than the
   * interval are evicted on every insert, and the map never holds more than VERIFY_STAMPS_MAX.
   */
  private readonly verifyStamps = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EntitlementsService,
    private readonly providers: PaymentProviderRegistry,
    private readonly clock: Clock,
  ) {}

  /**
   * Records a new attempt with a fresh provider reference, points the invoice at it, commits, and
   * only then asks the provider to start the payment. A later attempt replaces the invoice's
   * reference; the earlier ones stay in `payment_attempts`, so a webhook for any of them still
   * finds the invoice.
   *
   * One short transaction (the route is manual, so nothing else opened one): the session check
   * (`TenantSessionCheck.verify`, with the route's `exempt` gate: no subscription lookup, as before),
   * then the company lock, which serialises attempts so the attempt number cannot collide. This
   * route is exempt from the read-only gate, so nothing resolves the subscription and no subscription
   * row lock is taken (see `BillingService.applyPayment` on lock order).
   *
   * Then `initiate`, outside any transaction (a Paystack call may take up to 10 s; no pooled
   * connection or company lock is held meanwhile). If it fails, the committed attempt remains: a
   * later attempt gets n+1, and a late webhook for this reference is still matched.
   *
   * M15 (C14, C18, C21, D-123), in this order:
   *   1. the session check, the M-Pesa phone check and the country rule (MPESA for a company whose `country` is set
   *      and is not KE: 422 PAYMENT_METHOD_UNAVAILABLE), all before the company lock;
   *   2. the company lock, the invoice lookup (404) and INVOICE_NOT_PAYABLE (409);
   *   3. the hold, per COMPANY (fix round 1 ruling): any attempt of the company, on any invoice not PAID, younger than
   *      PAYMENT_HOLD_MS (180 s, Paystack's M-Pesa approval window) with no outcome row is 409 PAYMENT_IN_PROGRESS
   *      { retryAfterSeconds } (from the newest such attempt). Under the company lock, so two parallel pays write one
   *      attempt, and a renewal and an add-on quote cannot both send a prompt;
   *   4. the attempt (with its method and the Clock's createdAt), committed.
   * `pay` voids and creates no invoice: every refusal above leaves the invoices (and Task 1's honoured quotes) as
   * they were. Only a DEFINITE refusal from `initiate` (PAYMENT_REQUEST_DECLINED, or VALIDATION_FAILED on the phone)
   * records a FAILED INITIATE outcome, in its own short transaction, releasing the hold at once. A 503 (timeout,
   * transport, 5xx, 429) records nothing: Paystack may already have sent the prompt, so the hold stands and verify
   * learns the truth. The provider's error is rethrown whatever the write does.
   */
  async pay(invoiceId: string, input: PayInvoiceInput, session: PaySession): Promise<PayInvoiceResult> {
    const provider = this.providers.active();
    if (!provider) throw providerUnavailable();

    // M17-n: one retry on a deadlock. The transaction has no outside effect: the provider is called after it commits.
    const request = await this.prisma.runInTenant(session.partial, async (db): Promise<InitiateRequest> => {
      await TenantSessionCheck.verify(db, session.auth, session.gate); // a stale token is 401 first
      if (input.method === 'MPESA' && provider.requiresMpesaPhone && !input.phone) throw mpesaPhoneRequired();
      if (input.method === 'MPESA') {
        const company = await db.company.findFirst({ select: { country: true } });
        if (!paymentMethodsFor(company?.country ?? null).includes('MPESA')) {
          throw new DomainException(ERROR_CODES.PAYMENT_METHOD_UNAVAILABLE, HttpStatus.UNPROCESSABLE_ENTITY);
        }
      }
      await this.entitlements.lockCompany();
      const invoice = await db.invoice.findFirst({ where: { id: invoiceId }, select: { id: true, status: true, amountKes: true } });
      if (!invoice) throw DomainException.notFound('invoice');
      if (invoice.status !== 'OPEN') throw DomainException.conflict(ERROR_CODES.INVOICE_NOT_PAYABLE, { status: invoice.status });

      const now = this.clock.now();
      const held = await db.paymentAttempt.findFirst({
        // An attempt on an invoice PAID since (by another path) no longer holds (T7 minor): its prompt can no longer
        // apply. One on a VOIDED invoice still holds (re-review N2): its M-Pesa prompt may still be live on the phone,
        // and a second prompt for the superseding quote could charge the customer twice (D-123).
        where: { createdAt: { gt: new Date(now.getTime() - PAYMENT_HOLD_MS) }, outcomes: { none: {} }, invoice: { status: { not: 'PAID' } } },
        orderBy: [{ createdAt: 'desc' }],
        select: { createdAt: true },
      });
      if (held) {
        const left = PAYMENT_HOLD_MS - (now.getTime() - held.createdAt.getTime());
        throw DomainException.conflict(ERROR_CODES.PAYMENT_IN_PROGRESS, { retryAfterSeconds: Math.max(1, Math.ceil(left / 1000)) });
      }

      let email: string | null = null;
      if (provider.requiresEmail) {
        const user = await db.user.findFirst({ where: { id: requireUserId() }, select: { email: true } });
        email = user?.email ?? input.email ?? null;
        if (!email) throw new DomainException(ERROR_CODES.BILLING_EMAIL_REQUIRED, HttpStatus.UNPROCESSABLE_ENTITY);
      }

      const attempt = (await db.paymentAttempt.count({ where: { invoiceId } })) + 1;
      const reference = providerReference(invoiceId, attempt);
      await db.paymentAttempt.create({
        data: tenantCreate<Prisma.PaymentAttemptUncheckedCreateInput>({
          invoiceId,
          provider: provider.id,
          providerRef: reference,
          method: input.method,
          createdAt: now,
        }),
        select: { id: true },
      });
      await db.invoice.updateMany({ where: { id: invoiceId, status: 'OPEN' }, data: { provider: provider.id, providerRef: reference } });

      return {
        invoiceId,
        reference,
        amountKes: invoice.amountKes,
        method: input.method,
        ...(input.phone ? { phone: input.phone } : {}),
        email,
        callbackUrl: `${getEnv().PUBLIC_WEB_URL.replace(/\/+$/, '')}/settings/billing?ref=${encodeURIComponent(reference)}`,
      };
    }, { retryOnDeadlock: 1 });

    // Committed: the provider call holds no transaction.
    try {
      return await provider.initiate(request);
    } catch (error) {
      // An unknown outcome (503: timeout, transport, 5xx) holds: the prompt may be on the phone already.
      if (!isDefiniteRefusal(error)) throw error;
      // C14 x C21: the provider refused, nothing was started, so the attempt holds nothing. A failed write here is
      // logged, never thrown: the caller must see the provider's answer, and the hold then simply runs its course.
      try {
        await this.prisma.runInTenant(session.partial, (db) => this.recordOutcome(db, request.reference, 'INITIATE', null));
      } catch (writeError) {
        this.logger.warn(`initiate outcome not recorded: ref=${request.reference} ${writeError instanceof Error ? writeError.name : 'error'}`);
      }
      throw error;
    }
  }

  /**
   * `GET /billing/invoices/:id/attempt` (M15, C21, P-d, D-123): how the invoice's latest attempt stands, for the pay
   * panel's poll. One short transaction reads it (with the session check). When the latest attempt is an MPESA one at
   * least 15 s old, with no outcome, on an OPEN invoice, through the configured provider, and this process has not
   * asked about it in the last 10 s, the provider is asked OUTSIDE any transaction; a FAILED answer is recorded as a
   * VERIFY outcome in a second short transaction (releasing the hold). A provider SUCCESS is not a payment (only the
   * signed webhook pays, D-052) and reads PENDING; so does any provider error. Never a 5xx for the provider.
   */
  async attemptStatus(invoiceId: string, session: PaySession): Promise<PaymentAttemptStatus> {
    const provider = this.providers.active();
    const now = this.clock.now();
    const read = await this.prisma.runInTenant(session.partial, async (db) => {
      await TenantSessionCheck.verify(db, session.auth, session.gate);
      const invoice = await db.invoice.findFirst({ where: { id: invoiceId }, select: { status: true } });
      if (!invoice) throw DomainException.notFound('invoice');
      return { invoice, latest: await this.latestAttempt(db, invoiceId) };
    });
    const { invoice, latest } = read;
    if (invoice.status === 'PAID') return { status: 'PAID', reason: null };
    if (!latest) return { status: 'NONE', reason: null };
    const [outcome] = latest.outcomes;
    if (outcome) return { status: 'FAILED', reason: outcome.reason };

    const verifiable =
      invoice.status === 'OPEN' &&
      latest.method === 'MPESA' &&
      provider !== null &&
      provider.id === latest.provider &&
      now.getTime() - latest.createdAt.getTime() >= VERIFY_AFTER_MS;
    if (!verifiable || !this.takeVerifySlot(latest.id, now.getTime())) return { status: 'PENDING', reason: null };

    const answer = await this.verify(provider, latest.providerRef);
    // Fix round 1 ruling: an M-Pesa push Paystack calls `abandoned` may still be live on the phone; it counts as failed
    // only once the attempt is past the approval window (PAYMENT_HOLD_MS). `failed` counts at once.
    const failed =
      answer.status === 'FAILED' || (answer.status === 'ABANDONED' && now.getTime() - latest.createdAt.getTime() >= PAYMENT_HOLD_MS);
    if (!failed) return { status: 'PENDING', reason: null };
    // Recorded once (ON CONFLICT DO NOTHING); the stored row is the answer, so a racing writer's reason wins consistently.
    const stored = await this.prisma.runInTenant(session.partial, async (db) => {
      await this.recordOutcome(db, latest.providerRef, 'VERIFY', answer.reason);
      return db.paymentAttemptOutcome.findFirst({ where: { attemptId: latest.id }, select: { reason: true } });
    });
    return { status: 'FAILED', reason: stored?.reason ?? answer.reason };
  }

  /**
   * Writes a FAILED outcome for the attempt with this provider reference, in the caller's tenant transaction. One row
   * per attempt: a second writer (initiate, verify and webhook may race) inserts nothing, never a 500. An unknown
   * reference (none in this company) writes nothing.
   */
  async recordOutcome(db: TenantDb, providerRef: string, source: OutcomeSource, reason: string | null): Promise<boolean> {
    const attempt = await db.paymentAttempt.findFirst({ where: { providerRef }, select: { id: true } });
    if (!attempt) return false;
    const { count } = await db.paymentAttemptOutcome.createMany({
      data: [
        tenantCreate<Prisma.PaymentAttemptOutcomeUncheckedCreateInput>({
          attemptId: attempt.id,
          outcome: 'FAILED',
          reason: outcomeReason(reason),
          source,
          recordedAt: this.clock.now(),
        }),
      ],
      skipDuplicates: true,
    });
    this.logger.log(`payment attempt outcome: ref=${providerRef} source=${source} written=${count === 1}`);
    return count === 1;
  }

  /**
   * The invoice's newest attempt, with its outcome (at most one). Newest = the highest attempt number n of
   * `rsd_<invoice>_<n>` (written under the company lock, so strictly increasing per invoice), never a uuid tie-break.
   */
  private async latestAttempt(db: TenantDb, invoiceId: string) {
    const rows = await db.paymentAttempt.findMany({
      where: { invoiceId },
      select: { id: true, provider: true, providerRef: true, method: true, createdAt: true, outcomes: { select: { reason: true } } },
    });
    let latest: (typeof rows)[number] | null = null;
    for (const row of rows) if (!latest || attemptNumber(row.providerRef) > attemptNumber(latest.providerRef)) latest = row;
    return latest;
  }

  /** The provider's answer; anything it throws reads PENDING (logged without the body). */
  private async verify(provider: PaymentProvider, reference: string): Promise<VerifyResult> {
    try {
      return await provider.verifyTransaction(reference);
    } catch (error) {
      this.logger.warn(`verify failed: ref=${reference} ${error instanceof Error ? error.name : 'error'}`);
      return { status: 'PENDING', reason: null };
    }
  }

  /**
   * True (and stamped) when this process may ask about the attempt now: not asked in the last VERIFY_INTERVAL_MS.
   * Stamped before the call, so parallel polls make one call. Evicts stale stamps (and any stamped in the Clock's
   * future), then the oldest past the cap, so the map stays bounded.
   */
  private takeVerifySlot(attemptId: string, nowMs: number): boolean {
    for (const [id, at] of this.verifyStamps) {
      if (nowMs - at >= VERIFY_INTERVAL_MS || at > nowMs) this.verifyStamps.delete(id);
    }
    if (this.verifyStamps.has(attemptId)) return false;
    while (this.verifyStamps.size >= VERIFY_STAMPS_MAX) {
      const oldest = this.verifyStamps.keys().next();
      if (oldest.done) break;
      this.verifyStamps.delete(oldest.value);
    }
    this.verifyStamps.set(attemptId, nowMs);
    return true;
  }

  /** The stamp count, for the bound test. */
  verifyStampCount(): number {
    return this.verifyStamps.size;
  }
}
