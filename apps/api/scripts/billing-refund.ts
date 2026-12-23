import { userInfo } from 'node:os';
import type { Prisma } from '@prisma/client';
import {
  addCalendarMonths,
  formatInvoiceNumber,
  REFUND_END_ACCESS,
  REFUND_REASONS,
  refundForPeriod,
  resolveSubscription,
  unusedWholeMonths,
  type RefundEndAccess,
  type RefundReason,
} from '@raseed/shared';
import { z } from 'zod';
import { AuditService } from '../src/audit/audit.service';
import { LegalVersionsProvider } from '../src/auth/legal-versions';
import { safeTrace } from '../src/common/errors/safe-error';
import { PrismaService } from '../src/prisma/prisma.service';
import type { AuditActionCode } from '../src/reports/report-labels';
import { systemTenantContext } from '../src/tenancy/tenant-context';
import { logToStderr } from './privacy-user-export';

/**
 * M17c (P5, P9, T8, C8; it replaces M17b's `billing:refund-unused`): records ONE refund of ONE payment, as a
 * `payment_refunds` row, and what it does to access. The money itself is refunded BY HAND, by the channel
 * the payment came through (M17b R2): nothing here calls a payment provider. Runbook: docs/runbooks/refunds.md. Run with production database
 * access:
 *
 *   pnpm --filter @raseed/api billing:refund --company <uuid> [--payment <uuid>] --reason <reason> [--amount-kes <n> --note <text>]
 *       [--override-note <text>] [--end-access now|month-end|period-end|none]                                        dry run
 *   ... --end-access now|month-end|period-end|none --execute --expect-kes <n> [--paystack-ref <ref>] [--by <operator>] record it
 *   (in the image: node dist/scripts/billing-refund.js ...)
 *   <reason>: TERMS_CHANGE | FORGOT_TO_CANCEL | WRONG_PLAN | NOT_AS_PROMISED
 *
 * The payment: `--payment`, or the company's latest APPLIED payment of a SUBSCRIPTION invoice. What is left of it is its
 * amount less every refund already recorded against it (P9); the command offers only that. A payment that did not apply
 * (`BillingService.applyPayment` writes a `PAYMENT_UNAPPLIED` audit row naming it, entity Payment, in the payment's own
 * transaction: a duplicate payment of an invoice already PAID, a short payment, ...) bought no period: it is never the
 * default payment, it has no period and no default amount, and it is refunded by `--payment` with `--amount-kes` and
 * `--note` (fix round 1, I2).
 *
 * Refused, with nothing written, in a dry run as well:
 * - an earlier refund of the payment exists and `--override-note` is not given (P5: a repeated run is caught whatever
 *   its reason); with the note it goes on, still capped at what is left;
 * - nothing is left of the payment;
 * - `--amount-kes` without `--note`, or above what is left;
 * - TERMS_CHANGE (T8) unless: a material version is published (the latest one, `LegalVersionsProvider.latestMaterial`),
 *   the period in progress and the refunded payment's own period are ANNUAL (fix round 1, M6), and the company's cancel
 *   was made before that version's `effectiveAt`. The cancel is the scheduled one (`subscriptions.cancelledAt`, written
 *   by `POST /billing/cancel` with its SUBSCRIPTION_CANCELLED audit row, cleared by undo); with none scheduled, a cancel
 *   this command records now (`--end-access now` or `month-end`, or `period-end` on a run that pays a prepaid period
 *   back in full: fix round 2, N1) counts while `effectiveAt` is still ahead;
 * - a TERMS_CHANGE run that pays a prepaid period back in full with `now` or `month-end` while a year is in progress
 *   (fix round 2, N1): that year is refunded by its own run, cut at its own month end;
 * - a payment whose invoice has another payment that also looks applied (fix round 2, N3): resolved by hand;
 * - a refund of unused months whose access mode leaves them usable (fix round 1, ruling C1): TERMS_CHANGE (unless it
 *   pays back a prepaid period in full, which is dropped), or the default UNUSED_MONTHS amount of the period in
 *   progress, accepts only `month-end` or `now`;
 * - `now` or `month-end` while a later prepaid period is still paid and not refunded in full (fix round 1, I1): refund
 *   that payment first.
 *
 * The default amount, by reason, of the payment's paid period (the SUBSCRIPTION_RENEWED row naming its invoice, against
 * the subscription's current periods: `periodStartsAt`, `earlierPeriodStarts`, `periodEndsAt`):
 * - TERMS_CHANGE: the unused whole months (M17b R3: `floor(invoice x unused / months)`; a period not yet started in full);
 * - FORGOT_TO_CANCEL and WRONG_PLAN: PREPAID_ONLY. A prepaid period not yet started is refunded in full. The period in
 *   progress has no default while a prepaid period follows it (the dispute is the renewal: refund that payment);
 *   otherwise its unused whole months;
 * - NOT_AS_PROMISED, a payment of another invoice kind, or a period that has ended: no default.
 * Refunds already recorded against the payment are taken off the default (an override run never offers the same months
 * twice), and it is capped at what is left. `--amount-kes` replaces it (capped, with `--note`, P5).
 *
 * `--execute` needs `--end-access` and `--expect-kes` equal to the amount, and runs in ONE transaction under the company
 * lock (FOR NO KEY UPDATE, as BillingService; the `payment_refunds` trigger holds the cap again under its own lock):
 * - a prepaid period not yet started whose payment is now refunded in full stops counting as paid, in every mode: its
 *   start is dropped and `periodEndsAt` (and a later `cancelsAt`) pulled back to it. It must be the last period (a
 *   later prepaid period is refunded first);
 * - `now`: `periodEndsAt` and `cancelsAt` become now (CANCELLED from now), `cancelledAt` kept when a cancel is
 *   scheduled and not yet in effect, else now (M18, B2), the period in progress the only one left;
 * - `month-end` (fix round 1, C1): the same at the end of the last started month of the period in progress
 *   (`addCalendarMonths(start, unusedWholeMonths(start, end, now).used)`), the cut the unused months are counted from,
 *   so a renewal (which starts at `periodEndsAt`) never brings the refunded months back, and an undo of the cancel is
 *   refused (`REFUND_ENDED_ACCESS`, M18 O4, D-166);
 * - `period-end`: a cancel at the end of the paid time (`cancelsAt = periodEndsAt`, `cancelledAt = now`), as
 *   `POST /billing/cancel` schedules it, unless one is scheduled;
 * - `none`: nothing else changes (a goodwill refund while the customer keeps using the system);
 * - when the subscription changed, every OPEN invoice is voided (`INVOICE_VOIDED`, reason REFUNDED), as a cancel voids
 *   them;
 * - the `payment_refunds` row (`recordedBy` `cli:<--by or the OS user>`) and the SUBSCRIPTION_REFUND_RECORDED audit row
 *   (null actor) are written.
 */

