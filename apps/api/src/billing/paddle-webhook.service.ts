import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ProjectStatus, renewedTimes } from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { getErrorReporter } from '../common/errors/error-reporter';
import { Clock } from '../common/clock';
import { DomainException } from '../common/errors/domain.exception';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { PlatformDirectoryService } from '../platform/platform-directory.service';
import { PrismaService } from '../prisma/prisma.service';
import { tenantCreate } from '../tenancy/tenant-create';
import { currentTenant, systemTenantContext } from '../tenancy/tenant-context';
import type { TenantDb } from '../tenancy/tenant.extension';
import { PAYMENT_LOCK_CLASS } from './billing.service';
import type { NextChanges } from './paddle-next';
import { keepPaid } from './paid-seats';
import { purchaseOf, withTrialDays, type PaddlePurchase } from './paddle-purchase';
import { PaddleSubscriptionService } from './paddle-subscription.service';
import type { WebhookOutcome } from './payment-webhook.service';
import {
  PADDLE,
  parsePaddleEvent,
  type PaddleAdjustmentEvent,
  type PaddleEvent,
  type PaddlePaymentEvent,
  type PaddleSubscriptionEvent,
} from './providers/paddle-events';
import { PADDLE_SIGNATURE_HEADER, verifyPaddleSignature } from './providers/paddle-signature';
import { PaddleClient } from './providers/paddle.client';
import { providerUnavailable, webhookSignatureInvalid } from './providers/payment-provider';
import { SubscriptionService, type CurrentSubscription } from './subscription.service';

/** Paddle's transaction for a new card: nothing is charged and nothing is bought. */
const CARD_CHANGE_ORIGIN = 'subscription_payment_method_change';
/** Our own one-off charge for a change (D-204, D-227); it carries the change's id. */
const CHANGE_CHARGE_ORIGIN = 'subscription_charge';
/** The transactions that pay for a period: our checkout and Paddle's renewals. */
const PERIOD_ORIGINS: ReadonlySet<string> = new Set(['api', 'subscription_recurring']);

function isChangeCharge(event: PaddlePaymentEvent): event is PaddlePaymentEvent & { subscriptionId: string; changeId: string } {
  return event.origin === CHANGE_CHARGE_ORIGIN && event.subscriptionId !== null && event.changeId !== null;
}

/**
 * M31 (D-201): `POST /billing/webhooks/paddle`. A verified event is recorded, its company found by Paddle's ids or our
 * own reference (never an email), and applied in that company's transaction. Every handler is safe to run again.
 *
 * An event the app needs but cannot read, and any failure, is thrown: Paddle then sends it again for three days, and the
 * error is logged. Money that cannot be placed is logged as an error, never dropped silently.
 */
@Injectable()
export class PaddleWebhookService {
  private readonly logger = new Logger(PaddleWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly entitlements: EntitlementsService,
    private readonly subscriptions: SubscriptionService,
    private readonly directory: PlatformDirectoryService,
    private readonly paddle: PaddleClient,
    private readonly card: PaddleSubscriptionService,
  ) {}

  async handle(rawBody: Buffer, headers: Record<string, string | undefined>, requestId?: string): Promise<{ outcome: WebhookOutcome }> {
    if (!this.paddle.enabled()) throw DomainException.notFound('payment provider');
    const nowS = Math.floor(this.clock.now().getTime() / 1000);
    if (!verifyPaddleSignature(rawBody, headers[PADDLE_SIGNATURE_HEADER], this.paddle.webhookSecret(), nowS)) throw webhookSignatureInvalid();

    const event = this.read(rawBody);
    if (!event) return { outcome: 'IGNORED' };
    const reference = event.kind === 'ADJUSTMENT' ? null : event.reference;
    await this.directory.recordEvent({ provider: PADDLE, eventId: event.eventId, reference, outcome: 'RECEIVED' });
    const outcome = await this.apply(event, requestId);
    // A replay keeps the first delivery's outcome, unless a crash lost it.
    await this.directory.updateEventOutcome(PADDLE, event.eventId, outcome === 'DUPLICATE' ? 'APPLIED' : outcome, { onlyIf: 'RECEIVED' });
    this.logger.log(`paddle webhook ${event.kind} eventId=${event.eventId} outcome=${outcome}`);
    return { outcome };
  }

