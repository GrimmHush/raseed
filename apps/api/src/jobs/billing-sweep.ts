import { Injectable } from '@nestjs/common';
import { DAY_MS, dayInZone } from '@raseed/shared';
import { BillingNoticesService, CAPPED_KINDS, NOTICE_RETRY_MS, SWEEP_RETRIED_KINDS, type CappedKind } from '../billing/billing-notices.service';
import { sentPriceNotices } from '../billing/plan-prices.service';
import { PRICE_NOTICE_MS, exemptFromNotice, raisesPrice, resolvePriceDetailed, sortPriceRows, type PlanPriceRow } from '../billing/pricing';
import { SubscriptionService, type CurrentSubscription } from '../billing/subscription.service';
import { Clock } from '../common/clock';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import type { JobCallState, JobCompanyResult, JobRunner } from './job-runner';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** TRIAL_ENDING is due while the trial ends in (0, 2 days] (O6). */
export const TRIAL_ENDING_MS = 2 * DAY_MS;
/** READ_ONLY is due for this long after the account went read-only, so a day the cap took still gets it the next day. */
export const READ_ONLY_DUE_MS = 3 * DAY_MS;

/** A capped reminder due now: its kind and sent-log key. */
export interface DueReminder {
  kind: CappedKind;
  key: string;
}

/**
 * O6: the capped reminders due for a company at `now`, highest priority first (CAPPED_KINDS). Pure. `today` is the
 * company-zone day, GRACE_DAY's key. The effective status decides, and at most one kind can be due per status:
 * - TRIALING: TRIAL_ENDING while `0 < trialEndsAt − now ≤ 2 d`, keyed by `trialEndsAt`;
 * - ACTIVE: RENEWAL_DUE_7 while `1 d < periodEndsAt − now ≤ 7 d`, RENEWAL_DUE_1 while `0 < … ≤ 1 d`, keyed by `periodEndsAt`;
 *   none while a cancel is scheduled (`cancelsAt` set, M17-q): the company is leaving, not renewing;
 * - GRACE: GRACE_DAY every company-zone day;
 * - READ_ONLY: once, for 3 days after it was entered, keyed by that instant: `graceEndsAt` after a missed renewal, or
 *   `trialEndsAt` after a trial (whose READ_ONLY has no grace end, D-048);
 * - CANCELLED: nothing (a scheduled cancel that took effect resolves CANCELLED, so it never gets GRACE_DAY or READ_ONLY).
 */
export function dueReminders(
  sub: Pick<CurrentSubscription, 'status' | 'trialEndsAt' | 'periodEndsAt' | 'graceEndsAt' | 'cancelsAt'>,
  now: Date,
  today: string,
): DueReminder[] {
  const t = now.getTime();
  const due: DueReminder[] = [];
  switch (sub.status) {
    case 'TRIALING': {
      const left = sub.trialEndsAt ? sub.trialEndsAt.getTime() - t : 0;
      if (sub.trialEndsAt && left > 0 && left <= TRIAL_ENDING_MS) due.push({ kind: 'TRIAL_ENDING', key: sub.trialEndsAt.toISOString() });
      break;
    }
    case 'ACTIVE': {
      if (sub.cancelsAt) break;
      const left = sub.periodEndsAt ? sub.periodEndsAt.getTime() - t : 0;
      if (sub.periodEndsAt && left > 0 && left <= DAY_MS) due.push({ kind: 'RENEWAL_DUE_1', key: sub.periodEndsAt.toISOString() });
      else if (sub.periodEndsAt && left > DAY_MS && left <= 7 * DAY_MS) due.push({ kind: 'RENEWAL_DUE_7', key: sub.periodEndsAt.toISOString() });
      break;
    }
    case 'GRACE':
      due.push({ kind: 'GRACE_DAY', key: today });
      break;
    case 'READ_ONLY': {
      const entered = sub.graceEndsAt ?? sub.trialEndsAt;
      const since = entered ? t - entered.getTime() : -1;
      if (entered && since >= 0 && since < READ_ONLY_DUE_MS) due.push({ kind: 'READ_ONLY', key: entered.toISOString() });
      break;
    }
    case 'CANCELLED':
      break;
  }
  return due.sort((a, b) => CAPPED_KINDS.indexOf(a.kind) - CAPPED_KINDS.indexOf(b.kind));
}