export interface RefundDeps {
  prisma: PrismaService;
  audit: AuditService;
  /** The latest material version; read from `terms_versions` when omitted (a test passes its own). */
  material?: { version: string; effectiveAt: Date } | null;
}

export interface RefundArgs {
  company: string;
  /** The payment refunded; the company's latest SUBSCRIPTION payment when omitted. */
  payment?: string;
  reason: RefundReason;
  /** A custom amount (P5): capped at what is left, and needs `note`. */
  amountKes?: number;
  note?: string;
  /** Required when the payment already has a refund (P5). */
  overrideNote?: string;
  /** Required with `execute`. */
  endAccess?: RefundEndAccess;
  execute: boolean;
  /** Required with `execute`: the KES refunded by hand, which must equal the amount recorded. */
  expectKes?: number;
  /** The Paystack refund reference, stored on the refund row. */
  paystackRef?: string;
  /** The operator, stored as `cli:<by>`. */
  by: string;
}

export interface RefundPeriod {
  start: Date;
  /** The end now on record (an earlier refund may have pulled it back). */
  end: Date;
  /** The end as paid. */
  paidEnd: Date;
  interval: 'MONTHLY' | 'ANNUAL';
  state: 'IN_PROGRESS' | 'PREPAID' | 'ENDED';
  monthsInPeriod: number;
  unusedMonths: number;
}

export type RefundRule = 'UNUSED_MONTHS' | 'PREPAID_FULL' | 'PREPAID_ONLY' | 'NONE';

/** The subscription columns a refund writes. */
export interface SubscriptionChange {
  interval: 'MONTHLY' | 'ANNUAL';
  periodStartsAt: Date | null;
  earlierPeriodStarts: Date[];
  periodEndsAt: Date | null;
  cancelsAt: Date | null;
  cancelledAt: Date | null;
}

export interface RefundResult {
  companyId: string;
  companyName: string;
  subscriptionId: string;
  reason: RefundReason;
  payment: {
    id: string;
    invoiceId: string;
    invoiceNumber: number;
    invoiceKind: string;
    method: string;
    provider: string | null;
    providerRef: string | null;
    amountKes: number;
    paidAt: Date;
    /** False when a `PAYMENT_UNAPPLIED` audit row names it (fix round 1, I2); `unappliedReason` is that row's reason. */
    applied: boolean;
    unappliedReason: string | null;
  };
  /** Add-on payments (UPGRADE, EXTRA_SEAT, EXTRA_PROJECT) paid within the payment's period: not included (M1). */
  notIncluded: { paymentId: string; invoiceNumber: number; kind: string; amountKes: number; paidAt: Date }[];
  /**
   * Fix round 1 (C1): this refund pays back unused months, so only `month-end` or `now` is accepted; `cut` is where
   * `month-end` ends access. Null when any mode is accepted.
   */
  mustEnd: { cut: Date } | null;
  /** The refunds already recorded against the payment, oldest first. */
  earlier: { amountKes: number; reason: string; at: Date }[];
  refundedKes: number;
  remainingKes: number;
  period: RefundPeriod | null;
  rule: RefundRule;
  /** The amount the reason gives, capped at what is left; null when it gives none. */
  defaultKes: number | null;
  /** The amount recorded (`--amount-kes`, else the default); null when there is neither (the dry run says so). */
  amountKes: number | null;
  custom: boolean;
  endAccess: RefundEndAccess | null;
  /** TERMS_CHANGE: the material version and the cancel it was checked against. */
  terms: { version: string; effectiveAt: Date; cancelledAt: Date } | null;
  /** The subscription before and, when `endAccess` is given, after; `changed` false when nothing moves. */
  subscription: { before: SubscriptionChange; after: SubscriptionChange | null; changed: boolean; droppedPrepaid: boolean };
  executed: boolean;
  refundId: string | null;
  voidedInvoices: number;
}

const REFUND_ACTION: AuditActionCode = 'SUBSCRIPTION_REFUND_RECORDED';
const RENEWED_ACTION: AuditActionCode = 'SUBSCRIPTION_RENEWED';
const VOIDED_ACTION: AuditActionCode = 'INVOICE_VOIDED';
const UNAPPLIED_ACTION: AuditActionCode = 'PAYMENT_UNAPPLIED';
const ADD_ON_KINDS = ['UPGRADE', 'EXTRA_SEAT', 'EXTRA_PROJECT'] as const;
const NOTE_MAX = 500;
const uuid = z.string().uuid();

function obj(v: Prisma.JsonValue | null): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
function date(v: unknown): Date | null {
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
const intervalOf = (v: unknown): 'MONTHLY' | 'ANNUAL' | null => (v === 'MONTHLY' || v === 'ANNUAL' ? v : null);
function note(name: string, v: string | undefined): string | undefined {
  if (v === undefined) return undefined;
  const t = v.trim();
  if (t.length === 0 || t.length > NOTE_MAX) throw new Error(`invalid input: ${name} must be 1 to ${NOTE_MAX} characters`);
  return t;
}
const same = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);