  private read(rawBody: Buffer): PaddleEvent | null {
    try {
      return parsePaddleEvent(JSON.parse(rawBody.toString('utf8')));
    } catch (error) {
      this.logger.error(`paddle webhook unreadable: ${error instanceof SyntaxError ? 'not JSON' : (error as Error).message}`);
      throw error;
    }
  }

  private async apply(event: PaddleEvent, requestId: string | undefined): Promise<WebhookOutcome> {
    const companyId = await this.directory.findProviderCompany(PADDLE, {
      transactionId: event.kind === 'SUBSCRIPTION' ? null : event.transactionId,
      subscriptionId: event.subscriptionId,
      reference: event.kind === 'ADJUSTMENT' ? null : event.reference,
    });
    if (!companyId) {
      this.logger.error(`paddle ${event.kind} belongs to no company: eventId=${event.eventId}`);
      return 'UNMATCHED';
    }
    const inCompany = <T>(fn: (db: TenantDb) => Promise<T>) =>
      this.prisma.runInTenant(systemTenantContext(companyId, requestId), fn, { retryOnDeadlock: 1 });
    switch (event.kind) {
      case 'PAYMENT': {
        const outcome = await inCompany((db) => this.applyPayment(db, event));
        // After the commit, and on a replay too: a call that failed is made again by Paddle's next delivery.
        await this.keepTrialDays(event, inCompany);
        if (isChangeCharge(event)) await this.card.finishPaid(companyId, event.subscriptionId, event.changeId, requestId);
        return outcome;
      }
      case 'SUBSCRIPTION':
        return inCompany((db) => this.applySubscription(db, event));
      case 'ADJUSTMENT':
        return inCompany((db) => this.applyAdjustment(db, event));
    }
  }

  // ---------------------------------------------------------------- payments

