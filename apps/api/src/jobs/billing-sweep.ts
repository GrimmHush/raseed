import { Injectable } from '@nestjs/common';
import { DAY_MS, dayInZone } from '@raseed/shared';
import { BillingNoticesService, CAPPED_KINDS, EXEMPT_KINDS, NOTICE_RETRY_MS, sentPriceNotices, type CappedKind } from '../billing/billing-notices.service';
import { raisesPrice, resolvePriceDetailed, sortPriceRows, type PlanPriceRow } from '../billing/pricing';
import { SubscriptionService, type CurrentSubscription } from '../billing/subscription.service';
import { Clock } from '../common/clock';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import type { JobCallState, JobCompanyResult, JobRunner } from './job-runner';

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
 * - GRACE: GRACE_DAY every company-zone day;
 * - READ_ONLY: once, for 3 days after it was entered, keyed by that instant: `graceEndsAt` after a missed renewal, or
 *   `trialEndsAt` after a trial (whose READ_ONLY has no grace end, D-048);
 * - CANCELLED: nothing.
 */
export function dueReminders(sub: Pick<CurrentSubscription, 'status' | 'trialEndsAt' | 'periodEndsAt' | 'graceEndsAt'>, now: Date, today: string): DueReminder[] {
  const t = now.getTime();
  const due: DueReminder[] = [];
  switch (sub.status) {
    case 'TRIALING': {
      const left = sub.trialEndsAt ? sub.trialEndsAt.getTime() - t : 0;
      if (sub.trialEndsAt && left > 0 && left <= TRIAL_ENDING_MS) due.push({ kind: 'TRIAL_ENDING', key: sub.trialEndsAt.toISOString() });
      break;
    }
    case 'ACTIVE': {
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
 * previous row, so a 10k → 12k (unsent) → 11k list notices the 11k row too. Only for a company created before the row
 * (a later one signed up on the new list) and with no sent notice for it. The rows are every row with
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
    if (sent.has(row.id) || company.createdAt.getTime() >= row.createdAt.getTime()) return;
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
 * - and picks up every exempt notice (price notice, receipt) reserved over NOTICE_RETRY_MS ago and still unsent.
 * Skipped for a CANCELLED company, but its stale receipts are still retried. The emails go out from `afterCommit`,
 * after the transaction committed (`BillingNoticesService.deliver`). Findings are always 0: a failed send is logged and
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
    if (sub && company && sub.status !== 'CANCELLED') {
      const today = dayInZone(now, company.timezone);
      for (const due of dueReminders(sub, now, today)) {
        const id = await this.notices.reserve({ kind: due.kind, key: due.key, capDay: today });
        if (id) {
          ids.push(id);
          break;
        }
      }
      const rows = await db.planPrice.findMany({ where: { planId: sub.planId } });
      const sent = await sentPriceNotices(db, rows.map((r) => r.id));
      for (const row of priceRowsToNotice(rows, company, sent, now)) {
        const id = await this.notices.reserve({ kind: 'PRICE_CHANGE', key: row.id, capDay: null, planPriceId: row.id });
        if (id) ids.push(id);
      }
    }
    const stale = await db.billingNotice.findMany({
      where: { kind: { in: [...EXEMPT_KINDS] }, sentAt: null, reservedAt: { lte: new Date(now.getTime() - NOTICE_RETRY_MS) }, id: { notIn: ids } },
      select: { id: true },
      orderBy: { reservedAt: 'asc' },
    });
    ids.push(...stale.map((s) => s.id));
    const { requestId } = currentTenant();
    return {
      findings: 0,
      ...(ids.length > 0 ? { afterCommit: async () => void (await this.notices.deliver(companyId, ids, requestId)) } : {}),
    };
  }
}