export async function recordRefund(args: RefundArgs, deps: RefundDeps, now: Date): Promise<RefundResult> {
  if (!uuid.safeParse(args.company).success) throw new Error('invalid input: --company must be a uuid');
  if (args.payment !== undefined && !uuid.safeParse(args.payment).success) throw new Error('invalid input: --payment must be a uuid');
  if (!REFUND_REASONS.includes(args.reason)) throw new Error(`invalid input: --reason must be one of ${REFUND_REASONS.join(', ')}`);
  if (args.endAccess !== undefined && !REFUND_END_ACCESS.includes(args.endAccess)) throw new Error('invalid input: --end-access must be now, month-end, period-end or none');
  if (args.amountKes !== undefined && (!Number.isSafeInteger(args.amountKes) || args.amountKes <= 0)) throw new Error('invalid input: --amount-kes must be a whole KES amount above 0');
  const customNote = note('--note', args.note);
  const overrideNote = note('--override-note', args.overrideNote);
  if (args.amountKes !== undefined && customNote === undefined) throw new Error('refusing: a custom amount (--amount-kes) needs --note <why>, saved with the refund');
  if (args.execute) {
    if (args.endAccess === undefined) throw new Error('invalid input: --execute needs --end-access now|month-end|period-end|none');
    if (args.expectKes === undefined || !Number.isSafeInteger(args.expectKes) || args.expectKes <= 0) {
      throw new Error('invalid input: --execute needs --expect-kes <whole KES you refunded>');
    }
  }
  if (args.paystackRef !== undefined && !/^[\w.:-]{1,100}$/.test(args.paystackRef)) throw new Error('invalid input: --paystack-ref (letters, digits, . _ : -; at most 100)');
  const recordedBy = `cli:${args.by}`.slice(0, 100);
  const company = args.company;
  const material =
    args.reason !== 'TERMS_CHANGE'
      ? null
      : deps.material !== undefined
        ? deps.material
        : await new LegalVersionsProvider(deps.prisma).latestMaterial();

  return deps.prisma.runInTenant(systemTenantContext(company), async (db) => {
    const locked = await db.$queryRaw<{ id: string; name: string }[]>`SELECT id, name FROM companies WHERE id = ${company}::uuid FOR NO KEY UPDATE`;
    if (locked.length !== 1) throw new Error(`refusing: no company ${company}`);
    const companyName = locked[0]!.name;
    const sub = await db.subscription.findFirst({ where: { companyId: company } });
    if (!sub) throw new Error(`refusing: company ${company} has no subscription`);

    // 1. The payment, and what is left of it (P9). An earlier refund stops the command unless overridden (P5).
    // I2: a payment is applied unless a PAYMENT_UNAPPLIED audit row names it (BillingService.applyPayment).
    const unappliedOf = async (ids: string[]) =>
      new Map(
        ids.length === 0
          ? []
          : (await db.auditLog.findMany({ where: { companyId: company, action: UNAPPLIED_ACTION, entity: 'Payment', entityId: { in: ids } }, select: { entityId: true, after: true } })).map(
              (a) => [a.entityId!, String(obj(a.after).reason ?? 'UNKNOWN')] as const,
            ),
      );
    let payment;
    if (args.payment) {
      payment = await db.payment.findFirst({ where: { id: args.payment, companyId: company } });
    } else {
      const candidates = await db.payment.findMany({ where: { companyId: company, invoice: { kind: 'SUBSCRIPTION' } }, orderBy: [{ paidAt: 'desc' }, { id: 'desc' }] });
      const skip = await unappliedOf(candidates.map((c) => c.id));
      payment = candidates.find((c) => !skip.has(c.id)) ?? null;
    }
    if (!payment) throw new Error(args.payment ? `refusing: no payment ${args.payment} of company ${company}` : `refusing: company ${company} has no applied subscription payment; name one with --payment`);
    const unappliedReason = (await unappliedOf([payment.id])).get(payment.id) ?? null;
    const invoice = await db.invoice.findFirstOrThrow({ where: { id: payment.invoiceId, companyId: company }, select: { number: true, kind: true, amountKes: true } });
    const earlierRows = await db.paymentRefund.findMany({ where: { paymentId: payment.id }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { amountKes: true, reason: true, at: true } });
    const refundedKes = earlierRows.reduce((n, r) => n + r.amountKes, 0);
    const remainingKes = payment.amountKes - refundedKes;
    if (earlierRows.length > 0 && overrideNote === undefined) {
      throw new Error(
        `refusing: payment ${payment.id} already has ${earlierRows.length} refund(s) totalling KES ${refundedKes} (KES ${Math.max(remainingKes, 0)} left). ` +
          'If this is a second refund you mean to make, add --override-note <why>; a repeated run is refused.',
      );
    }
    if (remainingKes <= 0) throw new Error(`refusing: payment ${payment.id} (KES ${payment.amountKes}) is refunded in full; nothing is left`);
    if (args.amountKes !== undefined && args.amountKes > remainingKes) {
      throw new Error(`refusing: --amount-kes ${args.amountKes} is more than what is left of payment ${payment.id}: KES ${remainingKes} of KES ${payment.amountKes}`);
    }

    // 2. The subscription's current paid periods: the starts on record up to `periodEndsAt`.
    const status = resolveSubscription(sub, now).status;
    const renewals = await db.auditLog.findMany({
      where: { companyId: company, action: RENEWED_ACTION, entity: 'Subscription', entityId: sub.id },
      orderBy: [{ at: 'asc' }, { id: 'asc' }],
      select: { after: true },
    });
    const byStart = new Map<number, { interval: 'MONTHLY' | 'ANNUAL' | null; paidEnd: Date }>();
    const byInvoice = new Map<string, { start: Date; paidEnd: Date; interval: 'MONTHLY' | 'ANNUAL' | null }>();
    for (const row of renewals) {
      const after = obj(row.after);
      const start = date(after.periodStartsAt);
      const paidEnd = date(after.periodEndsAt);
      if (!start || !paidEnd) continue;
      const interval = intervalOf(after.interval);
      byStart.set(start.getTime(), { interval, paidEnd }); // a later renewal of the same start wins
      if (typeof after.invoiceId === 'string') byInvoice.set(after.invoiceId, { start, paidEnd, interval });
    }
    const ends = sub.periodEndsAt;
    const starts = ends
      ? [...new Set([...sub.earlierPeriodStarts, ...(sub.periodStartsAt ? [sub.periodStartsAt] : [])].map((d) => d.getTime()))]
          .filter((t) => t < ends.getTime())
          .sort((a, b) => a - b)
          .map((t) => new Date(t))
      : [];
    const timeline = starts.map((start, i) => ({ start, end: starts[i + 1] ?? ends! }));
    const inProgress = status === 'ACTIVE' ? (timeline.find((p) => p.start.getTime() <= now.getTime() && now.getTime() < p.end.getTime()) ?? null) : null;
    const periodInterval = (start: Date) => byStart.get(start.getTime())?.interval ?? null;

    // 3. The payment's period, and the default amount by reason.
    let period: RefundPeriod | null = null;
    const paid = invoice.kind === 'SUBSCRIPTION' && unappliedReason === null ? byInvoice.get(payment.invoiceId) : undefined;
    if (paid) {
      const current = timeline.find((p) => p.start.getTime() === paid.start.getTime());
      // M19 (T4, M19-e, D-180): only paid time is refunded. `billing:override --period-ends` can move the last period's
      // end on record past what was paid; the months are counted to the earlier of the two, and a period whose paid end
      // has passed has ENDED (no default) even when an override keeps the company ACTIVE.
      const paidUntil = current && current.end.getTime() < paid.paidEnd.getTime() ? current.end : paid.paidEnd;
      const end = current && paidUntil.getTime() > now.getTime() ? paidUntil : null;
      const months = end ? unusedWholeMonths(paid.start, end, now) : { unused: 0 };
      period = {
        start: paid.start,
        end: end ?? (current ? current.end : paid.paidEnd),
        paidEnd: paid.paidEnd,
        interval: paid.interval ?? sub.interval,
        state: !end ? 'ENDED' : paid.start.getTime() > now.getTime() ? 'PREPAID' : 'IN_PROGRESS',
        monthsInPeriod: unusedWholeMonths(paid.start, paid.paidEnd, now).total,
        unusedMonths: months.unused,
      };
    }
    let rule: RefundRule = 'NONE';
    let ruleKes = 0;
    if (period && period.state !== 'ENDED' && args.reason !== 'NOT_AS_PROMISED') {
      const unusedKes = refundForPeriod(invoice.amountKes, period.unusedMonths, period.monthsInPeriod);
      if (period.state === 'PREPAID') {
        rule = args.reason === 'TERMS_CHANGE' ? 'UNUSED_MONTHS' : 'PREPAID_FULL';
        ruleKes = unusedKes;
      } else if (args.reason === 'TERMS_CHANGE') {
        rule = 'UNUSED_MONTHS';
        ruleKes = unusedKes;
      } else if (timeline.some((p) => p.start.getTime() > now.getTime())) {
        rule = 'PREPAID_ONLY'; // the period in progress keeps its paid time; refund the prepaid payment
      } else {
        rule = 'UNUSED_MONTHS';
        ruleKes = unusedKes;
      }
    }
    // Refunds already recorded against the payment count against the rule's amount (an override run offers only the
    // rest of what the rule gives, never the same months twice), and the result is capped at what is left.
    const netKes = Math.min(ruleKes - refundedKes, remainingKes);
    const defaultKes = netKes > 0 ? netKes : null;
    const amountKes = args.amountKes ?? defaultKes;
    // A prepaid period is paid back in full once its refunds reach its price: the payment, or the invoice when the
    // payment was larger (fix round 2, N2: an overpaid period refunded at the PREPAID_FULL default is dropped too).
    const paysPrepaidInFull =
      period?.state === 'PREPAID' && amountKes !== null && refundedKes + amountKes >= Math.min(payment.amountKes, invoice.amountKes);

    // N3: two payments of one invoice that both look applied (no PAYMENT_UNAPPLIED row on either) cannot be told
    // apart; the period is attributed to neither by guesswork.
    if (paid) {
      const siblings = await db.payment.findMany({ where: { companyId: company, invoiceId: payment.invoiceId }, select: { id: true } });
      const skip = await unappliedOf(siblings.map((x) => x.id));
      const applied = siblings.filter((x) => !skip.has(x.id)).map((x) => x.id);
      if (applied.length > 1) {
        throw new Error(
          `refusing: invoice ${formatInvoiceNumber(invoice.number)} has ${applied.length} payments that all look applied (${applied.join(', ')}); ` +
            'only one can have bought its period. Resolve it by hand (docs/runbooks/refunds.md).',
        );
      }
    }

    // 4. TERMS_CHANGE (T8): annual, a material version, and a cancel before its effectiveAt.
    let terms: RefundResult['terms'] = null;
    if (args.reason === 'TERMS_CHANGE') {
      if (!material) throw new Error('refusing: TERMS_CHANGE needs a published material terms version; none is published');
      const interval = inProgress ? (periodInterval(inProgress.start) ?? sub.interval) : null;
      // M6: the refunded payment's own period must be annual too (a monthly period prepaid after an annual year is not).
      if (interval === 'ANNUAL' && period && period.interval !== 'ANNUAL') {
        throw new Error(`refusing: TERMS_CHANGE refunds an ANNUAL period only; payment ${payment.id} paid for a ${period.interval} period (O1: a monthly plan just ends)`);
      }
      if (interval !== 'ANNUAL') {
        throw new Error(
          interval === 'MONTHLY'
            ? 'refusing: TERMS_CHANGE on a MONTHLY plan is not refunded (O1); the plan ends at the end of the paid month when the customer cancels'
            : `refusing: TERMS_CHANGE needs an ANNUAL period in progress (the subscription is ${status})`,
        );
      }
      const scheduled = sub.cancelsAt !== null && sub.cancelsAt.getTime() > now.getTime() ? sub.cancelledAt : null;
      // N1: period-end records the cancel too on a run that drops a prepaid period in full (step 1 of the two-run flow).
      const recordsCancel = args.endAccess === 'NOW' || args.endAccess === 'MONTH_END' || (args.endAccess === 'PERIOD_END' && paysPrepaidInFull);
      const cancelledAt = scheduled ?? (recordsCancel ? now : null);
      if (!cancelledAt) {
        throw new Error(
          `refusing: TERMS_CHANGE needs a cancel made before version ${material.version} takes effect (${material.effectiveAt.toISOString()}); none is scheduled. ` +
            'While that date is ahead, --end-access now or month-end records the cancel now (period-end on a prepaid period refunded in full).',
        );
      }
      if (cancelledAt.getTime() >= material.effectiveAt.getTime()) {
        throw new Error(
          `refusing: TERMS_CHANGE needs the cancel before version ${material.version} takes effect (${material.effectiveAt.toISOString()}); ` +
            `the cancel is at ${cancelledAt.toISOString()}. The customer has continued on the new terms.`,
        );
      }
      terms = { version: material.version, effectiveAt: material.effectiveAt, cancelledAt };
      // N1: the prepaid period paid back in full must not cut the year in progress: that year is refunded by its own
      // run, which cuts at the month its refund is counted from.
      if (paysPrepaidInFull && inProgress && (args.endAccess === 'NOW' || args.endAccess === 'MONTH_END')) {
        throw new Error(
          `refusing: this run pays prepaid period ${period!.start.toISOString()} back in full; --end-access ${args.endAccess === 'NOW' ? 'now' : 'month-end'} would also cut the year in progress without its refund. ` +
            'Use --end-access period-end here (it schedules the cancel), then refund the year in progress with --payment <its id> --end-access month-end (docs/runbooks/refunds.md).',
        );
      }
    }

    // C1: a refund of unused months must stop them: only month-end (the cut the months are counted from) or now.
    const refundsUnused =
      args.reason === 'TERMS_CHANGE'
        ? !paysPrepaidInFull
        : period?.state === 'IN_PROGRESS' && rule === 'UNUSED_MONTHS' && amountKes !== null && amountKes === defaultKes;
    const monthEnd = (p: { start: Date; end: Date }) => {
      const cut = addCalendarMonths(p.start, unusedWholeMonths(p.start, p.end, now).used);
      return cut.getTime() < p.end.getTime() ? cut : p.end;
    };
    const mustEnd = refundsUnused && inProgress ? { cut: monthEnd(inProgress) } : refundsUnused ? { cut: now } : null;
    if (mustEnd && (args.endAccess === 'PERIOD_END' || args.endAccess === 'NONE')) {
      throw new Error(
        `refusing: this refund pays back unused months (${args.reason === 'TERMS_CHANGE' ? 'TERMS_CHANGE' : 'the default unused-months amount'}), so they must stop: ` +
          `use --end-access month-end (access ends ${mustEnd.cut.toISOString()}, the end of the last started month) or now. ` +
          'To refund and keep access, record a custom goodwill amount (--amount-kes, --note) under another reason.',
      );
    }

    // M1: the add-ons paid within this period are not included; each is refunded by its own --payment. M18 (C3, D-162
    // N5): one already refunded in full, or never applied (PAYMENT_UNAPPLIED), has nothing left to refund here.
    let notIncluded: RefundResult['notIncluded'] = [];
    if (period) {
      const addOns = await db.payment.findMany({
        where: { companyId: company, id: { not: payment.id }, paidAt: { gte: period.start, lt: period.paidEnd }, invoice: { kind: { in: [...ADD_ON_KINDS] } } },
        orderBy: [{ paidAt: 'asc' }, { id: 'asc' }],
        select: { id: true, amountKes: true, paidAt: true, invoice: { select: { number: true, kind: true } }, refunds: { select: { amountKes: true } } },
      });
      const unapplied = await unappliedOf(addOns.map((x) => x.id));
      notIncluded = addOns
        .filter((x) => !unapplied.has(x.id) && x.refunds.reduce((n, r) => n + r.amountKes, 0) < x.amountKes)
        .map((x) => ({ paymentId: x.id, invoiceNumber: x.invoice.number, kind: x.invoice.kind, amountKes: x.amountKes, paidAt: x.paidAt }));
    }

    // 5. The subscription after the refund (only planned in a dry run).
    const before: SubscriptionChange = {
      interval: sub.interval,
      periodStartsAt: sub.periodStartsAt,
      earlierPeriodStarts: sub.earlierPeriodStarts,
      periodEndsAt: sub.periodEndsAt,
      cancelsAt: sub.cancelsAt,
      cancelledAt: sub.cancelledAt,
    };
    let after: SubscriptionChange | null = null;
    let droppedPrepaid = false;
    if (args.endAccess !== undefined) {
      const next: SubscriptionChange = { ...before, earlierPeriodStarts: [...before.earlierPeriodStarts] };
      let left = timeline;
      // A prepaid period not yet started that this refund pays back in full stops counting as paid, in every mode.
      if (period?.state === 'PREPAID' && paysPrepaidInFull) {
        const last = timeline[timeline.length - 1];
        if (!last || last.start.getTime() !== period.start.getTime()) {
          throw new Error(`refusing: a later prepaid period follows the one payment ${payment.id} paid for; refund that later period first (docs/runbooks/refunds.md)`);
        }
        left = timeline.slice(0, -1);
        droppedPrepaid = true;
        next.periodEndsAt = period.start;
        const newLast = left[left.length - 1];
        next.periodStartsAt = newLast?.start ?? null;
        next.earlierPeriodStarts = left.slice(0, -1).map((p) => p.start);
        next.interval = (newLast && periodInterval(newLast.start)) ?? sub.interval;
        if (next.cancelsAt && next.cancelsAt.getTime() > period.start.getTime()) next.cancelsAt = period.start;
      }
      if (args.endAccess === 'NOW' || args.endAccess === 'MONTH_END') {
        const flag = args.endAccess === 'NOW' ? 'now' : 'month-end';
        if (!inProgress) throw new Error(`refusing: --end-access ${flag} needs a paid period in progress (the subscription is ${status}); use none`);
        // I1: a later prepaid period still paid would be wiped without its refund: refund that payment first.
        const later = left.find((p) => p.start.getTime() > now.getTime());
        if (later) {
          const laterInvoice = [...byInvoice.entries()].filter(([, v]) => v.start.getTime() === later.start.getTime()).map(([id]) => id);
          const laterPayments = await db.payment.findMany({ where: { companyId: company, invoiceId: { in: laterInvoice } }, select: { id: true } });
          const skip = await unappliedOf(laterPayments.map((x) => x.id));
          const ids = laterPayments.filter((x) => !skip.has(x.id)).map((x) => x.id);
          throw new Error(
            `refusing: --end-access ${flag} would end a later prepaid period (from ${later.start.toISOString()}) that is paid${ids.length ? ` by payment ${ids.join(', ')}` : ''} and not refunded in full. ` +
              'Refund that payment first (--payment <it>, a prepaid period refunded in full is dropped), then run this one (docs/runbooks/refunds.md).',
          );
        }
        const cut = args.endAccess === 'NOW' ? now : monthEnd(inProgress);
        next.periodEndsAt = cut;
        next.cancelsAt = cut;
        // M18 (B2): the scheduled cancel's own date only while that schedule is live (the TERMS_CHANGE check above reads
        // the same); otherwise this run records the cancel now. A date a renewal left behind is never carried over.
        next.cancelledAt = sub.cancelsAt !== null && sub.cancelsAt.getTime() > now.getTime() ? (sub.cancelledAt ?? now) : now;
        next.periodStartsAt = inProgress.start;
        next.earlierPeriodStarts = [];
        next.interval = periodInterval(inProgress.start) ?? next.interval;
      } else if (args.endAccess === 'PERIOD_END') {
        if (status !== 'ACTIVE' || !next.periodEndsAt) throw new Error(`refusing: --end-access period-end needs paid time left (the subscription is ${status}); use now or none`);
        if (!next.cancelsAt || next.cancelsAt.getTime() <= now.getTime()) {
          next.cancelsAt = next.periodEndsAt;
          next.cancelledAt = now;
        }
      }
      after = next;
    }
    const changed =
      after !== null &&
      (after.interval !== before.interval ||
        !same(after.periodStartsAt, before.periodStartsAt) ||
        !same(after.periodEndsAt, before.periodEndsAt) ||
        !same(after.cancelsAt, before.cancelsAt) ||
        !same(after.cancelledAt, before.cancelledAt) ||
        after.earlierPeriodStarts.map((d) => d.getTime()).join() !== before.earlierPeriodStarts.map((d) => d.getTime()).join());

    const result: RefundResult = {
      companyId: company,
      companyName,
      subscriptionId: sub.id,
      reason: args.reason,
      payment: {
        id: payment.id,
        invoiceId: payment.invoiceId,
        invoiceNumber: invoice.number,
        invoiceKind: invoice.kind,
        method: payment.method,
        provider: payment.provider,
        providerRef: payment.providerRef,
        amountKes: payment.amountKes,
        paidAt: payment.paidAt,
        applied: unappliedReason === null,
        unappliedReason,
      },
      notIncluded,
      mustEnd,
      earlier: earlierRows,
      refundedKes,
      remainingKes,
      period,
      rule,
      defaultKes,
      amountKes,
      custom: args.amountKes !== undefined,
      endAccess: args.endAccess ?? null,
      terms,
      subscription: { before, after, changed, droppedPrepaid },
      executed: false,
      refundId: null,
      voidedInvoices: 0,
    };
    if (!args.execute) return result;

    // 6. Record it.
    if (amountKes === null) {
      throw new Error(`refusing: reason ${args.reason} gives no default amount for this payment (rule ${rule}); give --amount-kes <n> --note <why> (at most KES ${remainingKes})`);
    }
    if (args.expectKes !== amountKes) {
      throw new Error(`refusing: --expect-kes ${args.expectKes} does not match the refund KES ${amountKes}; nothing was changed. Run the dry run again (a month may have started).`);
    }
    if (changed && after) {
      const { count } = await db.subscription.updateMany({
        where: { id: sub.id, periodEndsAt: sub.periodEndsAt, cancelsAt: sub.cancelsAt },
        data: {
          interval: after.interval,
          periodStartsAt: after.periodStartsAt,
          earlierPeriodStarts: after.earlierPeriodStarts,
          periodEndsAt: after.periodEndsAt,
          cancelsAt: after.cancelsAt,
          cancelledAt: after.cancelledAt,
        },
      });
      if (count !== 1) throw new Error('refusing: the subscription changed while this ran; run it again');
    }
    const refund = await db.paymentRefund.create({
      data: {
        companyId: company,
        paymentId: payment.id,
        amountKes,
        reason: args.reason,
        note: customNote ?? null,
        overrideNote: overrideNote ?? null,
        endAccess: args.endAccess!,
        providerRef: args.paystackRef ?? null,
        recordedBy,
        // M18-i: the same clock as the `cancelledAt` this run writes, so `BillingService.undoCancel` can tell the
        // cancel this refund ended access with (`at >= cancelledAt`) from an earlier one. The column default is the
        // database's now(), which a test clock (or a slow run) would put before `cancelledAt`.
        at: now,
      },
      select: { id: true },
    });

    let voided = 0;
    if (changed) {
      // As a cancel does: an open quote priced on the old period must not be paid after the refund.
      const open = await db.invoice.findMany({ where: { companyId: company, status: 'OPEN' }, select: { id: true, number: true, kind: true } });
      for (const inv of open) {
        const done = await db.invoice.updateMany({ where: { id: inv.id, status: 'OPEN' }, data: { status: 'VOID', voidedAt: now } });
        if (done.count !== 1) continue;
        voided++;
        await deps.audit.record({
          action: VOIDED_ACTION,
          entity: 'Invoice',
          entityId: inv.id,
          actorId: null,
          before: { status: 'OPEN' },
          after: { status: 'VOID', number: inv.number, kind: inv.kind, reason: 'REFUNDED' },
        });
      }
    }

    const iso = (d: Date | null) => d?.toISOString() ?? null;
    const subJson = (s: SubscriptionChange) => ({
      interval: s.interval,
      periodStartsAt: iso(s.periodStartsAt),
      earlierPeriodStarts: s.earlierPeriodStarts.map((d) => d.toISOString()),
      periodEndsAt: iso(s.periodEndsAt),
      cancelsAt: iso(s.cancelsAt),
      cancelledAt: iso(s.cancelledAt),
    });
    await deps.audit.record({
      action: REFUND_ACTION,
      entity: 'Subscription',
      entityId: sub.id,
      actorId: null,
      before: subJson(before),
      after: {
        via: 'cli',
        refundId: refund.id,
        paymentId: payment.id,
        reason: args.reason,
        amountKes,
        custom: args.amountKes !== undefined,
        override: overrideNote !== undefined,
        endAccess: args.endAccess!,
        rule,
        droppedPrepaid,
        ...(terms ? { termsVersion: terms.version } : {}),
        ...(args.paystackRef !== undefined ? { paystackRef: args.paystackRef } : {}),
        ...subJson(after ?? before),
      },
    });
    return { ...result, executed: true, refundId: refund.id, voidedInvoices: voided };
  });
}