  /** Lock order as BillingService.applyPayment: the payment's advisory lock, the subscription row, the company. */
  private async applyPayment(db: TenantDb, event: PaddlePaymentEvent): Promise<WebhookOutcome> {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(${PAYMENT_LOCK_CLASS}::int, hashtext(${`${PADDLE}:${event.transactionId}`}))`;
    const seen = await db.providerTransactionRecord.findFirst({ where: { provider: PADDLE, transactionId: event.transactionId }, select: { status: true } });
    if (seen?.status === 'COMPLETED') return 'DUPLICATE';
    await this.subscriptions.current();
    await this.entitlements.lockCompany();
    // Read again: another payment may have moved the period while this one waited for the lock.
    const sub = await this.subscriptions.current();
    const id = await this.recordPayment(db, event);
    if (event.origin === CARD_CHANGE_ORIGIN && event.totalMinor === 0) return 'APPLIED';
    // A plan change or add-on: `subscription.updated` applies it, not its payment, which moves no period.
    // A one-off charge is the same: `finishPaid` applies its change.
    if ((event.origin === 'subscription_update' || isChangeCharge(event)) && (await this.startedHere(db, event.subscriptionId))) return 'APPLIED';

    if (event.origin === 'subscription_recurring' && !(await this.startedHere(db, event.subscriptionId))) {
      return this.unapplied(id, event, 'NOT_OUR_CHECKOUT');
    }
    const purchase = purchaseOf(event.items, this.paddle.productIds());
    if (!sub || !event.period || !PERIOD_ORIGINS.has(event.origin) || !purchase) {
      return this.unapplied(id, event, 'NOT_A_PERIOD_PAYMENT');
    }
    const paidUntil = event.origin === 'api' ? withTrialDays(event.period.endsAt, sub.trialEndsAt, event.paidAt) : event.period.endsAt;
    const inPaidTime = sub.status === 'ACTIVE' || sub.status === 'GRACE';
    if (inPaidTime && sub.periodEndsAt && paidUntil.getTime() <= sub.periodEndsAt.getTime()) {
      return this.unapplied(id, event, 'PERIOD_ALREADY_PAID');
    }
    // A paid change still open here is applied before the renewal sets what was paid for, so it is not counted twice.
    if (event.subscriptionId) await this.card.applyPendingIfHeld(db, event.subscriptionId, event.items, null, true);
    const seats = await this.takeNextSeats(db, event.subscriptionId);
    await this.renew(db, sub, purchase, { start: event.period.startsAt, end: paidUntil }, id, seats);
    await this.reportSeatMismatch(db, purchase, event);
    if (event.origin === 'api') await this.keepPaidSeats(db, purchase, id);
    return 'APPLIED';
  }

  /**
   * Whether the subscription began with a checkout our server priced. The client token is public, so a browser could open
   * one of its own on the same products at another price; its renewals must not turn access on.
   */
  private async startedHere(db: TenantDb, subscriptionId: string | null): Promise<boolean> {
    if (!subscriptionId) return false;
    return (await db.providerTransactionRecord.count({ where: { provider: PADDLE, subscriptionId, origin: 'api', reference: { not: null } } })) > 0;
  }

  /** Completes the checkout this payment came from, or adds a row for one we did not open (a renewal). */
  private async recordPayment(db: TenantDb, event: PaddlePaymentEvent): Promise<string> {
    const paid = {
      status: 'COMPLETED',
      transactionId: event.transactionId,
      subscriptionId: event.subscriptionId,
      origin: event.origin,
      invoiceNumber: event.invoiceNumber,
      currency: event.currency,
      netMinor: event.netMinor,
      taxMinor: event.taxMinor,
      totalMinor: event.totalMinor,
      periodStartsAt: event.period?.startsAt ?? null,
      periodEndsAt: event.period?.endsAt ?? null,
      paidAt: event.paidAt,
      cardType: event.card?.type ?? null,
      cardLast4: event.card?.last4 ?? null,
    };
    const open = await db.providerTransactionRecord.findFirst({
      where: {
        provider: PADDLE,
        status: 'OPEN',
        // By our reference only when Paddle's id was never stored: a renewal carries the first checkout's reference too.
        OR: [{ transactionId: event.transactionId }, ...(event.reference && event.origin === 'api' ? [{ reference: event.reference, transactionId: null }] : [])],
      },
      select: { id: true },
    });
    const id = open?.id ?? randomUUID();
    if (open) await db.providerTransactionRecord.updateMany({ where: { id }, data: paid });
    else await db.providerTransactionRecord.create({ data: tenantCreate<Prisma.ProviderTransactionRecordUncheckedCreateInput>({ id, provider: PADDLE, ...paid }), select: { id: true } });
    await this.audit.record({
      action: 'PAYMENT_RECORDED',
      entity: 'ProviderTransaction',
      entityId: id,
      actorId: null,
      after: { provider: PADDLE, transactionId: event.transactionId, origin: event.origin, currency: event.currency, totalMinor: event.totalMinor },
    });
    return id;
  }

  private async unapplied(id: string, event: PaddlePaymentEvent, reason: string): Promise<WebhookOutcome> {
    this.logger.error(`paddle payment not applied: transaction=${event.transactionId} origin=${event.origin} reason=${reason}`);
    await this.audit.record({
      action: 'PAYMENT_UNAPPLIED',
      entity: 'ProviderTransaction',
      entityId: id,
      actorId: null,
      after: { provider: PADDLE, transactionId: event.transactionId, reason },
    });
    return 'UNAPPLIED';
  }

  private async renew(db: TenantDb, sub: CurrentSubscription, purchase: PaddlePurchase, period: { start: Date; end: Date }, transactionRowId: string, seats: Record<string, number> | null): Promise<void> {
    const { planId, interval, extraProjects } = purchase;
    // As BillingService's SUBSCRIPTION effect (M17-f): each lapse gets one export.
    const resetsExport = sub.status === 'CANCELLED' || sub.status === 'READ_ONLY';
    await db.subscription.updateMany({
      where: { id: sub.id },
      data: renewedTimes(
        { planId, interval, extraProjects, earlierPeriodStarts: [], ...(resetsExport ? { exportRequestedAt: null, exportUsed: false } : {}) },
        period,
      ),
    });
    await this.audit.record({
      action: 'SUBSCRIPTION_RENEWED',
      entity: 'Subscription',
      entityId: sub.id,
      actorId: null,
      before: {
        status: sub.status,
        planId: sub.planId,
        interval: sub.interval,
        extraProjects: sub.extraProjects,
        periodEndsAt: sub.periodEndsAt?.toISOString() ?? null,
        cancelsAt: sub.cancelsAt?.toISOString() ?? null,
      },
      after: {
        status: 'ACTIVE',
        planId,
        interval,
        extraProjects,
        ...(seats ? { extraSeats: Object.entries(seats).map(([projectId, n]) => `${projectId}: ${n}`).join(', ') } : {}),
        periodStartsAt: period.start.toISOString(),
        periodEndsAt: period.end.toISOString(),
        cancelsAt: null,
        provider: PADDLE,
        providerTransactionId: transactionRowId,
      },
    });
  }

  /**
   * The next payment has come, so what waited for it starts (D-229). The plan, the interval and the extra projects are read
   * from what was paid; Paddle does not know which project a seat is for, so those are ours to set.
   */
  private async takeNextSeats(db: TenantDb, subscriptionId: string | null): Promise<Record<string, number> | null> {
    if (!subscriptionId) return null;
    const row = await db.providerSubscription.findFirst({ where: { provider: PADDLE, subscriptionId }, select: { nextChanges: true } });
    const seats = (row?.nextChanges as NextChanges | null | undefined)?.seats ?? null;
    for (const [id, extraSeats] of Object.entries(seats ?? {})) await db.project.updateMany({ where: { id, status: ProjectStatus.ACTIVE }, data: { extraSeats } });
    await db.providerSubscription.updateMany({ where: { provider: PADDLE, subscriptionId }, data: { nextInterval: null, nextChanges: Prisma.DbNull } });
    return seats;
  }

  /** Seats belong to projects, which Paddle does not know, so a difference is for the owner to settle. */
  private async reportSeatMismatch(db: TenantDb, purchase: PaddlePurchase, event: PaddlePaymentEvent): Promise<void> {
    const { _sum } = await db.project.aggregate({ where: { status: ProjectStatus.ACTIVE }, _sum: { extraSeats: true } });
    const held = _sum.extraSeats ?? 0;
    if (held !== purchase.extraSeats) {
      this.alert(`paddle seats differ: transaction=${event.transactionId} paid=${purchase.extraSeats} held=${held}`);
    }
  }

  /**
   * Seats added free in the trial after the checkout had been priced are not part of the first payment, so they go, as extra
   * projects do in `renew` (D-233). Not at a renewal: a difference there can be ours, and is only reported.
   */
  private async keepPaidSeats(db: TenantDb, purchase: PaddlePurchase, transactionRowId: string): Promise<void> {
    const where = { status: ProjectStatus.ACTIVE, extraSeats: { gt: 0 } };
    const projects = await db.project.findMany({ where, select: { id: true, extraSeats: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    if (projects.length === 0) return;
    const { seatsPerProject } = await db.plan.findUniqueOrThrow({ where: { id: purchase.planId }, select: { seatsPerProject: true } });
    const users = await db.user.groupBy({ by: ['homeProjectId'], where: { active: true, homeProjectId: { in: projects.map((p) => p.id) } }, _count: { _all: true } });
    const used = new Map(users.map((u) => [u.homeProjectId, u._count._all]));
    const held = projects.map((p) => ({ ...p, free: seatsPerProject + p.extraSeats - (used.get(p.id) ?? 0) }));
    for (const { id, from, to } of keepPaid(held, purchase.extraSeats)) {
      await db.project.updateMany({ where: { id }, data: { extraSeats: to } });
      await this.audit.record({
        action: 'PROJECT_UPDATED',
        entity: 'Project',
        entityId: id,
        actorId: null,
        before: { extraSeats: from },
        after: { extraSeats: to, provider: PADDLE, providerTransactionId: transactionRowId },
      });
    }
  }

  /**
   * Moves Paddle's first renewal to the end of the period we granted, when that includes unused trial days. Reads
   * Paddle's date first, so running again changes nothing; a period that has since moved on is left alone.
   */
  private async keepTrialDays(event: PaddlePaymentEvent, inCompany: <T>(fn: (db: TenantDb) => Promise<T>) => Promise<T>): Promise<void> {
    if (event.origin !== 'api' || !event.period || !event.subscriptionId) return;
    const sub = await inCompany((db) => db.subscription.findFirst({ select: { trialEndsAt: true, periodEndsAt: true, status: true } }));
    const paidUntil = withTrialDays(event.period.endsAt, sub?.trialEndsAt ?? null, event.paidAt);
    if (paidUntil.getTime() === event.period.endsAt.getTime()) return;
    if (sub?.status !== 'ACTIVE' || sub.periodEndsAt?.getTime() !== paidUntil.getTime()) return;
    const atPaddle = await this.paddle.getSubscription(event.subscriptionId);
    if (atPaddle.status !== 'active' || !atPaddle.nextBilledAt || atPaddle.nextBilledAt.getTime() >= paidUntil.getTime()) return;
    await this.paddle.moveNextBilling(event.subscriptionId, paidUntil);
  }

  // ---------------------------------------------------------------- subscriptions and refunds

  /** Keeps the newest state: an event older than the stored one changes nothing. It never moves a paid period. */
  private async applySubscription(db: TenantDb, event: PaddleSubscriptionEvent): Promise<WebhookOutcome> {
    const items = JSON.stringify(event.items);
    // The lock order of every billing write; the change and cancel below need both.
    await this.subscriptions.current();
    await this.entitlements.lockCompany();
    const before = await db.providerSubscription.findFirst({ where: { provider: PADDLE, subscriptionId: event.subscriptionId }, select: { cancelsAt: true } });
    const written = await db.$executeRaw`
      INSERT INTO "provider_subscriptions" ("id", "companyId", "provider", "subscriptionId", "customerId", "status", "items", "nextBilledAt", "cancelsAt", "canceledAt", "lastEventAt")
      VALUES (${randomUUID()}::uuid, app_current_company(), ${PADDLE}, ${event.subscriptionId}, ${event.customerId}, ${event.status}, ${items}::jsonb,
              ${event.nextBilledAt}::timestamptz, ${event.cancelsAt}::timestamptz, ${event.canceledAt}::timestamptz, ${event.occurredAt}::timestamptz)
      ON CONFLICT ("provider", "subscriptionId") DO UPDATE SET
        "customerId" = EXCLUDED."customerId", "status" = EXCLUDED."status", "items" = EXCLUDED."items", "nextBilledAt" = EXCLUDED."nextBilledAt",
        "cancelsAt" = EXCLUDED."cancelsAt", "canceledAt" = EXCLUDED."canceledAt", "lastEventAt" = EXCLUDED."lastEventAt"
      WHERE "provider_subscriptions"."lastEventAt" <= EXCLUDED."lastEventAt"`;
    const live = await db.providerSubscription.count({ where: { provider: PADDLE, status: { not: 'canceled' } } });
    if (live > 1) this.alert(`paddle: a company has ${live} live subscriptions: subscription=${event.subscriptionId}`);
    if (written !== 1) return 'DUPLICATE';
    await this.card.applyPendingIfHeld(db, event.subscriptionId, event.items, event.nextBilledAt);
    await this.followCancel(db, event, before?.cancelsAt ?? null);
    return 'APPLIED';
  }

  /**
   * A cancel or its undo made at Paddle (its emails and portal offer both), or one of ours whose last write was lost. The
   * company keeps the time it paid for, also when the subscription there ended at once. An unpaid renewal is not a
   * cancel: the company is then past its paid time, and its own clock moves it to read-only (plan ruling 6).
   */
  private async followCancel(db: TenantDb, event: PaddleSubscriptionEvent, cancelledBefore: Date | null): Promise<void> {
    const sub = await this.subscriptions.current();
    if (!sub || sub.status !== 'ACTIVE' || !sub.periodEndsAt) return;
    const others = await db.providerSubscription.count({ where: { provider: PADDLE, status: { not: 'canceled' }, subscriptionId: { not: event.subscriptionId } } });
    if (others > 0) return;
    const ends = event.cancelsAt !== null || event.status === 'canceled';
    if (ends && !sub.cancelsAt) {
      await db.subscription.updateMany({ where: { id: sub.id }, data: { cancelsAt: sub.periodEndsAt, cancelledAt: event.occurredAt } });
      await this.audit.record({
        action: 'SUBSCRIPTION_CANCELLED',
        entity: 'Subscription',
        entityId: sub.id,
        actorId: null,
        before: { status: sub.status },
        after: { status: sub.status, cancelledAt: event.occurredAt.toISOString(), cancelsAt: sub.periodEndsAt.toISOString(), provider: PADDLE },
      });
    } else if (!ends && sub.cancelsAt && cancelledBefore) {
      await db.subscription.updateMany({ where: { id: sub.id }, data: { cancelsAt: null, cancelledAt: null } });
      await this.audit.record({
        action: 'SUBSCRIPTION_CANCEL_UNDONE',
        entity: 'Subscription',
        entityId: sub.id,
        actorId: null,
        before: { cancelsAt: sub.cancelsAt.toISOString(), cancelledAt: sub.cancelledAt?.toISOString() ?? null },
        after: { cancelsAt: null, cancelledAt: null, provider: PADDLE },
      });
    }
  }

  /** Recorded and raised for the owner; it does not touch access by itself (plan ruling 14). */
  private async applyAdjustment(db: TenantDb, event: PaddleAdjustmentEvent): Promise<WebhookOutcome> {
    const payment = await db.providerTransactionRecord.findFirst({ where: { provider: PADDLE, transactionId: event.transactionId }, select: { id: true } });
    if (!payment) {
      // Its payment may still be on the way: Paddle sends this again.
      this.logger.error(`paddle ${event.action} of a payment we do not hold: adjustment=${event.adjustmentId}`);
      throw providerUnavailable();
    }
    const written = await db.$executeRaw`
      INSERT INTO "provider_adjustments" ("id", "companyId", "provider", "adjustmentId", "transactionRowId", "action", "status", "currency", "taxMinor", "totalMinor", "lastEventAt")
      VALUES (${randomUUID()}::uuid, app_current_company(), ${PADDLE}, ${event.adjustmentId}, ${payment.id}::uuid, ${event.action}, ${event.status}, ${event.currency},
              ${event.taxMinor}, ${event.totalMinor}, ${event.occurredAt}::timestamptz)
      ON CONFLICT ("provider", "adjustmentId") DO UPDATE SET "status" = EXCLUDED."status", "lastEventAt" = EXCLUDED."lastEventAt"
      WHERE "provider_adjustments"."lastEventAt" < EXCLUDED."lastEventAt"`;
    if (written !== 1) return 'DUPLICATE';
    // The owner decides what follows: a refund or a chargeback never ends access by itself (plan ruling 14).
    const message = `paddle ${event.action} ${event.status}: adjustment=${event.adjustmentId} transaction=${event.transactionId}`;
    this.alert(message);
    return 'APPLIED';
  }

  /** Logged, and raised for the owner to settle by hand. */
  private alert(message: string): void {
    this.logger.error(message);
    const { companyId, requestId } = currentTenant();
    getErrorReporter().report(new Error(message), { companyId, ...(requestId ? { requestId } : {}) });
  }
}
