import { HttpStatus, Injectable } from '@nestjs/common';
import type { Invoice as InvoiceRow, Plan, Prisma } from '@prisma/client';
import {
  canUndoCancel,
  cancelScheduled,
  dayInZone,
  effectiveState,
  ERROR_CODES,
  exportAllowed,
  EXTRA_PROJECTS_MAX,
  formatInvoiceNumber,
  InvoiceKind,
  pageSize,
  paymentGate,
  paymentMethodsFor,
  planCancel,
  ProjectStatus,
  renewedTimes,
  subscriptionWritable,
  type BillingIntervalValue,
  type BillingQuoteQuery,
  type CancelInput,
  type CheckoutInput,
  type ExtraProjectsPurchaseInput,
  type ExtraProjectsSetInput,
  type ExtraSeatsPurchaseInput,
  type ExtraSeatsSetInput,
  type InvoiceKindValue,
  type InvoiceStatusValue,
  type LocaleValue,
  type PageQuery,
  type PaymentMethodValue,
  type PlanChangeInput,
  type UnappliedReason,
  type UpgradeInput,
} from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { DomainException } from '../common/errors/domain.exception';
import { getEnv } from '../config/env';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';
import { callerLocale } from '../reports/caller-locale';
import { invoiceReport } from '../reports/pdf/invoice.view';
import type { PrintableReport } from '../reports/pdf/report.template';
import { currentTenant } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';
import { BillingNoticesService } from './billing-notices.service';
import { changesAtRenewal, liveSubscription, lowerWaiting, type NextChanges } from './paddle-next';
import { cardSubscriptionEnded, paddleBilling } from './paddle-view';
import { PlanPricesService, quoted, type QuotedPrices } from './plan-prices.service';
import { planList, planView } from './plan-view';
import { extraProjectAmount, extraSeatAmount, honourUntil, newPeriod, planPrice, subscriptionAmount, upgradeAmount } from './pricing';
import { PADDLE } from './providers/paddle-events';
import { SubscriptionService, type CurrentSubscription } from './subscription.service';

/**
 * The first key of the two-int advisory lock that serialises one provider event (A1). 4043 is the
 * import commit (D-043), 4044 a sync command (D-044).
 */
export const PAYMENT_LOCK_CLASS = 4_046;

/** The kinds a company quotes itself. Creating one voids every other OPEN one (one open quote at a time). */
const QUOTE_KINDS: InvoiceKindValue[] = [InvoiceKind.SUBSCRIPTION, InvoiceKind.UPGRADE, InvoiceKind.EXTRA_SEAT, InvoiceKind.EXTRA_PROJECT];

/**
 * D-117 (fix round 2): the open quotes a payment of this kind voids when it applies. A seat or project quote spares an
 * open renewal (createInvoice), so the two can be open together; neither can be priced after the other applies.
 */
const SPARED_SIBLINGS: Partial<Record<InvoiceKindValue, InvoiceKindValue[]>> = {
  [InvoiceKind.SUBSCRIPTION]: [InvoiceKind.EXTRA_SEAT, InvoiceKind.EXTRA_PROJECT],
  [InvoiceKind.EXTRA_SEAT]: [InvoiceKind.SUBSCRIPTION],
  [InvoiceKind.EXTRA_PROJECT]: [InvoiceKind.SUBSCRIPTION],
};

/** The platform admin named on every audit row of a manual payment; empty for a webhook or a tenant payment. */
type ByAdmin = { platformAdminId?: string };

/** What `applyPayment` records. `paidAt` is stored; the effect is computed at the clock's `now`. */
export interface PaymentInput {
  amountKes: number;
  method: PaymentMethodValue;
  provider?: string | null;
  providerRef?: string | null;
  /** The provider's webhook event id. With `provider`, a replay of the same event applies once (A1). */
  providerEventId?: string | null;
  paidAt: Date;
  /** A company user who recorded it; null for webhooks. */
  recordedById?: string | null;
  /** The platform admin who recorded it manually (Task 6). */
  platformAdminId?: string | null;
  note?: string | null;
}

export type PaymentOutcome =
  | { outcome: 'APPLIED'; paymentId: string; invoiceId: string }
  | { outcome: 'UNAPPLIED'; paymentId: string; invoiceId: string; reason: UnappliedReason; details: Record<string, unknown> }
  /**
   * The same provider event was already recorded: nothing is written again. `original` is what that
   * first payment did, read from its own transaction's audit (a `PAYMENT_UNAPPLIED` row for it, or not),
   * so a replay can restore an event outcome a crash lost (D-052).
   */
  | { outcome: 'DUPLICATE'; paymentId: string; invoiceId: string; original: 'APPLIED' | 'UNAPPLIED' };

/**
 * `priceId` (M15, D-117) is the `plan_prices` row the quote used; absent on invoices created before M15, which are
 * honoured at the row in effect when they were created.
 */
interface SubscriptionEffect {
  planId: string;
  interval: BillingIntervalValue;
  /** As quoted. Payment recomputes the start from the row (Review Focus 2); `honourUntil` reads this one. */
  periodStartsAt: string;
  periodEndsAt: string;
  activeExtraSeats: number;
  priceId?: string;
}
interface UpgradeEffect {
  planId: string;
  fromPlanId: string;
  interval: BillingIntervalValue;
  periodEndsAt: string;
  priceId?: string;
  fromPriceId?: string;
}
interface ExtraSeatEffect {
  projectId: string;
  qty: number;
  planId: string;
  interval: BillingIntervalValue;
  periodEndsAt: string;
  priceId?: string;
}
/** M8 R4: `qty` projects beyond the plan's limit, priced for one ACTIVE plan and interval, like a seat. */
interface ExtraProjectEffect {
  qty: number;
  planId: string;
  interval: BillingIntervalValue;
  periodEndsAt: string;
  priceId?: string;
}

