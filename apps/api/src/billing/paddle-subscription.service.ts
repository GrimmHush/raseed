import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { BillingInterval, DAY_MS, ERROR_CODES, EXTRA_PROJECTS_MAX, ProjectStatus, addInterval, cancelScheduled, planCancel, type CancelInput, type PaddleChangeInput, type PaddlePreview, type BillingIntervalValue, type PlanIdValue } from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { DomainException } from '../common/errors/domain.exception';
import { getErrorReporter } from '../common/errors/error-reporter';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';
import { callerLocale } from '../reports/caller-locale';
import { AfterCommitEffect } from '../reports/pdf/after-commit';
import { TenantSessionCheck } from '../tenancy/tenant-session-check';
import { currentTenant, systemTenantContext } from '../tenancy/tenant-context';
import type { TenantDb } from '../tenancy/tenant.extension';
import { BillingService } from './billing.service';
import { changeCharge, checkoutItems, holds, purchaseTotal, type PaddlePurchase } from './paddle-purchase';
import { payPageUrl } from './paddle-urls';
import { cardSubscriptionEnded, chargingSubscriptions } from './paddle-view';
import type { PaySession } from './payments.service';
import { PlanPricesService } from './plan-prices.service';
import { PADDLE, type PaddleItem } from './providers/paddle-events';
import { BelowMinimumChargeError, MINIMUM_CHARGE_MINOR, PaddleClient, type PaddleCheckoutItem } from './providers/paddle.client';
import { providerUnavailable } from './providers/payment-provider';
import { SubscriptionService, type CurrentSubscription } from './subscription.service';

/** What `provider_subscriptions.pendingChange` holds: the change asked for, and everything the subscription then has. */
interface PendingChange {
  id: string;
  /** LOWER holds the place of a change while Paddle is told of a smaller price: there is nothing to apply here. */
  change: PaddleChangeInput | { kind: 'LOWER' };
  target: PaddlePurchase;
  /** The change starts at `renewsAt` and costs nothing now: another billing interval after the paid year (D-227). */
  atRenewal?: boolean;
  /** The renewal it was priced up to: a one-off charge pays for nothing after it. Absent when unknown. */
  renewsAt?: string;
}

/** Past this, a change Paddle has not made was refused or lost: its call gives up after 10 seconds. */
const PENDING_SETTLE_MS = 2 * 60_000;
/** How long the amount shown for a new year may be confirmed. */
const PREVIEW_VALID_MS = 60 * 60_000;
const RENEWAL_GUARD_MS = 30 * 60_000;
/** How often one lowering starts over because the company lowered more while Paddle was being told. */
const LOWER_ROUNDS = 3;

/** Paddle keeps microseconds and we keep milliseconds. */
const SAME_INSTANT_MS = 1_000;

/** A checked change: what the subscription then holds, and how it is paid for. */
interface PlannedChange {
  subscriptionId: string;
  items: PaddleCheckoutItem[];
  target: PaddlePurchase;
  renewsAt: Date | null;
  atRenewal: boolean;
  /** What the card pays now by our own count; null when Paddle prorates it. */
  chargeMinor: number | null;
}

function unavailable(status: string | undefined, reason: string): DomainException {
  return DomainException.conflict(ERROR_CODES.BILLING_ACTION_UNAVAILABLE, { status, reason });
}

/**
 * M31 (D-203): what a company does with its card subscription after the first payment. Paddle is never called inside a
 * transaction. What costs money is asked of Paddle first and applied here once it has been paid; what costs nothing is
 * changed here first and Paddle is told afterwards.
 */
@Injectable()
export class PaddleSubscriptionService {
  private readonly logger = new Logger(PaddleSubscriptionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly entitlements: EntitlementsService,
    private readonly subscriptions: SubscriptionService,
    private readonly billing: BillingService,
    private readonly prices: PlanPricesService,
    private readonly paddle: PaddleClient,
  ) {}

  // ---------------------------------------------------------------- buying more

  async preview(input: PaddleChangeInput, session: PaySession): Promise<PaddlePreview> {
    const planned = await this.planFor(input, session);
    const { subscriptionId, items, chargeMinor } = planned;
    if (planned.atRenewal) {
      const later = await this.paddle.previewItems(subscriptionId, items, false);
      return {
        currency: later.currency_code,
        atMinimum: false,
        atRenewal: true,
        netMinor: 0,
        taxMinor: 0,
        totalMinor: 0,
        nextTotalMinor: later.next_transaction?.details.totals.total ?? null,
        nextBilledAt: planned.renewsAt?.toISOString() ?? null,
      };
    }
    let p: Awaited<ReturnType<PaddleClient['previewItems']>>;
    let atMinimum = false;
    try {
      p = chargeMinor === null ? await this.paddle.previewItems(subscriptionId, items, true) : await this.previewOwnCharge(planned, input, chargeMinor);
      atMinimum = chargeMinor === MINIMUM_CHARGE_MINOR;
    } catch (error) {
      if (!(error instanceof BelowMinimumChargeError)) throw error;
      p = await this.previewOwnCharge(planned, input, MINIMUM_CHARGE_MINOR);
      atMinimum = true;
    }
    const now = p.immediate_transaction?.details.totals;
    return {
      currency: p.currency_code,
      atMinimum,
      netMinor: now?.subtotal ?? 0,
      taxMinor: now?.tax ?? 0,
      totalMinor: now?.total ?? 0,
      nextTotalMinor: p.next_transaction?.details.totals.total ?? null,
      nextBilledAt: p.next_billed_at?.toISOString() ?? null,
    };
  }