const day = (d: Date) => d.toISOString().slice(0, 10);
const RULE_TEXT: Record<RefundRule, string> = {
  UNUSED_MONTHS: 'the unused whole months of the paid period (a period not yet started in full)',
  PREPAID_FULL: 'a prepaid period not yet started, in full',
  PREPAID_ONLY: 'none: a prepaid period follows this one; the dispute is the renewal, so refund that payment (--payment)',
  NONE: 'none (no default for this reason or payment; give --amount-kes and --note)',
};
const ACCESS_TEXT: Record<RefundEndAccess, string> = { NOW: 'now', MONTH_END: 'month-end', PERIOD_END: 'period-end', NONE: 'none' };

/** The plan as the operator reads it. */
export function formatRefund(r: RefundResult): string {
  const p = r.payment;
  const s = r.subscription;
  const lines = [
    `Company ${r.companyName} (${r.companyId}), reason ${r.reason}:`,
    `Payment ${p.id}: ${formatInvoiceNumber(p.invoiceNumber)} (${p.invoiceKind}), ${p.method} ${p.provider ?? 'no provider'} ${p.providerRef ?? 'no reference'}, KES ${p.amountKes} paid ${day(p.paidAt)}, ` +
      (p.applied ? 'applied.' : `unapplied (${p.unappliedReason}): it bought no period; refund it with --amount-kes and --note.`),
    r.earlier.length
      ? `Already refunded: KES ${r.refundedKes} (${r.earlier.map((e) => `KES ${e.amountKes} ${e.reason} ${day(e.at)}`).join('; ')}). Left: KES ${r.remainingKes}.`
      : `Already refunded: nothing. Left: KES ${r.remainingKes}.`,
    r.period
      ? `Period ${day(r.period.start)} to ${day(r.period.paidEnd)} (${r.period.interval}, ${r.period.state.toLowerCase().replace('_', ' ')}): ${r.period.unusedMonths} of ${r.period.monthsInPeriod} months unused.`
      : 'Period: none (not a subscription period on record).',
    r.notIncluded.length
      ? `Not included (add-ons paid in this period; refund each with --payment): ${r.notIncluded
          .map((x) => `${x.paymentId} ${formatInvoiceNumber(x.invoiceNumber)} ${x.kind} KES ${x.amountKes} paid ${day(x.paidAt)}`)
          .join('; ')}.`
      : 'Not included: no add-on payments in this period.',
    `Default: ${r.defaultKes === null ? 'no amount' : `KES ${r.defaultKes}`}; rule ${RULE_TEXT[r.rule]}.`,
    r.amountKes === null ? 'Refund: no amount yet. Give --amount-kes <n> --note <why>.' : `Refund: KES ${r.amountKes}${r.custom ? ' (custom amount)' : ''}.`,
    ...(r.terms ? [`Terms: version ${r.terms.version} takes effect ${r.terms.effectiveAt.toISOString()}; the cancel at ${r.terms.cancelledAt.toISOString()} is before it.`] : []),
  ];
  if (r.mustEnd) {
    lines.push(`This refund pays back unused months: access must end, --end-access month-end (ends ${r.mustEnd.cut.toISOString()}) or now.`);
  }
  if (r.endAccess === null) lines.push(r.mustEnd ? 'Access: choose --end-access month-end or now.' : 'Access: choose --end-access now, month-end, period-end or none.');
  else if (!s.changed || !s.after) lines.push(`Access (${ACCESS_TEXT[r.endAccess]}): the subscription does not change.`);
  else {
    const a = s.after;
    lines.push(
      `Access (${ACCESS_TEXT[r.endAccess]}): paid time ends ${a.periodEndsAt?.toISOString() ?? 'never'}` +
        (a.cancelsAt ? `, cancelled from ${a.cancelsAt.toISOString()}` : ', no cancel scheduled') +
        (s.droppedPrepaid ? '; the prepaid period refunded in full no longer counts' : '') +
        '; open invoices are voided.',
    );
  }
  return lines.join('\n');
}