interface Priced {
  kind: InvoiceKindValue;
  amountKes: number;
  planId: string;
  interval: BillingIntervalValue;
  periodStartsAt: Date | null;
  periodEndsAt: Date | null;
  effect: SubscriptionEffect | UpgradeEffect | ExtraSeatEffect | ExtraProjectEffect;
  description: string;
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** The paid period starts on record, ascending: `earlierPeriodStarts` then `periodStartsAt`. */
function paidStarts(sub: Pick<CurrentSubscription, 'periodStartsAt' | 'earlierPeriodStarts'>): Date[] {
  const all = [...(sub.earlierPeriodStarts ?? []), ...(sub.periodStartsAt ? [sub.periodStartsAt] : [])];
  return all.sort((a, b) => a.getTime() - b.getTime());
}

/** The start of the paid period in progress at `now` (the latest paid start at or before it), or null if none has begun. */
function inProgressStart(sub: Pick<CurrentSubscription, 'periodStartsAt' | 'earlierPeriodStarts'>, now: Date): Date | null {
  const begun = paidStarts(sub).filter((d) => d.getTime() <= now.getTime());
  return begun.length ? begun[begun.length - 1]! : null;
}

/**
 * What `earlierPeriodStarts` becomes when a renewal paid at `now` buys a period starting later (D-117, fix round 2): the
 * paid starts on record from the one in progress on, ascending. Older ones can no longer be in progress.
 */
function unendedStarts(sub: Pick<CurrentSubscription, 'periodStartsAt' | 'earlierPeriodStarts'>, now: Date): Date[] {
  const current = inProgressStart(sub, now);
  return paidStarts(sub).filter((d) => current === null || d.getTime() >= current.getTime());
}

function unavailable(status: string, reason: string): DomainException {
  return DomainException.conflict(ERROR_CODES.BILLING_ACTION_UNAVAILABLE, { status, reason });
}

function renewalDue(status: string): DomainException {
  return DomainException.conflict(ERROR_CODES.SUBSCRIPTION_RENEWAL_DUE, { status });
}

/** The API shape of an invoice (`invoiceSchema`); dates serialise as ISO strings. */
export function toInvoice(row: InvoiceRow) {
  return {
    id: row.id,
    number: row.number,
    displayNumber: formatInvoiceNumber(row.number),
    kind: row.kind,
    status: row.status,
    amountKes: row.amountKes,
    effect: row.effect as Record<string, unknown>,
    description: row.description,
    createdAt: row.createdAt,
    paidAt: row.paidAt,
    voidedAt: row.voidedAt,
  };
}

/**
 * D-050/D-051: quotes, invoices, plan changes, cancellation, the export request, and `applyPayment`,
 * the one function that turns a payment into its effect. Everything runs in the caller's tenant
 * transaction. Every write resolves the subscription (`SubscriptionService.current()`, which may write the
 * row through), then takes the company lock (`EntitlementsService.lockCompany`), and reads the
 * subscription, invoices and projects again after it: subscription row first, company second (see
 * `applyPayment`). The effective status always comes from `current()`, never the stored column.
 */
@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly entitlements: EntitlementsService,
    private readonly subscriptions: SubscriptionService,
    private readonly prices: PlanPricesService,
    private readonly notices: BillingNoticesService,
  ) {}

  // ---------------------------------------------------------------- reads

  /** Every plan at the prices that reach THIS company now (the 30-day notice rule applies, D-117). */
  async plans() {
    const plans = await this.prisma.db.plan.findMany();
    return { plans: planList(plans, await this.prices.companyPricesAt(this.clock.now())) };
  }

  async summary() {
    const sub = await this.current();
    const db = this.prisma.db;
    const plan = await this.plan(sub.planId);
    const prices = await this.prices.priceAt(sub.planId, sub.interval, this.clock.now());
    const projects = await db.project.findMany({
      where: { status: ProjectStatus.ACTIVE },
      select: { id: true, name: true, extraSeats: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const counts = await db.user.groupBy({
      by: ['homeProjectId'],
      where: { active: true, homeProjectId: { in: projects.map((p) => p.id) } },
      _count: { _all: true },
    });
    const usedBy = new Map(counts.map((c) => [c.homeProjectId, c._count._all]));
    const openInvoices = await db.invoice.findMany({ where: { status: 'OPEN' }, orderBy: { number: 'desc' } });
    const company = await db.company.findFirst({ select: { country: true } });
    return {
      subscription: {
        status: sub.status,
        planId: sub.planId,
        interval: sub.interval,
        trialEndsAt: sub.trialEndsAt,
        periodEndsAt: sub.periodEndsAt,
        graceEndsAt: sub.graceEndsAt,
        daysLeft: sub.daysLeft,
        writable: subscriptionWritable(sub.status),
        cancelledAt: sub.cancelledAt,
        cancelsAt: sub.cancelsAt,
        exportRequestedAt: sub.exportRequestedAt,
        exportUsed: sub.exportUsed,
        extraProjects: sub.extraProjects,
      },
      plan: planView(plan, prices),
      usage: {
        projects: { used: projects.length, max: plan.maxProjects === null ? null : plan.maxProjects + sub.extraProjects },
        seats: projects.map((p) => ({
          projectId: p.id,
          name: p.name,
          used: usedBy.get(p.id) ?? 0,
          total: plan.seatsPerProject + p.extraSeats,
          extraSeats: p.extraSeats,
        })),
      },
      openInvoices: openInvoices.map(toInvoice),
      // M15 (C18, D-123): what the pay form offers; the pay endpoint refuses MPESA by the same rule.
      paymentMethods: paymentMethodsFor(company?.country ?? null),
      // M31 (D-203): present when payments go through Paddle; the page then shows the card subscription instead.
      paddle: getEnv().PAYMENT_PROVIDER === PADDLE ? { ...(await paddleBilling(db)), ended: await cardSubscriptionEnded(db, sub.periodStartsAt) } : null,
    };
  }

  /**
   * `GET /billing/invoices`, newest (highest number) first. With `limit` or `cursor` (M15 Task 13, D-129) it is one
   * keyset page of that order, keyed by the company-scoped unique `number`, plus `nextCursor`; with neither, every
   * invoice and no `nextCursor` key, as before. In the request's tenant transaction, so RLS scopes both.
   */
  async listInvoices(query: PageQuery = {}) {
    const size = pageSize(query);
    if (size === null) {
      const rows = await this.prisma.db.invoice.findMany({ orderBy: { number: 'desc' } });
      return { invoices: rows.map(toInvoice) };
    }
    const before = query.cursor === undefined ? null : decodeInvoiceCursor(query.cursor);
    const rows = await this.prisma.db.invoice.findMany({
      where: before === null ? {} : { number: { lt: before } },
      orderBy: { number: 'desc' },
      take: size + 1,
    });
    const page = rows.slice(0, size);
    const last = page[page.length - 1];
    return {
      invoices: page.map(toInvoice),
      nextCursor: rows.length > page.length && last ? encodeInvoiceCursor(last.number) : null,
    };
  }

  async getInvoice(id: string) {
    const row = await this.prisma.db.invoice.findFirst({ where: { id } });
    if (!row) throw DomainException.notFound('invoice');
    return toInvoice(row);
  }

  /**
   * C20 (D-131): the invoice as the PDF prints it (`invoiceReport`), read in the request's tenant transaction, so RLS
   * scopes every read: another company's id is `notFound('invoice')`, exactly as `getInvoice` answers a random one.
   * The paid period is the one the payment applied, from the SUBSCRIPTION_RENEWED row that names this invoice; the
   * payment is the one the INVOICE_PAID row names (an invoice may also carry short, unapplied payments). Printed in the
   * caller's stored language (`callerLocale`, M18 T5: read here, so the controller holds no Prisma client) unless
   * `locale` is given (scripts/render-report-samples.ts prints both languages for one user).
   */
  async printableInvoice(id: string, locale?: LocaleValue): Promise<{ report: PrintableReport; number: number; day: string }> {
    const db = this.prisma.db;
    const row = await db.invoice.findFirst({ where: { id } });
    if (!row) throw DomainException.notFound('invoice');
    const language = locale ?? (await callerLocale(this.prisma));
    const paid = row.status === 'PAID';
    const [renewed, paidRow, company] = await Promise.all([
      paid && row.kind === InvoiceKind.SUBSCRIPTION
        ? db.auditLog.findFirst({
            where: { action: 'SUBSCRIPTION_RENEWED', entity: 'Subscription', after: { path: ['invoiceId'], equals: id } },
            orderBy: { at: 'desc' },
            select: { after: true },
          })
        : null,
      paid
        ? db.auditLog.findFirst({ where: { action: 'INVOICE_PAID', entity: 'Invoice', entityId: id }, orderBy: { at: 'desc' }, select: { after: true } })
        : null,
      db.company.findFirstOrThrow({ select: { timezone: true } }),
    ]);
    const after = (r: { after: Prisma.JsonValue } | null): Record<string, unknown> =>
      r && typeof r.after === 'object' && r.after !== null && !Array.isArray(r.after) ? (r.after as Record<string, unknown>) : {};
    const text = (v: unknown) => (typeof v === 'string' ? v : null);
    const paymentId = text(after(paidRow).paymentId);
    const payment = paymentId
      ? await db.payment.findFirst({ where: { id: paymentId, invoiceId: id }, select: { method: true, providerRef: true, paidAt: true } })
      : null;
    const now = this.clock.now();
    const report = invoiceReport(
      {
        number: row.number,
        kind: row.kind as InvoiceKindValue,
        status: row.status as InvoiceStatusValue,
        amountKes: row.amountKes,
        effect: row.effect,
        createdAt: row.createdAt,
        appliedPeriod: renewed ? { startsAt: text(after(renewed).periodStartsAt), endsAt: text(after(renewed).periodEndsAt) } : null,
      },
      company,
      payment ? { method: payment.method as PaymentMethodValue, providerRef: payment.providerRef, paidAt: payment.paidAt } : null,
      language,
      now.toISOString(),
    );
    return { report, number: row.number, day: dayInZone(now, company.timezone) };
  }

  /** `GET /billing/quote`: the same pricing and refusals as the POST, and nothing written but `current()`'s write-through. */
  async quote(query: BillingQuoteQuery) {
    const sub = await this.current();
    const priced = await this.price(query, sub);
    return {
      kind: priced.kind,
      amountKes: priced.amountKes,
      planId: priced.planId,
      interval: priced.interval,
      periodStartsAt: priced.periodStartsAt,
      periodEndsAt: priced.periodEndsAt,
    };
  }

  // ---------------------------------------------------------------- invoices a company creates

  /**
   * `POST /billing/checkout`: a SUBSCRIPTION invoice for a new period. Allowed in every status.
   *
   * Idempotent (D-050, I3): when an OPEN SUBSCRIPTION invoice already has the same plan, interval and
   * re-priced amount, that invoice is returned as it is (no void, no new number). Voiding it would turn the
   * late approval of an M-Pesa prompt already sent for it into an UNAPPLIED payment while the company stays
   * read-only. Its stored period dates may be older than a fresh quote's; nothing reads them, because the
   * payment recomputes the period from the row (`planEffect`). Another plan, interval or price supersedes it.
   *
   * M15 (fix round 1, D-117): an open invoice still inside its honour window (`honourUntil`) for the same plan and
   * interval is kept too when the fresh quote is higher (a price rise since): it would still be honoured at payment, so
   * superseding it would turn a late M-Pesa approval into an UNAPPLIED payment. It is kept only while its quoted
   * prices with today's seats and extra projects still give its amount (A3), and a cheaper fresh quote (a decrease)
   * still supersedes it.
   */
  async checkout(input: CheckoutInput) {
    const sub = await this.locked();
    const priced = await this.price({ kind: InvoiceKind.SUBSCRIPTION, ...input }, sub);
    const open = await this.prisma.db.invoice.findMany({ where: { status: 'OPEN', kind: InvoiceKind.SUBSCRIPTION }, orderBy: { number: 'desc' } });
    const now = this.clock.now();
    for (const row of open) {
      const effect = row.effect as unknown as SubscriptionEffect;
      if (effect.planId !== priced.planId || effect.interval !== priced.interval) continue;
      if (row.amountKes === priced.amountKes) return toInvoice(row);
      if (priced.amountKes > row.amountKes && (await this.honouredAsQuoted(row, sub, now))) return toInvoice(row);
    }
    return this.createInvoice(priced);
  }

  /** `POST /billing/upgrade`: ACTIVE only. */
  async upgrade(input: UpgradeInput) {
    const sub = await this.locked();
    return this.createInvoice(await this.price({ kind: InvoiceKind.UPGRADE, planId: input.planId }, sub));
  }

  /** `POST /billing/extra-seats`: ACTIVE only; in the trial seats change through `PATCH /projects/:id`. */
  async purchaseExtraSeats(input: ExtraSeatsPurchaseInput) {
    const sub = await this.locked();
    return this.createInvoice(await this.price({ kind: InvoiceKind.EXTRA_SEAT, ...input }, sub));
  }

  /** `POST /billing/extra-projects` (M8 R4): ACTIVE only; in the trial the count changes through the PUT. */
  async purchaseExtraProjects(input: ExtraProjectsPurchaseInput) {
    const sub = await this.locked();
    return this.createInvoice(await this.price({ kind: InvoiceKind.EXTRA_PROJECT, qty: input.qty }, sub));
  }

  // ---------------------------------------------------------------- changes without an invoice

  /**
   * `PUT /billing/extra-projects` (M8 R4, the D-050 seat rule): sets `subscriptions.extraProjects`.
   * A raise is free only while the EFFECTIVE status is TRIALING; outside the trial it is bought
   * (`EXTRA_PROJECTS_PAYMENT_REQUIRED`), and in READ_ONLY or CANCELLED it is refused
   * `SUBSCRIPTION_READ_ONLY`, as the gate would. A lower is allowed in EVERY status, READ_ONLY and
   * CANCELLED included (Ruling T4-a, like archive under D-049 I2: a lapsed company must be able to renew
   * smaller), if the ACTIVE projects still fit `maxProjects + extraProjects` (`EXTRA_PROJECTS_IN_USE`). Raise or lower is decided
   * from the count read under the company lock, never from an earlier read, and the ACTIVE projects are
   * counted under it too, so a concurrent project creation cannot slip past the new limit. A change voids
   * the open SUBSCRIPTION quote, which priced the old count (A3).
   */
  async setExtraProjects(input: ExtraProjectsSetInput) {
    const sub = await this.locked();
    const previous = sub.extraProjects;
    const next = input.extraProjects;
    if (next === previous) return { extraProjects: previous };
    // T4-a: the route is exempt from the read-only gate for lowers only; a raise keeps the gate's refusal.
    if (next > previous && !subscriptionWritable(sub.status)) {
      throw new DomainException(ERROR_CODES.SUBSCRIPTION_READ_ONLY, HttpStatus.FORBIDDEN, { status: sub.status });
    }
    if (next > previous && sub.status !== 'TRIALING') {
      throw DomainException.conflict(ERROR_CODES.EXTRA_PROJECTS_PAYMENT_REQUIRED, { status: sub.status });
    }
    if (next < previous) {
      await this.assertNotAtRenewal(sub.status);
      const { maxProjects } = await this.plan(sub.planId);
      if (maxProjects !== null) {
        const active = await this.prisma.db.project.count({ where: { status: ProjectStatus.ACTIVE } });
        const max = maxProjects + next;
        if (active > max) throw DomainException.conflict(ERROR_CODES.EXTRA_PROJECTS_IN_USE, { active, max });
      }
    }
    await this.prisma.db.subscription.updateMany({ where: { id: sub.id }, data: { extraProjects: next } });
    if (next < previous) await lowerWaiting(this.prisma.db, { extraProjects: next });
    await this.audit.record({
      action: 'EXTRA_PROJECTS_CHANGED',
      entity: 'Subscription',
      entityId: sub.id,
      before: { extraProjects: previous },
      after: { extraProjects: next },
    });
    await this.voidOpenInvoices({ kinds: [InvoiceKind.SUBSCRIPTION], reason: 'EXTRA_PROJECTS_CHANGED' });
    return { extraProjects: next };
  }

  /**
   * `PUT /billing/extra-seats` (D-233): `setExtraProjects` for one project's seats. The project's version is not bumped,
   * as when seats are bought, so an open settings form does not go stale.
   */
  async setExtraSeats({ projectId, extraSeats: next }: ExtraSeatsSetInput) {
    const sub = await this.locked();
    const project = await this.prisma.db.project.findFirst({ where: { id: projectId }, select: { status: true } });
    if (!project) throw DomainException.notFound('project');
    if (project.status !== ProjectStatus.ACTIVE) throw DomainException.conflict(ERROR_CODES.PROJECT_ARCHIVED, { projectId });
    const { previous } = await this.entitlements.assertExtraSeatsFit(projectId, next);
    if (next === previous) return { projectId, extraSeats: previous };
    if (next > previous && !subscriptionWritable(sub.status)) {
      throw new DomainException(ERROR_CODES.SUBSCRIPTION_READ_ONLY, HttpStatus.FORBIDDEN, { status: sub.status });
    }
    if (next > previous && sub.status !== 'TRIALING') {
      throw DomainException.conflict(ERROR_CODES.EXTRA_SEATS_PAYMENT_REQUIRED, { projectId, status: sub.status });
    }
    if (next < previous) await this.assertNotAtRenewal(sub.status);
    await this.prisma.db.project.updateMany({ where: { id: projectId }, data: { extraSeats: next } });
    if (next < previous) await lowerWaiting(this.prisma.db, { seats: { [projectId]: next } });
    await this.audit.record({
      action: 'PROJECT_UPDATED',
      entity: 'Project',
      entityId: projectId,
      before: { extraSeats: previous },
      after: { extraSeats: next },
    });
    await this.voidOpenInvoices({ kinds: [InvoiceKind.SUBSCRIPTION], reason: 'EXTRA_SEATS_CHANGED' });
    return { projectId, extraSeats: next };
  }

  /**
   * `POST /billing/plan` (D-048, D-051). TRIALING: any plan, free. ACTIVE: a smaller (or equally priced)
   * plan, immediately, no refund (M6-d); a larger one is an upgrade. Other states choose the plan at
   * checkout. The new plan must fit current usage, checked under the company lock. A change voids the
   * open quotes, which were priced on the old plan (A3).
   */
  async changePlan(input: PlanChangeInput) {
    const sub = await this.locked();
    if (sub.status !== 'TRIALING' && sub.status !== 'ACTIVE') throw renewalDue(sub.status);
    if (input.planId === sub.planId) return this.summary();

    const [from, to] = await Promise.all([this.plan(sub.planId), this.plan(input.planId)]);
    if (sub.status === 'ACTIVE') {
      await this.assertNotAtRenewal(sub.status);
      // Another plan already waits, and undoing a cancel brings it back: which of the two is meant is asked, not guessed.
      if (((await liveSubscription(this.prisma.db))?.nextChanges as NextChanges | null | undefined)?.planId) throw unavailable(sub.status, 'AT_RENEWAL');
      // Compared at the current period's prices, as the upgrade it would otherwise be (O5).
      const at = this.prorationDate(sub);
      const [fromPrices, toPrices] = [await this.prices.priceAt(from.id, sub.interval, at), await this.prices.priceAt(to.id, sub.interval, at)];
      if (planPrice(toPrices, sub.interval) > planPrice(fromPrices, sub.interval)) throw unavailable(sub.status, 'USE_UPGRADE');
    }
    await this.assertFits(to);

    await this.prisma.db.subscription.updateMany({ where: { id: sub.id }, data: { planId: to.id } });
    await this.audit.record({
      action: 'SUBSCRIPTION_PLAN_CHANGED',
      entity: 'Subscription',
      entityId: sub.id,
      before: { planId: from.id },
      after: { planId: to.id, reason: sub.status === 'TRIALING' ? 'TRIAL' : 'DOWNGRADE' },
    });
    await this.voidOpenInvoices({ kinds: QUOTE_KINDS, reason: 'PLAN_CHANGED' });
    return this.summary();
  }

  /** D-229: with a card subscription, less waits for the next payment (`POST /billing/paddle/change`), so what is paid for is kept. */
  private async assertNotAtRenewal(status: string): Promise<void> {
    if (status === 'ACTIVE' && (await changesAtRenewal(this.prisma.db))) throw unavailable(status, 'AT_RENEWAL');
  }

  /**
   * `POST /billing/cancel` (D-051, M6-e; M17 O1, M17-d), every OPEN invoice voided either way. ACTIVE with paid time
   * left: the end is scheduled (`cancelsAt = periodEndsAt`, `cancelledAt = now`), the status stays ACTIVE with full
   * access until then, and from `cancelsAt` `SubscriptionService.current()` resolves and writes CANCELLED. TRIALING,
   * GRACE and READ_ONLY (no paid time left): CANCELLED now, as before. Already CANCELLED or already scheduled:
   * `ALREADY_CANCELLED`. Data is kept and read-only once CANCELLED; a later checkout restores ACTIVE.
   *
   * M18 (owner answers O7 and Q1 = A, ruling M18-a, D-168): the body's optional `reason` code and `note` go in the
   * SUBSCRIPTION_CANCELLED row's `after`, each only when given (an older client's row is unchanged). The audit trail is
   * append-only, so the note is kept for good; privacy:anonymise-user counts it, never changes it.
   *
   * M18 (ruling M18-g): answers the summary and `notify`, the cancellation email to each manager, which the route runs
   * once after the commit (`AfterCommitEffect`). Nothing here sends: the recipients are read in this transaction and
   * `notify` only calls the provider. A refused cancel throws first, so it sends nothing.
   */
  async cancel(input: Pick<CancelInput, 'reason' | 'note'> = {}): Promise<{ summary: Awaited<ReturnType<BillingService['summary']>>; notify: () => Promise<void> }> {
    const sub = await this.locked();
    const now = this.clock.now();
    const plan = planCancel(sub, now);
    if (plan.kind === 'refuse') throw unavailable(sub.status, plan.reason);
    const why = { ...(input.reason !== undefined ? { reason: input.reason } : {}), ...(input.note !== undefined ? { note: input.note } : {}) };
    if (plan.kind === 'schedule') {
      await this.prisma.db.subscription.updateMany({ where: { id: sub.id }, data: { cancelsAt: plan.cancelsAt, cancelledAt: now } });
      await this.audit.record({
        action: 'SUBSCRIPTION_CANCELLED',
        entity: 'Subscription',
        entityId: sub.id,
        before: { status: sub.status },
        after: { status: sub.status, cancelledAt: now.toISOString(), cancelsAt: plan.cancelsAt.toISOString(), ...why },
      });
    } else {
      await this.prisma.db.subscription.updateMany({ where: { id: sub.id }, data: { status: 'CANCELLED', cancelledAt: now } });
      await this.audit.record({
        action: 'SUBSCRIPTION_CANCELLED',
        entity: 'Subscription',
        entityId: sub.id,
        before: { status: sub.status },
        after: { status: 'CANCELLED', cancelledAt: now.toISOString(), ...why },
      });
    }
    await this.voidOpenInvoices({ kinds: Object.values(InvoiceKind), reason: 'CANCELLED' });
    const notify = await this.notices.prepareCancellation(this.prisma.db, {
      subscriptionId: sub.id,
      cancelledAt: now,
      endsAt: plan.kind === 'schedule' ? plan.cancelsAt : null,
    });
    return { summary: await this.summary(), notify };
  }

  /**
   * `POST /billing/cancel/undo` (M17-e): while a scheduled cancel has not taken effect (`now < cancelsAt`), clears
   * `cancelsAt` and `cancelledAt` and audits `SUBSCRIPTION_CANCEL_UNDONE`. Otherwise `BILLING_ACTION_UNAVAILABLE
   * { reason: 'CANCEL_NOT_SCHEDULED' }`. The invoices the cancel voided stay void.
   *
   * M18 (owner answer O4, ruling M18-i, D-166): refused `REFUND_ENDED_ACCESS` when this cancel is one a refund ended
   * access with: a `payment_refunds` row with `endAccess` `NOW` or `MONTH_END` recorded at or after `cancelledAt`. The
   * months were paid back, so the cancel stands; the customer can subscribe again (a renewal checkout stays open). A
   * refund before the cancel's own date belongs to an earlier cancel that a renewal ended (a renewal clears
   * `cancelledAt`, B2), so it does not bind this one. `billing:refund` writes its row's `at` and `cancelledAt` from
   * one clock (`billing-refund.ts`). With no `cancelledAt` on record the check fails closed: any such refund binds.
   */
  async undoCancel() {
    const sub = await this.assertCanUndoCancel();
    await this.prisma.db.subscription.updateMany({ where: { id: sub.id }, data: { cancelsAt: null, cancelledAt: null } });
    await this.audit.record({
      action: 'SUBSCRIPTION_CANCEL_UNDONE',
      entity: 'Subscription',
      entityId: sub.id,
      before: { cancelsAt: sub.cancelsAt?.toISOString() ?? null, cancelledAt: sub.cancelledAt?.toISOString() ?? null },
      after: { cancelsAt: null, cancelledAt: null },
    });
    return this.summary();
  }

  /** The checks of `undoCancel`, under the company lock. Also run before Paddle is asked to undo (M31, D-203). */
  async assertCanUndoCancel(): Promise<CurrentSubscription> {
    const sub = await this.locked();
    if (!canUndoCancel(sub, this.clock.now())) throw unavailable(sub.status, 'CANCEL_NOT_SCHEDULED');
    // Fails closed (owner ruling, 2026-12-17): a schedule with no cancel date on record is bound by any such refund.
    const cut = await this.prisma.db.paymentRefund.findFirst({
      where: { endAccess: { in: ['NOW', 'MONTH_END'] }, at: { gte: sub.cancelledAt ?? new Date(0) } },
      select: { id: true },
    });
    if (cut) throw unavailable(sub.status, 'REFUND_ENDED_ACCESS');
    return sub;
  }

  /** `POST /billing/export-request` (D-051, M17-f): READ_ONLY or CANCELLED (`exportAllowed`), once per lapse. */
  async requestExport() {
    const sub = await this.locked();
    if (!exportAllowed(sub.status)) throw unavailable(sub.status, 'NOT_CANCELLED');
    if (sub.exportUsed) throw DomainException.conflict(ERROR_CODES.EXPORT_ALREADY_USED);
    if (sub.exportRequestedAt) throw DomainException.conflict(ERROR_CODES.EXPORT_ALREADY_REQUESTED);
    const now = this.clock.now();
    await this.prisma.db.subscription.updateMany({ where: { id: sub.id }, data: { exportRequestedAt: now } });
    await this.audit.record({
      action: 'EXPORT_REQUESTED',
      entity: 'Subscription',
      entityId: sub.id,
      after: { exportRequestedAt: now.toISOString() },
    });
    return this.summary();
  }

  /**
   * Voids OPEN invoices of these kinds (optionally only EXTRA_SEAT invoices for one project), each
   * compare-and-set on OPEN, and audits `INVOICE_VOIDED` with the reason. Takes the company lock.
   * Called when a quote goes stale (A3): another quote, a plan change, a trial seat change, an archive. `actor` is
   * given by `applyPayment` (a paid quote voiding its sibling), so the row names who recorded the payment as its
   * INVOICE_PAID does: the tenant user, or no user and the platform admin (D-053). Otherwise the caller's user.
   */
  async voidOpenInvoices(opts: {
    kinds: InvoiceKindValue[];
    reason: string;
    projectId?: string;
    exceptIds?: string[];
    actor?: { actorId: string | null; by: ByAdmin };
  }): Promise<number> {
    await this.entitlements.lockCompany();
    const db = this.prisma.db;
    const now = this.clock.now();
    const open = await db.invoice.findMany({
      where: {
        status: 'OPEN',
        kind: { in: opts.kinds },
        ...(opts.projectId ? { effect: { path: ['projectId'], equals: opts.projectId } } : {}),
        ...(opts.exceptIds?.length ? { id: { notIn: opts.exceptIds } } : {}),
      },
      select: { id: true, number: true, kind: true },
    });
    let voided = 0;
    for (const inv of open) {
      const { count } = await db.invoice.updateMany({ where: { id: inv.id, status: 'OPEN' }, data: { status: 'VOID', voidedAt: now } });
      if (count !== 1) continue;
      voided++;
      await this.audit.record({
        action: 'INVOICE_VOIDED',
        entity: 'Invoice',
        entityId: inv.id,
        ...(opts.actor ? { actorId: opts.actor.actorId } : {}),
        before: { status: 'OPEN' },
        after: { status: 'VOID', number: inv.number, kind: inv.kind, reason: opts.reason, ...opts.actor?.by },
      });
    }
    return voided;
  }

  // ---------------------------------------------------------------- applying a payment

  /**
   * D-050, A1, A3: records the payment, then applies the invoice's effect if it still may. Runs in the
   * CURRENT tenant transaction (the webhook's or the platform admin's, Task 5/6).
   *
   * Order: the provider-event advisory lock (class 4046) and replay check, then `current()` (which may
   * write the subscription row through and so take its row lock), then the company lock, then every
   * read. The payment row is always written; it is applied only when the invoice is OPEN, the
   * amount covers the invoice, and the re-quote at `Clock.now()` (plan, interval, active seats,
   * remaining period) is no more than was paid. Otherwise it is recorded unapplied (`PAYMENT_UNAPPLIED`),
   * the invoice stays as it was, and the outcome says why (Ruling M6-b).
   *
   * LOCK ORDER (D-052, Task 4 review): subscription row, then company row -- the order of every
   * request through the read-only gate, whose `current()` write-through runs before the handler takes
   * the company lock. Resolving only after `lockCompany` would invert it: a webhook holding the company
   * lock would wait on the row a boundary-crossing write holds, while that write waits on the company
   * lock (40P01). The post-lock `current()` stays as the read the decision uses.
   * **Callers must not take the company lock before calling this**, or the inversion is back.
   */
  async applyPayment(invoiceId: string, payment: PaymentInput): Promise<PaymentOutcome> {
    const db = this.prisma.db;
    const actorId = payment.recordedById ?? null;
    // D-053: every audit row this payment writes names the platform admin who recorded it (the actor is null:
    // no company user acted), so the audit log reads "Platform admin" rather than "System".
    const by: ByAdmin = payment.platformAdminId ? { platformAdminId: payment.platformAdminId } : {};
    const provider = payment.provider ?? null;
    const eventId = payment.providerEventId ?? null;
    if (eventId !== null && provider === null) {
      throw new DomainException(ERROR_CODES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR, { reason: 'providerEventId without provider' });
    }
    if (eventId !== null) {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(${PAYMENT_LOCK_CLASS}::int, hashtext(${`${provider}:${eventId}`}))`;
      const seen = await db.payment.findFirst({ where: { provider, providerEventId: eventId }, select: { id: true, invoiceId: true } });
      if (seen) {
        // PAYMENT_UNAPPLIED is written in the same transaction as the payment row whenever it does not
        // apply, so its absence means the payment applied.
        const unapplied = await db.auditLog.findFirst({ where: { action: 'PAYMENT_UNAPPLIED', entity: 'Payment', entityId: seen.id }, select: { id: true } });
        return { outcome: 'DUPLICATE', paymentId: seen.id, invoiceId: seen.invoiceId, original: unapplied ? 'UNAPPLIED' : 'APPLIED' };
      }
    }

    // Subscription row first (see LOCK ORDER above); the decision re-reads it under the company lock.
    await this.current();
    await this.entitlements.lockCompany();
    const invoice = await db.invoice.findFirst({ where: { id: invoiceId } });
    if (!invoice) throw DomainException.notFound('invoice');

    const recorded = await db.payment.create({
      data: tenantCreate<Prisma.PaymentUncheckedCreateInput>({
        invoiceId,
        amountKes: payment.amountKes,
        method: payment.method,
        provider,
        providerRef: payment.providerRef ?? null,
        providerEventId: eventId,
        paidAt: payment.paidAt,
        recordedById: payment.recordedById ?? null,
        platformAdminId: payment.platformAdminId ?? null,
        note: payment.note ?? null,
      }),
      select: { id: true },
    });
    await this.audit.record({
      action: 'PAYMENT_RECORDED',
      entity: 'Payment',
      entityId: recorded.id,
      actorId,
      after: {
        invoiceId,
        amountKes: payment.amountKes,
        method: payment.method,
        provider,
        providerRef: payment.providerRef ?? null,
        ...by,
      },
    });

    const unapplied = async (reason: UnappliedReason, details: Record<string, unknown> = {}): Promise<PaymentOutcome> => {
      await this.audit.record({
        action: 'PAYMENT_UNAPPLIED',
        entity: 'Payment',
        entityId: recorded.id,
        actorId,
        after: { invoiceId, invoiceStatus: invoice.status, amountKes: payment.amountKes, reason, ...details, ...by } as Prisma.InputJsonObject,
      });
      return { outcome: 'UNAPPLIED', paymentId: recorded.id, invoiceId, reason, details };
    };

    if (invoice.status !== 'OPEN') return unapplied('INVOICE_NOT_OPEN', { status: invoice.status });
    if (payment.amountKes < invoice.amountKes) return unapplied('SHORT_PAYMENT', { quoted: invoice.amountKes });

    const now = this.clock.now();
    const sub = await this.current();
    // The honour window is judged when the money was paid (capped at now), so a manual payment entered late for money
    // paid in time is still honoured (controller ruling, fix round 1). The period and proration still use now.
    const honourAt = new Date(Math.min(payment.paidAt.getTime(), now.getTime()));
    const apply = await this.planEffect(invoice, sub, payment.amountKes, now, honourAt);
    if ('reason' in apply) return unapplied(apply.reason, apply.details);

    const { count } = await db.invoice.updateMany({ where: { id: invoiceId, status: 'OPEN' }, data: { status: 'PAID', paidAt: now } });
    // Unreachable while the company lock is held, but a lost compare-and-set must never apply twice.
    if (count !== 1) return unapplied('INVOICE_NOT_OPEN', { status: 'CHANGED' });
    await this.audit.record({
      action: 'INVOICE_PAID',
      entity: 'Invoice',
      entityId: invoiceId,
      actorId,
      before: { status: 'OPEN' },
      after: { status: 'PAID', paymentId: recorded.id, amountKes: invoice.amountKes, number: invoice.number, ...by },
    });
    await apply.run(actorId, by);
    // A renewal spared by a seat or project quote (D-117) and that quote cannot both apply: each is priced against
    // the subscription the other changes. Whichever applies first voids the other, in this transaction; paying the
    // voided one later is INVOICE_NOT_OPEN, as for any superseded quote (controller ruling, fix round 2).
    const siblings = SPARED_SIBLINGS[invoice.kind];
    if (siblings) await this.voidOpenInvoices({ kinds: siblings, reason: 'SUPERSEDED', actor: { actorId, by } });
    // C20 (P-a, D-125): the receipt is reserved in this transaction, so it exists exactly when the payment applied; the
    // caller sends it after the commit (BillingNoticesService.sendReceipt), the sweep retries a lost send.
    await this.notices.reserveReceipt(recorded.id);
    return { outcome: 'APPLIED', paymentId: recorded.id, invoiceId };
  }

  /**
   * D-053: a setup fee, recorded by the platform admin. Creates a `SETUP_FEE` invoice for the amount entered
   * (no price is a constant), audits `SETUP_FEE_RECORDED`, and pays it through `applyPayment`, so it ends PAID
   * with its payment row and the ordinary `INVOICE_CREATED` / `PAYMENT_RECORDED` / `INVOICE_PAID` trail. Unlike
   * a quote it voids nothing: a setup fee is not one of the company's open quotes.
   *
   * In the caller's tenant transaction (a system context). Lock order as `applyPayment`: the subscription row
   * (`current()`), then the company lock (the invoice number is read and incremented under it); `applyPayment`
   * takes both again, which the same transaction already holds.
   */
  async recordSetupFee(input: {
    amountKes: number;
    withMigration: boolean;
    method: PaymentMethodValue;
    reference: string;
    paidAt: Date;
    platformAdminId: string;
  }): Promise<ReturnType<typeof toInvoice>> {
    await this.current();
    await this.entitlements.lockCompany();
    const db = this.prisma.db;
    // M2 (final review): one setup fee per reference per company, decided under the company lock, so a
    // double-submitted form cannot record the fee twice. Only SETUP_FEE invoices count: a manual
    // subscription payment stores its bank reference in the same column.
    const duplicate = await db.invoice.findFirst({
      where: { kind: InvoiceKind.SETUP_FEE, payments: { some: { providerRef: input.reference } } },
      select: { id: true },
    });
    if (duplicate) {
      throw DomainException.conflict(ERROR_CODES.SETUP_FEE_ALREADY_RECORDED, { reference: input.reference, invoiceId: duplicate.id });
    }
    const now = this.clock.now();
    const { companyId } = currentTenant();
    const { nextInvoiceNumber } = await db.company.update({
      where: { id: companyId },
      data: { nextInvoiceNumber: { increment: 1 } },
      select: { nextInvoiceNumber: true },
    });
    const effect = { withMigration: input.withMigration };
    const row = await db.invoice.create({
      data: tenantCreate<Prisma.InvoiceUncheckedCreateInput>({
        number: nextInvoiceNumber - 1,
        kind: InvoiceKind.SETUP_FEE,
        status: 'OPEN',
        amountKes: input.amountKes,
        effect,
        description: input.withMigration ? 'Setup fee (with data migration)' : 'Setup fee',
        createdAt: now,
      }),
    });
    await this.audit.record({
      action: 'INVOICE_CREATED',
      entity: 'Invoice',
      entityId: row.id,
      actorId: null,
      after: { number: row.number, kind: row.kind, amountKes: row.amountKes, effect, platformAdminId: input.platformAdminId },
    });
    const paid = await this.applyPayment(row.id, {
      amountKes: input.amountKes,
      method: input.method,
      providerRef: input.reference,
      paidAt: input.paidAt,
      recordedById: null,
      platformAdminId: input.platformAdminId,
    });
    // A fresh OPEN invoice paid in full under the lock this transaction holds cannot be refused.
    if (paid.outcome !== 'APPLIED') {
      throw new DomainException(ERROR_CODES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR, { reason: 'setup fee did not apply' });
    }
    await this.audit.record({
      action: 'SETUP_FEE_RECORDED',
      entity: 'Invoice',
      entityId: row.id,
      actorId: null,
      after: {
        invoiceId: row.id,
        paymentId: paid.paymentId,
        number: row.number,
        amountKes: input.amountKes,
        withMigration: input.withMigration,
        method: input.method,
        reference: input.reference,
        platformAdminId: input.platformAdminId,
      },
    });
    return toInvoice(await db.invoice.findFirstOrThrow({ where: { id: row.id } }));
  }

  /**
   * Re-checks the invoice's effect against the row at `now` and returns either the reason it cannot
   * apply or the write that applies it.
   */
  private async planEffect(
    invoice: InvoiceRow,
    sub: CurrentSubscription,
    paidKes: number,
    now: Date,
    honourAt: Date,
  ): Promise<{ reason: UnappliedReason; details: Record<string, unknown> } | { run: (actorId: string | null, by: ByAdmin) => Promise<void> }> {
    const db = this.prisma.db;
    // The state-dependent gate is the shared PAYMENT_TRANSITIONS table; the checks on the invoice's own effect follow.
    const gate = paymentGate(invoice.kind, effectiveState(sub.status, sub.cancelsAt, now));
    switch (invoice.kind) {
      case 'SUBSCRIPTION': {
        if (gate === 'SUBSCRIPTION_CHANGED') return { reason: 'SUBSCRIPTION_CHANGED', details: { status: sub.status } };
        const effect = invoice.effect as unknown as SubscriptionEffect;
        const plan = await this.plan(effect.planId);
        // The start is recomputed from the row at payment time (Review Focus 2), not taken from the quote.
        const period = newPeriod(sub, effect.interval, now);
        const required = await this.subscriptionRequired(invoice, effect, sub, period.start, honourAt);
        // After an early renewal the new period starts later: keep the starts of the periods before it that have not
        // all ended (the one in progress and any later one already paid), so prorations keep pricing the period in
        // progress however many renewals were paid ahead (fix round 2).
        const earlierPeriodStarts = period.start.getTime() > now.getTime() ? unendedStarts(sub, now) : [];
        if (required > paidKes) return { reason: 'PRICE_CHANGED', details: { quoted: invoice.amountKes, required } };
        if (plan.id !== sub.planId) {
          const fit = await this.entitlements.downgradeFit(plan);
          if (!fit.fits) return { reason: 'PLAN_DOWNGRADE_BLOCKED', details: fit.details };
        }
        // M1 (final review): a company resubscribing from CANCELLED starts afresh, so a later cancellation
        // gets its one export again. Only then are the export columns written and audited.
        const fromCancelled = sub.status === 'CANCELLED';
        // M17-f: each lapse gets one export, so a payment from READ_ONLY resets the flags too. A separate condition
        // from `fromCancelled` (which is the resolved status, so a lapsed scheduled cancel counts).
        const resetsExport = fromCancelled || sub.status === 'READ_ONLY';
        return {
          run: async (actorId, by) => {
            await db.subscription.updateMany({
              where: { id: sub.id },
              // `renewedTimes` (shared, the transition table's "pay renewal"): ACTIVE, the new period, no grace, and no
              // cancel. M17-e/M17-q: `cancelsAt` cleared, else a lapsed schedule would resolve CANCELLED again after
              // paying; M18 (B2): `cancelledAt` too, else a later refund would store the pre-renewal cancel date.
              data: renewedTimes(
                {
                  planId: plan.id,
                  interval: effect.interval,
                  earlierPeriodStarts,
                  ...(resetsExport ? { exportRequestedAt: null, exportUsed: false } : {}),
                },
                period,
              ),
            });
            await this.audit.record({
              action: 'SUBSCRIPTION_RENEWED',
              entity: 'Subscription',
              entityId: sub.id,
              actorId,
              before: {
                status: sub.status,
                planId: sub.planId,
                interval: sub.interval,
                periodEndsAt: sub.periodEndsAt?.toISOString() ?? null,
                ...(sub.cancelsAt ? { cancelsAt: sub.cancelsAt.toISOString() } : {}),
                ...(sub.cancelledAt ? { cancelledAt: sub.cancelledAt.toISOString() } : {}),
                ...(resetsExport ? { exportRequestedAt: sub.exportRequestedAt?.toISOString() ?? null, exportUsed: sub.exportUsed } : {}),
              },
              after: {
                status: 'ACTIVE',
                planId: plan.id,
                interval: effect.interval,
                periodStartsAt: period.start.toISOString(),
                periodEndsAt: period.end.toISOString(),
                invoiceId: invoice.id,
                ...(sub.cancelsAt ? { cancelsAt: null } : {}),
                ...(sub.cancelledAt ? { cancelledAt: null } : {}),
                ...(resetsExport ? { exportRequestedAt: null, exportUsed: false } : {}),
                ...by,
              },
            });
          },
        };
      }
      case 'UPGRADE': {
        const effect = invoice.effect as unknown as UpgradeEffect;
        if (gate === 'SUBSCRIPTION_CHANGED' || !this.subscriptionHeld(sub, effect.fromPlanId, effect.interval)) {
          return {
            reason: 'SUBSCRIPTION_CHANGED',
            details: { status: sub.status, planId: sub.planId, interval: sub.interval, fromPlanId: effect.fromPlanId },
          };
        }
        const from = await this.addOnPrices(invoice, effect.fromPlanId, effect.interval, effect.fromPriceId, sub, honourAt);
        const to = await this.addOnPrices(invoice, effect.planId, effect.interval, effect.priceId, sub, honourAt);
        const required = upgradeAmount(from, to, effect.interval, sub.periodEndsAt, now);
        if (required > paidKes) return { reason: 'PRICE_CHANGED', details: { quoted: invoice.amountKes, required } };
        return {
          run: async (actorId, by) => {
            await db.subscription.updateMany({ where: { id: sub.id }, data: { planId: effect.planId } });
            await this.audit.record({
              action: 'SUBSCRIPTION_PLAN_CHANGED',
              entity: 'Subscription',
              entityId: sub.id,
              actorId,
              before: { planId: effect.fromPlanId },
              after: { planId: effect.planId, reason: 'UPGRADE', invoiceId: invoice.id, ...by },
            });
          },
        };
      }
      case 'EXTRA_SEAT': {
        const effect = invoice.effect as unknown as ExtraSeatEffect;
        // M3 (final review): priced for one ACTIVE plan and interval, like an upgrade. A seat bought for a
        // subscription that has since lapsed or changed plan or interval is not applied.
        if (gate === 'SUBSCRIPTION_CHANGED' || !this.subscriptionHeld(sub, effect.planId, effect.interval)) {
          return {
            reason: 'SUBSCRIPTION_CHANGED',
            details: { status: sub.status, planId: sub.planId, interval: sub.interval, effectPlanId: effect.planId, effectInterval: effect.interval },
          };
        }
        const project = await db.project.findFirst({ where: { id: effect.projectId }, select: { id: true, status: true, extraSeats: true } });
        if (!project || project.status !== ProjectStatus.ACTIVE) {
          return { reason: 'PROJECT_NOT_ACTIVE', details: { projectId: effect.projectId } };
        }
        const prices = await this.addOnPrices(invoice, effect.planId, effect.interval, effect.priceId, sub, honourAt);
        const required = extraSeatAmount(prices, effect.interval, effect.qty, sub.periodEndsAt, now);
        if (required > paidKes) return { reason: 'PRICE_CHANGED', details: { quoted: invoice.amountKes, required } };
        return {
          run: async (actorId, by) => {
            const updated = await db.project.update({
              where: { id: project.id },
              data: { extraSeats: { increment: effect.qty } },
              select: { extraSeats: true },
            });
            await this.audit.record({
              action: 'EXTRA_SEATS_PURCHASED',
              entity: 'Project',
              entityId: project.id,
              actorId,
              before: { extraSeats: project.extraSeats },
              after: { projectId: project.id, extraSeats: updated.extraSeats, qty: effect.qty, invoiceId: invoice.id, ...by },
            });
          },
        };
      }
      case 'EXTRA_PROJECT': {
        const effect = invoice.effect as unknown as ExtraProjectEffect;
        // As a seat (M3): priced for one ACTIVE plan and interval. A purchase paid after the subscription
        // lapsed or changed plan or interval is not applied.
        if (gate === 'SUBSCRIPTION_CHANGED' || !this.subscriptionHeld(sub, effect.planId, effect.interval)) {
          return {
            reason: 'SUBSCRIPTION_CHANGED',
            details: { status: sub.status, planId: sub.planId, interval: sub.interval, effectPlanId: effect.planId, effectInterval: effect.interval },
          };
        }
        // T4-b: the total stays within the cap; a quote raised past it since (a trial PUT cannot, but
        // owner SQL could) is not applied.
        if (sub.extraProjects + effect.qty > EXTRA_PROJECTS_MAX) {
          return { reason: 'EXTRA_PROJECTS_MAX', details: { current: sub.extraProjects, qty: effect.qty, max: EXTRA_PROJECTS_MAX } };
        }
        const prices = await this.addOnPrices(invoice, effect.planId, effect.interval, effect.priceId, sub, honourAt);
        const required = extraProjectAmount(prices, effect.interval, effect.qty, sub.periodEndsAt, now);
        if (required > paidKes) return { reason: 'PRICE_CHANGED', details: { quoted: invoice.amountKes, required } };
        return {
          run: async (actorId, by) => {
            const updated = await db.subscription.update({
              where: { id: sub.id },
              data: { extraProjects: { increment: effect.qty } },
              select: { extraProjects: true },
            });
            await this.audit.record({
              action: 'EXTRA_PROJECTS_PURCHASED',
              entity: 'Subscription',
              entityId: sub.id,
              actorId,
              before: { extraProjects: sub.extraProjects },
              after: { extraProjects: updated.extraProjects, qty: effect.qty, invoiceId: invoice.id, ...by },
            });
          },
        };
      }
      case 'SETUP_FEE':
        if (gate === 'SUBSCRIPTION_CHANGED') return { reason: 'SUBSCRIPTION_CHANGED', details: { status: sub.status } };
        // Created already paid by the platform admin (D-053); an open one has nothing to apply.
        return { run: async () => undefined };
    }
  }

  /**
   * True when the subscription still has the plan and interval an add-on invoice was priced for, and a period end. The
   * negation is the "subscription moved" test; the type predicate keeps `periodEndsAt` narrowed after the guard.
   */
  private subscriptionHeld(
    sub: CurrentSubscription,
    planId: string,
    interval: BillingIntervalValue,
  ): sub is CurrentSubscription & { periodEndsAt: Date } {
    return sub.planId === planId && sub.interval === interval && sub.periodEndsAt !== null;
  }

  // ---------------------------------------------------------------- pricing against the row

  /** Prices one quote kind against the resolved subscription, refusing what the state does not allow. */
  private async price(query: BillingQuoteQuery, sub: CurrentSubscription): Promise<Priced> {
    const now = this.clock.now();
    if (query.kind !== 'SUBSCRIPTION') {
      this.refuseAddOnWhileCancelScheduled(sub, now);
      this.refuseAddOnWhileRenewalPending(sub, now);
    }
    switch (query.kind) {
      case 'SUBSCRIPTION': {
        const planId = query.planId!;
        const interval = query.interval!;
        // In ACTIVE the plan stays (a plan change is an upgrade or a downgrade); the interval may change.
        if (sub.status === 'ACTIVE' && planId !== sub.planId) throw unavailable(sub.status, 'PLAN_CHANGE_WHILE_ACTIVE');
        const plan = await this.plan(planId);
        if (plan.id !== sub.planId) await this.assertFits(plan);
        const seats = await this.activeExtraSeats();
        const period = newPeriod(sub, interval, now);
        // O5: a new period pays the price in effect (for this company) on its start date.
        const prices = await this.prices.priceAt(plan.id, interval, period.start);
        return {
          kind: 'SUBSCRIPTION',
          amountKes: subscriptionAmount(prices, interval, seats, sub.extraProjects),
          planId: plan.id,
          interval,
          periodStartsAt: period.start,
          periodEndsAt: period.end,
          effect: {
            planId: plan.id,
            interval,
            periodStartsAt: period.start.toISOString(),
            periodEndsAt: period.end.toISOString(),
            activeExtraSeats: seats,
            priceId: prices.priceId,
          },
          description: `${plan.id} plan, ${interval.toLowerCase()}, ${day(period.start)} to ${day(period.end)}`,
        };
      }
      case 'UPGRADE': {
        const periodEndsAt = this.activePeriod(sub, 'TRIAL_PLAN_CHANGE_IS_FREE');
        const [from, to] = await Promise.all([this.plan(sub.planId), this.plan(query.planId!)]);
        // O5: a proration uses the current period's prices.
        const at = this.prorationDate(sub);
        const fromPrices = await this.prices.priceAt(from.id, sub.interval, at);
        const toPrices = await this.prices.priceAt(to.id, sub.interval, at);
        if (planPrice(toPrices, sub.interval) <= planPrice(fromPrices, sub.interval)) throw unavailable(sub.status, 'NOT_AN_UPGRADE');
        return {
          kind: 'UPGRADE',
          amountKes: upgradeAmount(fromPrices, toPrices, sub.interval, periodEndsAt, now),
          planId: to.id,
          interval: sub.interval,
          periodStartsAt: null,
          periodEndsAt,
          effect: {
            planId: to.id,
            fromPlanId: from.id,
            interval: sub.interval,
            periodEndsAt: periodEndsAt.toISOString(),
            priceId: toPrices.priceId,
            fromPriceId: fromPrices.priceId,
          },
          description: `Upgrade ${from.id} to ${to.id} until ${day(periodEndsAt)}`,
        };
      }
      case 'EXTRA_SEAT': {
        const periodEndsAt = this.activePeriod(sub, 'TRIAL_SEATS_ARE_FREE');
        const project = await this.prisma.db.project.findFirst({ where: { id: query.projectId! }, select: { id: true, name: true, status: true } });
        if (!project) throw DomainException.notFound('project');
        if (project.status === ProjectStatus.ARCHIVED) throw DomainException.conflict(ERROR_CODES.PROJECT_ARCHIVED, { projectId: project.id });
        const plan = await this.plan(sub.planId);
        const prices = await this.prices.priceAt(plan.id, sub.interval, this.prorationDate(sub));
        const qty = query.qty!;
        return {
          kind: 'EXTRA_SEAT',
          amountKes: extraSeatAmount(prices, sub.interval, qty, periodEndsAt, now),
          planId: plan.id,
          interval: sub.interval,
          periodStartsAt: null,
          periodEndsAt,
          effect: {
            projectId: project.id,
            qty,
            planId: plan.id,
            interval: sub.interval,
            periodEndsAt: periodEndsAt.toISOString(),
            priceId: prices.priceId,
          },
          description: `${qty} extra seat${qty === 1 ? '' : 's'} for ${project.name} until ${day(periodEndsAt)}`,
        };
      }
      case 'EXTRA_PROJECT': {
        const periodEndsAt = this.activePeriod(sub, 'TRIAL_PROJECTS_ARE_FREE');
        const qty = query.qty!;
        // T4-b: the total, not only one purchase, is capped (the PUT's maximum).
        if (sub.extraProjects + qty > EXTRA_PROJECTS_MAX) {
          throw DomainException.conflict(ERROR_CODES.EXTRA_PROJECTS_MAX, { current: sub.extraProjects, qty, max: EXTRA_PROJECTS_MAX });
        }
        const plan = await this.plan(sub.planId);
        const prices = await this.prices.priceAt(plan.id, sub.interval, this.prorationDate(sub));
        return {
          kind: 'EXTRA_PROJECT',
          amountKes: extraProjectAmount(prices, sub.interval, qty, periodEndsAt, now),
          planId: plan.id,
          interval: sub.interval,
          periodStartsAt: null,
          periodEndsAt,
          effect: { qty, planId: plan.id, interval: sub.interval, periodEndsAt: periodEndsAt.toISOString(), priceId: prices.priceId },
          description: `${qty} extra project${qty === 1 ? '' : 's'} until ${day(periodEndsAt)}`,
        };
      }
    }
  }

  /**
   * The date whose prices a proration (upgrade, extra seat, extra project) uses: the start of the period IN PROGRESS
   * (O5): the latest paid start at or before now. After early renewals `periodStartsAt` is a coming period's start,
   * and the starts before it (`earlierPeriodStarts`) say which period is in progress. Now when no paid period has
   * begun (a trial, or a subscription with none recorded).
   */
  private prorationDate(sub: CurrentSubscription): Date {
    const now = this.clock.now();
    return inProgressStart(sub, now) ?? now;
  }

  /**
   * The prices an upgrade, seat or project invoice requires at payment (O5, fix round 1): within its honour window
   * (judged at `honourAt`) the `plan_prices` row it quoted, so a price change since the quote does not strand the
   * payment; otherwise, or for an invoice from before M15, the prices of the period in progress.
   */
  private async addOnPrices(
    invoice: InvoiceRow,
    planId: string,
    interval: BillingIntervalValue,
    priceId: string | undefined,
    sub: CurrentSubscription,
    honourAt: Date,
  ): Promise<QuotedPrices> {
    const until = honourUntil(invoice);
    if (until !== null && honourAt.getTime() <= until.getTime() && priceId) {
      const row = await this.priceRow(priceId, planId);
      if (row) return row;
    }
    return this.prices.priceAt(planId, interval, this.prorationDate(sub));
  }

  /** A `plan_prices` row by id, if it belongs to the plan. */
  private async priceRow(id: string, planId: string): Promise<QuotedPrices | null> {
    const row = await this.prisma.db.planPrice.findUnique({ where: { id } });
    return row && row.planId === planId ? quoted(row, row.effectiveFrom) : null;
  }

  /** True while an open SUBSCRIPTION invoice is inside its honour window and its quoted prices still give its amount. */
  private async honouredAsQuoted(invoice: InvoiceRow, sub: CurrentSubscription, at: Date): Promise<boolean> {
    const until = honourUntil(invoice);
    if (until === null || at.getTime() > until.getTime()) return false;
    const effect = invoice.effect as unknown as SubscriptionEffect;
    const prices = await this.quotedPrices(invoice, effect);
    return subscriptionAmount(prices, effect.interval, await this.activeExtraSeats(), sub.extraProjects) === invoice.amountKes;
  }

  /**
   * What a SUBSCRIPTION invoice requires at payment (O5, A4). Live seats and extra projects are re-counted as before
   * (A3). Within its honour window (`honourUntil`) the invoice is priced at the row it quoted, so a price rise since
   * the quote does not strand the payment; if the live counts raised that amount, or the window has passed, it is
   * re-priced at the prices in effect on the new period's start.
   */
  private async subscriptionRequired(
    invoice: InvoiceRow,
    effect: SubscriptionEffect,
    sub: CurrentSubscription,
    periodStart: Date,
    honourAt: Date,
  ): Promise<number> {
    const seats = await this.activeExtraSeats();
    const until = honourUntil(invoice);
    if (until !== null && honourAt.getTime() <= until.getTime()) {
      const quotedPrices = await this.quotedPrices(invoice, effect);
      const honoured = subscriptionAmount(quotedPrices, effect.interval, seats, sub.extraProjects);
      if (honoured <= invoice.amountKes) return honoured;
    }
    const current = await this.prices.priceAt(effect.planId, effect.interval, periodStart);
    return subscriptionAmount(current, effect.interval, seats, sub.extraProjects);
  }

  /** The prices an invoice quoted: its `priceId` row, or for an invoice from before M15 the row in effect when it was created. */
  private async quotedPrices(invoice: InvoiceRow, effect: SubscriptionEffect): Promise<QuotedPrices> {
    if (effect.priceId) {
      const row = await this.priceRow(effect.priceId, effect.planId);
      if (row) return row;
    }
    return this.prices.priceAt(effect.planId, effect.interval, invoice.createdAt);
  }

  /**
   * M17-q: while a cancel is scheduled, an upgrade, extra seat or extra project is refused `CANCEL_SCHEDULED` (undo
   * first). A renewal checkout stays allowed and clears the schedule when paid. Checked before any other add-on refusal.
   */
  private refuseAddOnWhileCancelScheduled(sub: CurrentSubscription, now: Date): void {
    if (cancelScheduled(sub, now)) throw unavailable(sub.status, 'CANCEL_SCHEDULED');
  }

  /**
   * M17-j: while a paid early renewal has not started (the latest paid start, `periodStartsAt`, is still ahead of now,
   * D-117), an upgrade, extra seat or extra project is refused `RENEWAL_PENDING`: the in-progress period's plan is not
   * stored, so a proration could price against the coming period. Checked after `CANCEL_SCHEDULED`.
   */
  private refuseAddOnWhileRenewalPending(sub: CurrentSubscription, now: Date): void {
    // A paid trial conversion also starts later (at the trial end) but records no earlier start: not a renewal.
    if (sub.periodStartsAt && sub.periodStartsAt.getTime() > now.getTime() && (sub.earlierPeriodStarts ?? []).length > 0) {
      throw unavailable(sub.status, 'RENEWAL_PENDING');
    }
  }

  /** UPGRADE, EXTRA_SEAT and EXTRA_PROJECT are ACTIVE only: the trial changes freely, the other states renew first. */
  private activePeriod(sub: CurrentSubscription, trialReason: string): Date {
    if (sub.status === 'TRIALING') throw unavailable(sub.status, trialReason);
    if (sub.status !== 'ACTIVE' || !sub.periodEndsAt) throw renewalDue(sub.status);
    return sub.periodEndsAt;
  }

  private async createInvoice(priced: Priced) {
    const db = this.prisma.db;
    const now = this.clock.now();
    // One open quote at a time: a stale quote can never be applied. Except (fix round 1, controller ruling): a seat or
    // project purchase spares an open renewal still inside its honour window, which the customer may be paying. An
    // upgrade still voids it: the renewal names the old plan. Whichever of the pair is paid first voids the other
    // (applyPayment, fix round 2).
    const spare: string[] = [];
    if (priced.kind === InvoiceKind.EXTRA_SEAT || priced.kind === InvoiceKind.EXTRA_PROJECT) {
      const open = await db.invoice.findMany({ where: { status: 'OPEN', kind: InvoiceKind.SUBSCRIPTION } });
      for (const row of open) {
        const until = honourUntil(row);
        if (until !== null && now.getTime() <= until.getTime()) spare.push(row.id);
      }
    }
    await this.voidOpenInvoices({ kinds: QUOTE_KINDS, reason: 'SUPERSEDED', exceptIds: spare });
    const { companyId } = currentTenant();
    // Read and incremented under the company lock, so two invoices never share a number.
    const { nextInvoiceNumber } = await db.company.update({
      where: { id: companyId },
      data: { nextInvoiceNumber: { increment: 1 } },
      select: { nextInvoiceNumber: true },
    });
    const row = await db.invoice.create({
      data: tenantCreate<Prisma.InvoiceUncheckedCreateInput>({
        number: nextInvoiceNumber - 1,
        kind: priced.kind,
        status: 'OPEN',
        amountKes: priced.amountKes,
        effect: priced.effect as unknown as Prisma.InputJsonObject,
        description: priced.description.slice(0, 200),
        createdAt: now,
      }),
    });
    await this.audit.record({
      action: 'INVOICE_CREATED',
      entity: 'Invoice',
      entityId: row.id,
      after: { number: row.number, kind: row.kind, amountKes: row.amountKes, effect: priced.effect as unknown as Prisma.InputJsonObject },
    });
    return toInvoice(row);
  }

  private async assertFits(plan: Plan): Promise<void> {
    const fit = await this.entitlements.downgradeFit(plan);
    if (!fit.fits) throw DomainException.conflict(ERROR_CODES.PLAN_DOWNGRADE_BLOCKED, fit.details);
  }

  /**
   * The start of every billing write: the resolved subscription, then the company lock, then the
   * subscription re-read under the lock, which is the read every decision uses. LOCK ORDER (see
   * `applyPayment`): `current()` may write the subscription row through and so take its row lock, so it
   * runs before the company lock is taken, never while holding it (I4, final M6 review).
   */
  private async locked(): Promise<CurrentSubscription> {
    await this.current();
    await this.entitlements.lockCompany();
    return this.current();
  }

  private async current(): Promise<CurrentSubscription> {
    const sub = await this.subscriptions.current();
    // Every company gets a subscription at signup; absence is a data fault.
    if (!sub) throw new DomainException(ERROR_CODES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR);
    return sub;
  }

  private async plan(id: string): Promise<Plan> {
    const plan = await this.prisma.db.plan.findUnique({ where: { id } });
    if (!plan) throw DomainException.notFound('plan');
    return plan;
  }

  private async activeExtraSeats(): Promise<number> {
    const { _sum } = await this.prisma.db.project.aggregate({ where: { status: ProjectStatus.ACTIVE }, _sum: { extraSeats: true } });
    return _sum.extraSeats ?? 0;
  }
}

/** The invoice number a page ended at, opaque to the client (M15 Task 13, D-129). */
export function encodeInvoiceCursor(number: number): string {
  return Buffer.from(JSON.stringify([number])).toString('base64url');
}

/** The largest `invoices.number` (a Postgres integer): a larger one would reach the query and fail there with a 500. */
const INVOICE_NUMBER_MAX = 2_147_483_647;

/** The number a cursor names; a malformed or out-of-range one is 422 VALIDATION_FAILED on `cursor`, never a 500. */
export function decodeInvoiceCursor(cursor: string): number {
  try {
    const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (Array.isArray(decoded) && decoded.length === 1 && Number.isSafeInteger(decoded[0])) {
      const number = decoded[0] as number;
      if (number > 0 && number <= INVOICE_NUMBER_MAX) return number;
    }
  } catch {
    // falls through to the refusal below
  }
  throw new DomainException(ERROR_CODES.VALIDATION_FAILED, HttpStatus.UNPROCESSABLE_ENTITY, { fields: [{ path: 'cursor', code: 'custom' }] });
}