  private async previewOwnCharge({ subscriptionId, items }: PlannedChange, input: PaddleChangeInput, amountMinor: number): ReturnType<PaddleClient['previewItems']> {
    const [charge, later] = await Promise.all([
      this.paddle.previewCharge(subscriptionId, { productId: this.boughtProduct(input), amountMinor }),
      this.paddle.previewItems(subscriptionId, items, false),
    ]);
    return { ...later, immediate_transaction: charge.immediate_transaction };
  }

  /** `plan`, after asking Paddle whether it would credit what is already paid (D-227). */
  private async planFor(input: PaddleChangeInput, session: PaySession): Promise<PlannedChange> {
    const credits = await this.paddleCredits(session);
    return this.inSession(session, (db) => this.plan(db, input, credits));
  }

  private async paddleCredits(session: PaySession): Promise<boolean> {
    const live = await this.inSession(session, (db) => this.live(db));
    return live?.status !== 'active' || (await this.paddle.getSubscription(live.subscriptionId)).credits;
  }

  /**
   * Charges the card for the difference, then applies the change. The change is written down first: if this process dies
   * after Paddle has charged, the webhook, the next change or the daily check finds it and finishes it.
   */
  async change(input: PaddleChangeInput, session: PaySession): Promise<void> {
    await this.settle(session.partial.companyId, session.partial.requestId);
    const credits = await this.paddleCredits(session);
    const { planned, pending } = await this.inSession(session, async (db) => {
      const planned = await this.plan(db, input, credits);
      const pending: PendingChange = { id: randomUUID(), change: input, target: planned.target, ...(planned.atRenewal ? { atRenewal: true } : {}), ...(planned.renewsAt ? { renewsAt: planned.renewsAt.toISOString() } : {}) };
      const { count } = await db.providerSubscription.updateMany({
        where: { provider: PADDLE, subscriptionId: planned.subscriptionId, pendingChange: { equals: Prisma.DbNull } },
        data: { pendingChange: pending as unknown as Prisma.InputJsonObject, pendingAt: this.clock.now() },
      });
      if (count !== 1) throw unavailable('ACTIVE', 'CHANGE_IN_PROGRESS');
      return { planned, pending };
    });
    const { subscriptionId } = planned;
    let nextBilledAt: Date | null;
    try {
      nextBilledAt = await this.charge(planned, input, pending.id, session.partial.companyId);
    } catch (error) {
      // Refused: nothing was charged. Unreachable: it may have been, so the change stays written down.
      if (error instanceof DomainException && error.code === ERROR_CODES.PAYMENT_REQUEST_DECLINED) {
        await this.prisma.runInTenant(session.partial, (db) => this.forget(db, subscriptionId, pending.id));
      }
      throw error;
    }
    const now = await this.prisma.runInTenant(
      session.partial,
      async (db) => {
        await this.applyPending(db, subscriptionId, pending.id, nextBilledAt);
        const sub = await this.subscriptions.current();
        return sub ? this.atPaddle(db, sub) : null;
      },
      { retryOnDeadlock: 1 },
    );
    // Something was lowered while Paddle was charging: that lowering was refused its turn, so it is sent now.
    if (now && !samePurchase(now, pending.target)) await this.lower(session.partial.companyId, session.partial.requestId);
  }

  /**
   * Pays for the change and sets the items; answers when the card is charged next. Paddle prorates it, unless it would not
   * credit what is paid or a new period starts: then the amount is ours, taken on its own (D-227). When it is less than
   * Paddle can take from a card, the smallest payment is taken instead, never nothing (D-204).
   */
  private async charge(planned: PlannedChange, input: PaddleChangeInput, changeId: string, companyId: string): Promise<Date | null> {
    const { subscriptionId, items, chargeMinor } = planned;
    if (planned.atRenewal && planned.renewsAt) return this.startAtRenewal(subscriptionId, items, planned.renewsAt, companyId);
    let amountMinor = chargeMinor;
    if (amountMinor === null) {
      try {
        return await this.paddle.setItems(subscriptionId, items, true);
      } catch (error) {
        if (!(error instanceof BelowMinimumChargeError)) throw error;
        amountMinor = MINIMUM_CHARGE_MINOR;
      }
    }
    await this.paddle.chargeOnce(subscriptionId, { productId: this.boughtProduct(input), changeId, amountMinor });
    return this.setPaidItems(subscriptionId, items, companyId);
  }