type Parsed = {
  company?: string;
  payment?: string;
  reason?: string;
  amountKes?: string;
  note?: string;
  overrideNote?: string;
  endAccess?: string;
  expectKes?: string;
  paystackRef?: string;
  by?: string;
  execute: boolean;
};
const FLAGS: Record<string, Exclude<keyof Parsed, 'execute'>> = {
  company: 'company',
  payment: 'payment',
  reason: 'reason',
  'amount-kes': 'amountKes',
  note: 'note',
  'override-note': 'overrideNote',
  'end-access': 'endAccess',
  'expect-kes': 'expectKes',
  'paystack-ref': 'paystackRef',
  by: 'by',
};

/** `--flag value` or `--flag=value`; `--execute` alone. An unknown flag is refused. */
export function parseArgs(argv: string[]): Parsed {
  const out: Parsed = { execute: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--execute') {
      out.execute = true;
      continue;
    }
    const m = /^--([a-z-]+)(?:=(.*))?$/s.exec(a);
    const key = m ? FLAGS[m[1]!] : undefined;
    if (!m || !key) throw new Error(`invalid input: unknown argument ${a}`);
    if (m[2] !== undefined) {
      out[key] = m[2];
      continue;
    }
    // M2: a flag needs a value; the next flag is never taken as one (use --flag=value for a value starting with --).
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`invalid input: --${m[1]} needs a value`);
    out[key] = value;
    i++;
  }
  return out;
}