/**
 * O4/A4: the price rows of the company's plan that need a PRICE_CHANGE notice now. Pure. A row needs one when it would
 * RAISE this company's price and has not reached it: judged, as `resolvePriceDetailed` does, against what the company
 * would pay at the row's date WITHOUT it (the older rows, with the notices actually sent), never against the plan's
 * previous row, so a 10k → 12k (unsent) → 11k list notices the 11k row too. Only for a company not `exemptFromNotice`
 * (created before the later of the row's `effectiveFrom` and its trigger-stamped `createdAt`: a later one signed up on
 * the new price; FR-I1: one that signed up while the rise was only scheduled saw the old price, so it is noticed and
 * gets its own 30-day slide; N1: a back-dated row notices every company older than the insert), with no sent notice
 * for it, and not superseded: a row is skipped when a later
 * row takes effect no later than the earliest the notice could let it reach the company (`max(effectiveFrom, now + 30
 * d)`), since it would never price a charge (fix round 1). The rows are every row with
 * `effectiveFrom > now`, plus the plan's current row when only a missing notice keeps it from the company (a sweep that
 * was down past a rise's date: without the notice the rise would never apply).
 */
export function priceRowsToNotice(
  rows: readonly PlanPriceRow[],
  company: { createdAt: Date },
  sent: ReadonlyMap<string, Date>,
  now: Date,
): PlanPriceRow[] {
  const sorted = sortPriceRows(rows);
  const past = sorted.filter((r) => r.effectiveFrom.getTime() <= now.getTime());
  const latestPast = past[past.length - 1] ?? null;
  const applies = resolvePriceDetailed(sorted, now, company, sent)?.row ?? null;
  const out: PlanPriceRow[] = [];
  sorted.forEach((row, i) => {
    const future = row.effectiveFrom.getTime() > now.getTime();
    if (!future && (row !== latestPast || applies?.id === row.id)) return;
    // Superseded before it can price any charge (fix round 1 ruling): a notice sent now reaches the company at
    // max(effectiveFrom, now + 30 d) at the earliest, and a later row in effect by then replaces it. Noticing it would
    // announce a price the company never pays, beside the later row's own notice.
    const earliest = Math.max(row.effectiveFrom.getTime(), now.getTime() + PRICE_NOTICE_MS);
    if (sorted.slice(i + 1).some((later) => later.effectiveFrom.getTime() <= earliest)) return;
    if (sent.has(row.id) || exemptFromNotice(row, company)) return;
    const at = future ? row.effectiveFrom : now;
    const predecessor = resolvePriceDetailed(sorted.slice(0, i), at, company, sent)?.row ?? null;
    if (raisesPrice(row, predecessor)) out.push(row);
  });
  return out;
}

/**
 * `POST /jobs/billing-sweep` (M15, O4, O6, C17, A1, A4, D-125): the billing reminder and price-notice sweep, run by the
 * `backup` cron every 6 hours (docker/ops/backup.sh `run_jobs`).
 *
 * Per company, inside its tenant transaction (`JobsController`, system context, RLS): `SubscriptionService.current()`
 * (which writes the status through, so a company nobody opens still moves to GRACE and READ_ONLY on time, D-048);
 * then it RESERVES, never sends:
 * - at most one capped reminder (`dueReminders`, highest priority first; the partial unique index allows one per
 *   company-zone day, so a later run that day reserves nothing);
 * - a PRICE_CHANGE notice per row `priceRowsToNotice` returns, keyed by the price row id (`planPriceId` set);
 * - and picks up the exempt notices reserved over NOTICE_RETRY_MS ago and still unsent that are still true (a price
 *   row still needing a notice on the current plan; a receipt whose payment exists).
 * Skipped for a CANCELLED company (and its stale price notices), but its stale receipts are still retried. A company
 * with a scheduled cancel (`cancelsAt`) gets its reminders as before but no price notice, new or retried (M18, B1). The emails
 * go out from `afterCommit`, after the transaction committed (`BillingNoticesService.deliver`). Findings are always 0: a failed send is logged and
 * reported to Sentry, never counted against the reconcile heartbeat.
 */