  /**
   * After a one-off charge. The company has paid, so a refusal here is not "declined": the change stays written down, the
   * owner is told, and the webhook, the next change or the daily check tries again until the renewal it was paid up to.
   */
  private setPaidItems(subscriptionId: string, items: readonly PaddleCheckoutItem[], companyId: string): Promise<Date | null> {
    return this.mustFinish(() => this.paddle.setItems(subscriptionId, items, false), `a paid change was refused its items: subscription=${subscriptionId}`, companyId);
  }

  /** Another interval starts a period at Paddle at once, so its next payment is put back to the end of the paid one. */
  private async startAtRenewal(subscriptionId: string, items: readonly PaddleCheckoutItem[], renewsAt: Date, companyId: string): Promise<Date> {
    await this.paddle.setItems(subscriptionId, items, false);
    return this.keepRenewal(subscriptionId, renewsAt, companyId);
  }

  private async keepRenewal(subscriptionId: string, renewsAt: Date, companyId: string): Promise<Date> {
    await this.mustFinish(() => this.paddle.moveNextBilling(subscriptionId, renewsAt), `a renewal could not be put back to ${renewsAt.toISOString()}: subscription=${subscriptionId}`, companyId);
    return renewsAt;
  }

  /** The second half of a change: refused, it stays written down and is tried again, and the owner is told. */
  private async mustFinish<T>(call: () => Promise<T>, problem: string, companyId: string): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (!(error instanceof DomainException) || error.code !== ERROR_CODES.PAYMENT_REQUEST_DECLINED) throw error;
      this.alert(`paddle: ${problem}`, companyId);
      throw providerUnavailable();
    }
  }

  /** Logged, and raised for the owner to settle by hand. */
  private alert(message: string, companyId: string): void {
    this.logger.error(message);
    getErrorReporter().report(new Error(message), { companyId });
  }

  private boughtProduct(input: PaddleChangeInput): string {
    const products = this.paddle.productIds();
    switch (input.kind) {
      case 'PLAN':
        return products[input.planId];
      case 'EXTRA_SEATS':
        return products.EXTRA_SEAT;
      case 'EXTRA_PROJECTS':
        return products.EXTRA_PROJECT;
    }
  }

  /** What the change leads to, checked under the company lock against today's plan, projects and card subscription. */
  private async plan(db: TenantDb, input: PaddleChangeInput, credits: boolean): Promise<PlannedChange> {
    const sub = await this.locked();
    if (input.kind === 'EXTRA_SEATS') await this.assertActiveProject(db, input.projectId);
    const live = await this.live(db);
    if (!live || sub.status !== 'ACTIVE') throw unavailable(sub.status, live ? 'CARD_PAYMENT_DUE' : 'NO_CARD_SUBSCRIPTION');
    if (live.status !== 'active') throw unavailable(sub.status, 'CARD_PAYMENT_DUE');
    // Paddle refuses a change this close to a renewal it may already be charging for.
    if (live.nextBilledAt && live.nextBilledAt.getTime() - this.clock.now().getTime() < RENEWAL_GUARD_MS) throw unavailable(sub.status, 'RENEWAL_DUE');
    if (input.nextBilledAt && live.nextBilledAt && live.nextBilledAt.getTime() > new Date(input.nextBilledAt).getTime()) throw unavailable(sub.status, 'PREVIEW_OUTDATED');
    if (live.cancelsAt || cancelScheduled(sub, this.clock.now())) throw unavailable(sub.status, 'CANCEL_SCHEDULED');
    const held = await this.held(db, sub);
    const target = await this.target(db, held, input);
    const renewsOn = live.nextInterval ?? held.interval;
    const wanted = (input.kind === 'PLAN' ? input.interval : undefined) ?? renewsOn;
    const items = await this.items({ ...target, interval: wanted });
    const common = { subscriptionId: live.subscriptionId, items, target: { ...target, interval: wanted }, renewsAt: live.nextBilledAt };
    // A paid year is never refunded: monthly billing starts when it ends, and until then can be taken back.
    if (wanted !== renewsOn && held.interval === BillingInterval.ANNUAL) {
      if (target.planId !== held.planId) throw unavailable(sub.status, 'INTERVAL_AT_RENEWAL');
      // Our own date: Paddle's events of an earlier switch may still be bringing a passing one.
      if (!sub.periodEndsAt) throw unavailable(sub.status, 'RENEWAL_DUE');
      return { ...common, renewsAt: sub.periodEndsAt, atRenewal: true, chargeMinor: null };
    }
    const newPeriod = wanted !== renewsOn;
    const now = this.clock.now();
    // The credit shrinks as the month goes by: a confirmation left open too long is asked again.
    if (newPeriod && input.nextBilledAt && addInterval(now, wanted).getTime() - new Date(input.nextBilledAt).getTime() > PREVIEW_VALID_MS) throw unavailable(sub.status, 'PREVIEW_OUTDATED');
    const [from, to] = [await this.items(held), await this.items({ ...target, interval: newPeriod ? wanted : held.interval })];
    const endsAt = sub.periodEndsAt ?? live.nextBilledAt;
    const due = sub.periodStartsAt && endsAt ? changeCharge(from, to, { startsAt: sub.periodStartsAt, endsAt }, now) : purchaseTotal(to);
    if (input.kind === 'PLAN' && (newPeriod ? due : purchaseTotal(to) - purchaseTotal(from)) <= 0) throw unavailable(sub.status, 'USE_DOWNGRADE');
    // Paddle prorates only between items it has billed, on the interval the period was paid on.
    const ours = newPeriod || !credits || live.nextInterval !== null;
    return { ...common, atRenewal: false, chargeMinor: ours ? Math.max(due, MINIMUM_CHARGE_MINOR) : null };
  }

  private async assertActiveProject(db: TenantDb, projectId: string): Promise<void> {
    const project = await db.project.findFirst({ where: { id: projectId }, select: { status: true } });
    if (!project) throw DomainException.notFound('project');
    if (project.status !== ProjectStatus.ACTIVE) throw DomainException.conflict(ERROR_CODES.PROJECT_ARCHIVED, { projectId });
  }

  private async target(db: TenantDb, held: PaddlePurchase, input: PaddleChangeInput): Promise<PaddlePurchase> {
    switch (input.kind) {
      case 'PLAN': {
        const plan = await db.plan.findUnique({ where: { id: input.planId } });
        if (!plan) throw DomainException.notFound('plan');
        const fit = await this.entitlements.downgradeFit(plan);
        // Another billing interval on the same plan asks for nothing more.
        if (!fit.fits && input.planId !== held.planId) throw DomainException.conflict(ERROR_CODES.PLAN_DOWNGRADE_BLOCKED, fit.details);
        return { ...held, planId: input.planId };
      }
      case 'EXTRA_SEATS':
        return { ...held, extraSeats: held.extraSeats + input.qty };
      case 'EXTRA_PROJECTS':
        if (held.extraProjects + input.qty > EXTRA_PROJECTS_MAX) throw unavailable('ACTIVE', 'EXTRA_PROJECTS_MAX');
        return { ...held, extraProjects: held.extraProjects + input.qty };
    }
  }

  /**
   * Applies this one change, once: whoever comes second finds nothing to do. By its id, so that a newer change, written
   * down meanwhile and not yet charged, is never applied in its place.
   */
  private async applyPending(db: TenantDb, subscriptionId: string, changeId: string, nextBilledAt: Date | null): Promise<boolean> {
    const sub = await this.locked();
    const row = await db.providerSubscription.findFirst({ where: { provider: PADDLE, subscriptionId }, select: { pendingChange: true } });
    const pending = row?.pendingChange as unknown as PendingChange | null | undefined;
    if (pending?.id !== changeId) return false;
    await this.forget(db, subscriptionId, pending.id);
    const { change } = pending;
    const by = { provider: PADDLE, subscriptionId, changeId };
    switch (change.kind) {
      case 'LOWER':
        return true;
      case 'PLAN':
        if (pending.atRenewal) await this.applyAtRenewal(db, sub, pending, by);
        else await this.applyPlan(db, sub, { planId: change.planId, interval: pending.target.interval, switched: change.interval !== undefined }, nextBilledAt, by);
        return true;
      case 'EXTRA_PROJECTS':
        await db.subscription.updateMany({ where: { id: sub.id }, data: { extraProjects: { increment: change.qty } } });
        await this.audit.record({
          action: 'EXTRA_PROJECTS_PURCHASED',
          entity: 'Subscription',
          entityId: sub.id,
          before: { extraProjects: sub.extraProjects },
          after: { extraProjects: sub.extraProjects + change.qty, qty: change.qty, ...by },
        });
        return true;
      case 'EXTRA_SEATS': {
        const project = await db.project.findFirst({ where: { id: change.projectId }, select: { extraSeats: true, status: true } });
        // Archived while the card was being charged: its seats would count for nothing, and the daily check reports it.
        if (project?.status !== ProjectStatus.ACTIVE) {
          this.logger.error(`paddle: seats paid for a project that is no longer active: subscription=${subscriptionId} project=${change.projectId} qty=${change.qty}`);
          return true;
        }
        await db.project.updateMany({ where: { id: change.projectId }, data: { extraSeats: { increment: change.qty } } });
        await this.audit.record({
          action: 'EXTRA_SEATS_PURCHASED',
          entity: 'Project',
          entityId: change.projectId,
          before: { extraSeats: project.extraSeats },
          after: { projectId: change.projectId, extraSeats: project.extraSeats + change.qty, qty: change.qty, ...by },
        });
        return true;
      }
    }
  }

  /** A plan change, with a new paid period when it also moved to yearly billing (D-227). */
  private async applyPlan(
    db: TenantDb,
    sub: CurrentSubscription,
    to: { planId: PlanIdValue; interval: BillingIntervalValue; switched: boolean },
    nextBilledAt: Date | null,
    by: { provider: string; subscriptionId: string; changeId: string },
  ): Promise<void> {
    const now = this.clock.now();
    // While monthly billing waits for the renewal, `interval` is that one and the paid year goes on.
    const newPeriod = to.switched && to.interval === BillingInterval.ANNUAL && sub.interval !== BillingInterval.ANNUAL;
    const full = addInterval(now, BillingInterval.ANNUAL);
    // Paddle's own date, so that both sides renew at the same moment; ours when its answer was lost.
    const periodEndsAt = nextBilledAt && nextBilledAt.getTime() > full.getTime() - DAY_MS ? nextBilledAt : full;
    const period = newPeriod ? { interval: to.interval, periodStartsAt: now, periodEndsAt } : {};
    await db.subscription.updateMany({ where: { id: sub.id }, data: { planId: to.planId, ...period, ...(newPeriod ? { earlierPeriodStarts: [], ...(sub.cancelsAt ? { cancelsAt: periodEndsAt } : {}) } : {}) } });
    if (newPeriod) await db.providerSubscription.updateMany({ where: { provider: PADDLE, subscriptionId: by.subscriptionId }, data: { nextBilledAt: periodEndsAt } });
    await this.audit.record({
      action: 'SUBSCRIPTION_PLAN_CHANGED',
      entity: 'Subscription',
      entityId: sub.id,
      before: { planId: sub.planId, ...(newPeriod ? { interval: sub.interval, periodEndsAt: sub.periodEndsAt?.toISOString() ?? null } : {}) },
      after: {
        planId: to.planId,
        reason: newPeriod ? 'INTERVAL' : 'UPGRADE',
        ...(newPeriod ? { interval: to.interval, periodStartsAt: now.toISOString(), periodEndsAt: periodEndsAt.toISOString() } : {}),
        ...by,
      },
    });
  }

  /** Nothing changes for the company until the renewal: only what it renews on. */
  private async applyAtRenewal(db: TenantDb, sub: CurrentSubscription, { target, renewsAt }: PendingChange, by: { provider: string; subscriptionId: string; changeId: string }): Promise<void> {
    const nextInterval = target.interval === sub.interval ? null : target.interval;
    await db.providerSubscription.updateMany({ where: { provider: PADDLE, subscriptionId: by.subscriptionId }, data: { nextInterval, ...(renewsAt ? { nextBilledAt: new Date(renewsAt) } : {}) } });
    await this.audit.record({
      action: 'SUBSCRIPTION_PLAN_CHANGED',
      entity: 'Subscription',
      entityId: sub.id,
      before: { planId: sub.planId, interval: sub.interval },
      after: { planId: sub.planId, reason: 'INTERVAL_AT_RENEWAL', renewsOn: target.interval, renewsAt: renewsAt ?? null, ...by },
    });
  }

  /**
   * The webhook's half of `applyPending`: only when Paddle now holds what the change leads to. `nextBilledAt` is Paddle's:
   * a change that waits for the renewal is complete only once that date is back where it was.
   */
  async applyPendingIfHeld(db: TenantDb, subscriptionId: string, items: readonly PaddleItem[], nextBilledAt: Date | null): Promise<boolean> {
    const row = await db.providerSubscription.findFirst({ where: { provider: PADDLE, subscriptionId }, select: { pendingChange: true } });
    const pending = row?.pendingChange as unknown as PendingChange | null | undefined;
    if (!pending || !holds(items, pending.target, this.paddle.productIds())) return false;
    if (pending.atRenewal && !renewsThen(nextBilledAt, pending)) return false;
    return this.applyPending(db, subscriptionId, pending.id, nextBilledAt);
  }

  /** The webhook's half for a one-off charge: Paddle's items do not show that it was paid, only the payment does. */
  async finishPaid(companyId: string, subscriptionId: string, changeId: string, requestId?: string): Promise<void> {
    const { open, applied } = await this.prisma.runInTenant(systemTenantContext(companyId, requestId), async (db) => ({
      open: await db.providerSubscription.count({ where: { provider: PADDLE, subscriptionId, pendingChange: { path: ['id'], equals: changeId } } }),
      applied: await db.auditLog.count({
        where: { action: { in: ['SUBSCRIPTION_PLAN_CHANGED', 'EXTRA_PROJECTS_PURCHASED', 'EXTRA_SEATS_PURCHASED'] }, after: { path: ['changeId'], equals: changeId } },
      }),
    }));
    // Too early to tell from a change still running: `settle` refuses, and Paddle's next delivery asks again.
    if (open > 0) await this.settle(companyId, requestId);
    else if (applied === 0) this.alert(`paddle: a one-off charge was paid and its change was never applied: subscription=${subscriptionId} change=${changeId}`, companyId);
  }

  /**
   * Finishes a change a crash or an unreachable Paddle left open: applied if Paddle made it or its one-off charge was
   * paid, forgotten if neither.
   */
  async settle(companyId: string, requestId?: string): Promise<void> {
    const inCompany = <T>(fn: (db: TenantDb) => Promise<T>) => this.prisma.runInTenant(systemTenantContext(companyId, requestId), fn, { retryOnDeadlock: 1 });
    const open = await inCompany((db) =>
      db.providerSubscription.findFirst({ where: { provider: PADDLE, pendingAt: { not: null } }, select: { subscriptionId: true, pendingAt: true, pendingChange: true } }),
    );
    if (!open?.pendingAt) return;
    const pending = open.pendingChange as unknown as PendingChange;
    const theirs = await this.paddle.getSubscription(open.subscriptionId);
    const { items } = theirs;
    if (await inCompany((db) => this.applyPendingIfHeld(db, open.subscriptionId, items, theirs.nextBilledAt))) return;
    if (this.clock.now().getTime() - open.pendingAt.getTime() < PENDING_SETTLE_MS) throw unavailable('ACTIVE', 'CHANGE_IN_PROGRESS');
    // The new interval was set and the date was not put back: Paddle would charge too early. Once it has renewed, nothing is left to do.
    if (pending.atRenewal && pending.renewsAt && theirs.status === 'active' && this.matches(items, pending.target) && new Date(pending.renewsAt) > this.clock.now()) {
      const renewsAt = await this.keepRenewal(open.subscriptionId, new Date(pending.renewsAt), companyId);
      await inCompany((db) => this.applyPending(db, open.subscriptionId, pending.id, renewsAt));
      return;
    }
    if (pending.change.kind !== 'LOWER' && !pending.atRenewal && (await this.paddle.chargePaid(open.subscriptionId, pending.id))) {
      const renewed = pending.renewsAt !== undefined && theirs.nextBilledAt !== null && theirs.nextBilledAt.getTime() > new Date(pending.renewsAt).getTime();
      if (theirs.status === 'active' && !renewed) {
        const nextBilledAt = await this.setPaidItems(open.subscriptionId, await inCompany(() => this.items(pending.target)), companyId);
        await inCompany((db) => this.applyPending(db, open.subscriptionId, pending.id, nextBilledAt));
        return;
      }
      // What it paid for is over: applied now, it would give the new period without paying for it.
      this.alert(`paddle: a one-off charge was paid but its period ended first, refund it: subscription=${open.subscriptionId} change=${pending.id}`, companyId);
    }
    await inCompany((db) => this.forget(db, open.subscriptionId, pending.id));
  }

  private async forget(db: TenantDb, subscriptionId: string, changeId: string): Promise<void> {
    await db.providerSubscription.updateMany({
      where: { provider: PADDLE, subscriptionId, pendingChange: { path: ['id'], equals: changeId } },
      data: { pendingChange: Prisma.DbNull, pendingAt: null },
    });
  }

  // ---------------------------------------------------------------- using less

  /** A route's answer whose request lowered what the company pays for: Paddle is told once the request has committed. */
  afterLowering<T>(value: T): AfterCommitEffect<T> {
    const { companyId, requestId } = currentTenant();
    return new AfterCommitEffect(value, () => this.lower(companyId, requestId));
  }

  /**
   * After a smaller plan, fewer add-ons or an archived project has been saved: the next payment becomes lower. Charges and
   * refunds nothing. Only ever lowers. A failure is logged and never undoes the change; the daily check reports the
   * difference until it is settled.
   */
  async lower(companyId: string, requestId?: string): Promise<void> {
    if (!this.paddle.enabled()) return;
    try {
      for (let round = 0; round < LOWER_ROUNDS && (await this.lowerOnce(companyId, requestId)); round += 1);
    } catch (error) {
      this.logger.error(`paddle: the next payment could not be lowered: company=${companyId} ${error instanceof DomainException ? error.code : (error as Error).name}`);
    }
  }

  /** True when the company lowered more meanwhile. Takes the place of a change, so that no purchase runs beside it. */
  private async lowerOnce(companyId: string, requestId?: string): Promise<boolean> {
    await this.settle(companyId, requestId);
    const inCompany = <T>(fn: (db: TenantDb) => Promise<T>) => this.prisma.runInTenant(systemTenantContext(companyId, requestId), fn, { retryOnDeadlock: 1 });
    const id = randomUUID();
    const ours = await inCompany(async (db) => {
      const sub = await this.locked();
      const live = await this.live(db);
      if (!live || live.status !== 'active' || live.cancelsAt || sub.status !== 'ACTIVE') return null;
      const held = await this.atPaddle(db, sub);
      const pending: PendingChange = { id, change: { kind: 'LOWER' }, target: held };
      const { count } = await db.providerSubscription.updateMany({
        where: { provider: PADDLE, subscriptionId: live.subscriptionId, pendingChange: { equals: Prisma.DbNull } },
        data: { pendingChange: pending as unknown as Prisma.InputJsonObject, pendingAt: this.clock.now() },
      });
      if (count !== 1) throw unavailable(sub.status, 'CHANGE_IN_PROGRESS');
      return { subscriptionId: live.subscriptionId, held, items: await this.items(held), allPrices: await this.prices.companyPricesAt(this.clock.now()) };
    });
    if (!ours) return false;
    try {
      await this.sendLower(ours);
    } finally {
      await inCompany((db) => this.forget(db, ours.subscriptionId, id));
    }
    const now = await inCompany(async (db) => {
      const sub = await this.subscriptions.current();
      return sub ? this.atPaddle(db, sub) : null;
    });
    return now !== null && !samePurchase(now, ours.held);
  }

  private async sendLower(ours: {
    subscriptionId: string;
    held: PaddlePurchase;
    items: ReturnType<typeof checkoutItems>;
    allPrices: Awaited<ReturnType<PlanPricesService['companyPricesAt']>>;
  }): Promise<void> {
    const products = this.paddle.productIds();
    const { items } = await this.paddle.getSubscription(ours.subscriptionId);
    if (holds(items, ours.held, products)) return;
    const theirs = itemsAsPurchase(items, products, ours.held.interval);
    const price = theirs && ours.allPrices.get(theirs.planId);
    if (!theirs || !price || purchaseTotal(ours.items) >= purchaseTotal(checkoutItems(theirs, price, products))) {
      this.logger.error(`paddle: the subscription does not match and was left alone: subscription=${ours.subscriptionId}`);
      return;
    }
    await this.paddle.setItems(ours.subscriptionId, ours.items, false);
  }

  // ---------------------------------------------------------------- cancelling

  /**
   * Paddle first (plan ruling 9): the company is never told "cancelled" while its card can still be charged. Without a
   * card subscription it is BillingService's own cancel. If our write is lost after Paddle's, its webhook makes it. Every
   * subscription that can charge is cancelled: a second one, and one whose own event has not arrived yet.
   */
  async cancel(input: Pick<CancelInput, 'reason' | 'note'>, session: PaySession): ReturnType<BillingService['cancel']> {
    // A change still open may have paid for a year: it is finished first, so the cancel ends at that year's end (D-227).
    await this.settle(session.partial.companyId, session.partial.requestId);
    const first = await this.inSession(session, async (db) => {
      const charging = await chargingSubscriptions(db);
      const sub = await this.subscriptions.current();
      const plan = sub ? planCancel(sub, this.clock.now()) : null;
      if (charging.length === 0 || !plan || plan.kind === 'refuse') return { done: await this.billing.cancel(input) };
      return { charging, atPeriodEnd: plan.kind === 'schedule' };
    });
    if ('done' in first) return first.done as Awaited<ReturnType<BillingService['cancel']>>;
    this.requireEnabled();
    for (const subscriptionId of first.charging) await this.cancelAtPaddle(subscriptionId, first.atPeriodEnd);
    return this.inSession(session, async (db) => {
      await this.takeOverCancel(db);
      return this.billing.cancel(input);
    });
  }

  private async cancelAtPaddle(subscriptionId: string, atPeriodEnd: boolean): Promise<void> {
    const atPaddle = await this.paddle.getSubscription(subscriptionId);
    if (atPaddle.status === 'canceled') return;
    // An overdue subscription has no next period to wait for, and waiting would let a retry charge the card.
    const later = atPeriodEnd && atPaddle.status === 'active';
    if (!later || !atPaddle.cancelScheduled) await this.paddle.cancel(subscriptionId, later ? 'next_billing_period' : 'immediately');
  }

  /** Paddle's event for our own cancel can arrive first and schedule it: ours then replaces it, with the reason and the email. */
  private async takeOverCancel(db: TenantDb): Promise<void> {
    const sub = await this.locked();
    if (sub.status !== 'ACTIVE' || !sub.cancelsAt) return;
    const last = await db.auditLog.findFirst({ where: { action: 'SUBSCRIPTION_CANCELLED', entityId: sub.id }, orderBy: { at: 'desc' }, select: { actorId: true } });
    if (last?.actorId === null) await db.subscription.updateMany({ where: { id: sub.id }, data: { cancelsAt: null, cancelledAt: null } });
  }

  /**
   * The newest subscription only: a second one, cancelled with it, must stay cancelled. Paddle cannot bring back a
   * subscription that has ended, so that undo is refused (`SUBSCRIPTION_ENDED`): it would promise a renewal nobody makes.
   */
  async undoCancel(session: PaySession): Promise<Awaited<ReturnType<BillingService['summary']>>> {
    const first = await this.inSession(session, async (db) => {
      const live = await this.live(db);
      const sub = await this.billing.assertCanUndoCancel();
      if (!live) {
        if (await cardSubscriptionEnded(db, sub.periodStartsAt)) throw unavailable(sub.status, 'SUBSCRIPTION_ENDED');
        return { done: await this.billing.undoCancel() };
      }
      return { subscriptionId: live.subscriptionId };
    });
    if ('done' in first) return first.done as Awaited<ReturnType<BillingService['summary']>>;
    this.requireEnabled();
    const { nextBilledAt } = await this.paddle.undoCancel(first.subscriptionId);
    const summary = await this.inSession(session, async (db) => {
      const sub = await this.locked();
      // The answer shows the next payment at once; Paddle's event brings the same later.
      await db.providerSubscription.updateMany({ where: { provider: PADDLE, subscriptionId: first.subscriptionId }, data: { nextBilledAt, cancelsAt: null } });
      // Paddle's event for this undo may have arrived first.
      return sub.status === 'ACTIVE' && !sub.cancelsAt ? this.billing.summary() : this.billing.undoCancel();
    });
    // A smaller plan chosen before the cancel, or while it was scheduled, is told to Paddle now.
    await this.lower(session.partial.companyId, session.partial.requestId);
    return summary;
  }

  // ---------------------------------------------------------------- card and invoices

  /** Where the buyer changes the card; for an overdue renewal it also pays it. */
  async cardUrl(session: PaySession): Promise<{ url: string }> {
    const { live, locale } = await this.inSession(session, async (db) => ({ live: await this.live(db), locale: await callerLocale(this.prisma) }));
    if (!live) throw unavailable(undefined, 'NO_CARD_SUBSCRIPTION');
    this.requireEnabled();
    return { url: payPageUrl(await this.paddle.cardChangeTransaction(live.subscriptionId), locale) };
  }

  async invoiceUrl(paymentId: string, session: PaySession): Promise<{ url: string }> {
    const payment = await this.inSession(session, (db) =>
      db.providerTransactionRecord.findFirst({ where: { id: paymentId, provider: PADDLE, status: 'COMPLETED' }, select: { transactionId: true } }),
    );
    if (!payment?.transactionId) throw DomainException.notFound('payment');
    this.requireEnabled();
    return { url: await this.paddle.invoiceUrl(payment.transactionId) };
  }

  // ---------------------------------------------------------------- shared

  private requireEnabled(): void {
    if (!this.paddle.enabled()) throw providerUnavailable();
  }

  private inSession<T>(session: PaySession, fn: (db: TenantDb) => Promise<T>): Promise<T> {
    return this.prisma.runInTenant(
      session.partial,
      async (db) => {
        await TenantSessionCheck.verify(db, session.auth, session.gate); // a stale token is 401 first
        return fn(db);
      },
      { retryOnDeadlock: 1 },
    );
  }

  /** The lock order of BillingService.applyPayment: the subscription row, then the company, then every read. */
  private async locked(): Promise<CurrentSubscription> {
    await this.subscriptions.current();
    await this.entitlements.lockCompany();
    const sub = await this.subscriptions.current();
    if (!sub) throw DomainException.notFound('subscription');
    return sub;
  }

  private live(db: TenantDb) {
    return db.providerSubscription.findFirst({
      where: { provider: PADDLE, status: { not: 'canceled' } },
      orderBy: { createdAt: 'desc' },
      select: { subscriptionId: true, status: true, cancelsAt: true, nextBilledAt: true, nextInterval: true },
    });
  }

  /** What the company has now, as Paddle should charge for it at the next renewal. */
  async atPaddle(db: TenantDb, sub: CurrentSubscription): Promise<PaddlePurchase> {
    const [held, live] = [await this.held(db, sub), await this.live(db)];
    return { ...held, interval: live?.nextInterval ?? held.interval };
  }

  /** What the company has now, on the interval its paid period is on. */
  private async held(db: TenantDb, sub: CurrentSubscription): Promise<PaddlePurchase> {
    const { _sum } = await db.project.aggregate({ where: { status: ProjectStatus.ACTIVE }, _sum: { extraSeats: true } });
    return { planId: sub.planId as PlanIdValue, interval: sub.interval, extraSeats: _sum.extraSeats ?? 0, extraProjects: sub.extraProjects };
  }

  matches(items: readonly PaddleItem[], purchase: PaddlePurchase): boolean {
    return holds(items, purchase, this.paddle.productIds());
  }

  private async items(purchase: PaddlePurchase) {
    return checkoutItems(purchase, await this.prices.priceAt(purchase.planId, purchase.interval, this.clock.now()), this.paddle.productIds());
  }
}

function renewsThen(nextBilledAt: Date | null, { renewsAt }: PendingChange): boolean {
  return nextBilledAt !== null && renewsAt !== undefined && Math.abs(nextBilledAt.getTime() - new Date(renewsAt).getTime()) < SAME_INSTANT_MS;
}

function samePurchase(a: PaddlePurchase, b: PaddlePurchase): boolean {
  return a.planId === b.planId && a.interval === b.interval && a.extraSeats === b.extraSeats && a.extraProjects === b.extraProjects;
}

function itemsAsPurchase(items: readonly PaddleItem[], products: ReturnType<PaddleClient['productIds']>, interval: PaddlePurchase['interval']): PaddlePurchase | null {
  const planId = (['BASIC', 'PROFESSIONAL', 'ENTERPRISE'] as const).find((id) => items.some((i) => i.productId === products[id]));
  if (!planId) return null;
  const count = (productId: string) => items.filter((i) => i.productId === productId).reduce((n, i) => n + i.quantity, 0);
  const purchase = { planId, interval, extraSeats: count(products.EXTRA_SEAT), extraProjects: count(products.EXTRA_PROJECT) };
  return holds(items, purchase, products) ? purchase : null;
}