const END_ACCESS_FLAG: Record<string, RefundEndAccess> = { now: 'NOW', 'month-end': 'MONTH_END', 'period-end': 'PERIOD_END', none: 'NONE' };
const USAGE =
  `usage: billing:refund --company <uuid> [--payment <uuid>] --reason ${REFUND_REASONS.join('|')} [--amount-kes <n> --note <why>] ` +
  '[--override-note <why>] [--end-access now|month-end|period-end|none] [--execute --expect-kes <n> [--paystack-ref <ref>] [--by <operator>]]';

/** The command line as `recordRefund` takes it. */
export function toRefundArgs(parsed: Parsed, operator: string): RefundArgs {
  if (!parsed.company || !parsed.reason) throw new Error(USAGE);
  const whole = (flag: string, v: string | undefined) => {
    if (v === undefined) return undefined;
    if (!/^\d+$/.test(v)) throw new Error(`invalid input: ${flag} must be a whole KES amount`);
    return Number(v);
  };
  let endAccess: RefundEndAccess | undefined;
  if (parsed.endAccess !== undefined) {
    endAccess = END_ACCESS_FLAG[parsed.endAccess];
    if (!endAccess) throw new Error('invalid input: --end-access must be now, month-end, period-end or none');
  }
  const amountKes = whole('--amount-kes', parsed.amountKes);
  const expectKes = whole('--expect-kes', parsed.expectKes);
  return {
    company: parsed.company,
    reason: parsed.reason as RefundReason,
    execute: parsed.execute,
    by: parsed.by ?? operator,
    ...(parsed.payment !== undefined ? { payment: parsed.payment } : {}),
    ...(amountKes !== undefined ? { amountKes } : {}),
    ...(parsed.note !== undefined ? { note: parsed.note } : {}),
    ...(parsed.overrideNote !== undefined ? { overrideNote: parsed.overrideNote } : {}),
    ...(endAccess !== undefined ? { endAccess } : {}),
    ...(expectKes !== undefined ? { expectKes } : {}),
    ...(parsed.paystackRef !== undefined ? { paystackRef: parsed.paystackRef } : {}),
  };
}