@Injectable()
export class BillingSweepJob implements JobRunner {
  readonly name = 'billing-sweep' as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly subscriptions: SubscriptionService,
    private readonly notices: BillingNoticesService,
  ) {}

  async runCompany(companyId: string, _state: JobCallState): Promise<JobCompanyResult> {
    const db = this.prisma.db;
    const now = this.clock.now();
    const ids: string[] = [];
    const sub = await this.subscriptions.current();
    const company = await db.company.findFirst({ select: { timezone: true, createdAt: true } });
    // The price rows that still need a notice: reserved now when new, and the only PRICE_CHANGE rows a retry may send.
    let toNotice = new Set<string>();
    if (sub && company && sub.status !== 'CANCELLED') {
      const today = dayInZone(now, company.timezone);
      for (const due of dueReminders(sub, now, today)) {
        const id = await this.notices.reserve({ kind: due.kind, key: due.key, capDay: today });
        if (id) {
          ids.push(id);
          break;
        }
      }
      // M18 (audit-carry B1, ruling M18-h): no price notice while a cancel is scheduled, new or retried. It re-arms by
      // itself: a rise applies only once its notice is sent (`resolvePriceDetailed`), so after an undo or a renewal
      // clears `cancelsAt` the next run reserves it (or retries the held row) and the 30 days run from that send.
      if (!sub.cancelsAt) {
        const rows = await db.planPrice.findMany({ where: { planId: sub.planId } });
        const sent = await sentPriceNotices(db, rows.map((r) => r.id));
        const needed = priceRowsToNotice(rows, company, sent, now);
        toNotice = new Set(needed.map((r) => r.id));
        for (const row of needed) {
          const id = await this.notices.reserve({ kind: 'PRICE_CHANGE', key: row.id, capDay: null, planPriceId: row.id });
          if (id) ids.push(id);
        }
      }
    }
    // Exempt notices reserved over NOTICE_RETRY_MS ago and still unsent (fix round 1: only those that can still be
    // built and are still true): a price notice only while its row still needs one on the company's CURRENT plan (not
    // after a plan change, a cancellation, a superseding row, or the row's deletion, which nulls planPriceId); a receipt
    // only while its payment exists. The rest stay unsent and are never selected again.
    const stale = await db.billingNotice.findMany({
      // TERMS_CHANGE, the third exempt kind, is retried by the terms-notice job, never here.
      where: { kind: { in: [...SWEEP_RETRIED_KINDS] }, sentAt: null, reservedAt: { lte: new Date(now.getTime() - NOTICE_RETRY_MS) }, id: { notIn: ids } },
      select: { id: true, kind: true, key: true, planPriceId: true },
      orderBy: { reservedAt: 'asc' },
    });
    const receiptKeys = stale.filter((n) => n.kind === 'PAYMENT_RECEIVED').map((n) => n.key);
    const payments =
      receiptKeys.length === 0
        ? new Set<string>()
        : new Set((await db.payment.findMany({ where: { id: { in: receiptKeys.filter((k) => UUID.test(k)) } }, select: { id: true } })).map((p) => p.id));
    for (const n of stale) {
      if (n.kind === 'PRICE_CHANGE' ? n.planPriceId !== null && toNotice.has(n.planPriceId) : payments.has(n.key)) ids.push(n.id);
    }
    const { requestId } = currentTenant();
    return {
      findings: 0,
      ...(ids.length > 0 ? { afterCommit: async () => void (await this.notices.deliver(companyId, ids, requestId)) } : {}),
    };
  }
}