async function main(): Promise<void> {
  const args = toRefundArgs(parseArgs(process.argv.slice(2)), userInfo().username);
  logToStderr();
  const prisma = new PrismaService();
  try {
    await prisma.onModuleInit(); // connects and runs the boot guard; its log line goes to stderr
    const done = await recordRefund(args, { prisma, audit: new AuditService(prisma) }, new Date());
    if (!done.executed) {
      const kes = done.amountKes === null ? '<n>' : String(done.amountKes);
      console.log(
        `${formatRefund(done)}\nDRY RUN: nothing was changed. Refund KES ${kes} by the payment's channel first, then add ` +
          `${done.endAccess === null ? (done.mustEnd ? '--end-access month-end|now ' : '--end-access now|month-end|period-end|none ') : ''}--execute --expect-kes ${kes} [--paystack-ref <ref>].`,
      );
    } else {
      console.log(
        `${formatRefund(done)}\nRecorded: refund ${done.refundId} (payment_refunds) and audit SUBSCRIPTION_REFUND_RECORDED; ${done.voidedInvoices} open invoice(s) voided. ` +
          'Nothing was paid out by this tool: refund it by the channel the payment came through, if you have not yet. Tell the customer (docs/runbooks/refunds.md).',
      );
    }
  } finally {
    await prisma.close();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    // As privacy-anonymise-user.ts: refusals and usage are plain Errors for the operator; anything else through safeTrace.
    console.error(error instanceof Error && error.constructor === Error ? error.message : safeTrace(error));
    process.exit(1);
  });
}
