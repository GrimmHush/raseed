import {
  ACTIVATION,
  addDays,
  CANCEL_REASONS,
  SIGNUP_SOURCES,
  type SignupSource,
  dayInZone,
  DEFAULT_TIMEZONE,
  zonedDayBounds,
  type BillingIntervalValue,
  type CancelReason,
  type PlatformMetrics,
  type PlatformMetricsWeek,
  type SubscriptionStatusValue,
} from '@raseed/shared';
import { subscriptionAmount, type PlanPrices } from '../billing/pricing';
import { mondayOf } from '../jobs/metrics-rollup';

/**
 * M18 Task 8 (D-172): the arithmetic of `GET /platform/metrics`, pure. `PlatformService.metrics` reads the rows through
 * `PlatformDirectoryService` (raseed_platform: the T7 rollups, `companies`, PAID SUBSCRIPTION `invoices` and
 * `plan_prices`) and hands them here; nothing is recomputed from movements or audit rows. Definitions:
 * `docs/analytics-events.md`.
 */

/** The zone whose Monday names "this week" for the report. Each company's rows keep their own zone's Monday. */
export const METRICS_ANCHOR_ZONE = DEFAULT_TIMEZONE;

/** The statuses whose plan price counts as recurring revenue: paying, or paid and now overdue (GRACE). */
export const MRR_STATUSES: readonly SubscriptionStatusValue[] = ['ACTIVE', 'GRACE'];

export interface MetricsCompany {
  id: string;
  createdAt: Date;
  timezone: string;
  /** M26: the source the owner gave at signup; null or an unknown code counts as UNKNOWN. */
  signupSource: string | null;
}

export interface MetricsMilestone {
  companyId: string;
  activatedAt: Date | null;
  firstMovementAt: Date | null;
}

/** One `company_activity_weeks` row, as the metrics read it. */
export interface MetricsWeekRow {
  companyId: string;
  /** YYYY-MM-DD: the Monday in the company's zone. */
  weekStart: string;
  status: SubscriptionStatusValue | null;
  planId: string | null;
  interval: BillingIntervalValue | null;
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

/** A `plan_prices` row: the KES prices from `effectiveFrom`. */
export interface MetricsPriceRow extends PlanPrices {
  planId: string;
  effectiveFrom: Date;
}

export interface MetricsInput {
  now: Date;
  weeks: number;
  /**
   * `JOBS_SKIP_COMPANY_IDS` (lower-case uuids): left out of every number. Dropped from `companies` and `rows`; milestones
   * and paid ids are read only for the companies kept.
   */
  skip: ReadonlySet<string>;
  companies: readonly MetricsCompany[];
  milestones: readonly MetricsMilestone[];
  /** Companies with a PAID SUBSCRIPTION invoice. */
  paidCompanyIds: ReadonlySet<string>;
  rows: readonly MetricsWeekRow[];
  prices: readonly MetricsPriceRow[];
}

/** The Mondays reported, oldest first, ending with the week in progress in `METRICS_ANCHOR_ZONE`. */
export function reportWeeks(now: Date, weeks: number): string[] {
  const current = mondayOf(dayInZone(now, METRICS_ANCHOR_ZONE));
  return Array.from({ length: weeks }, (_, i) => addDays(current, -7 * (weeks - 1 - i)));
}

/** The first Monday whose rows `computeMetrics` needs: one week before the oldest reported, for the MRR movement. */
export function firstRowWeek(now: Date, weeks: number): string {
  return addDays(reportWeeks(now, weeks)[0]!, -7);
}

/** The LIST price row of `planId` at `at`: the newest with `effectiveFrom <= at`; null when there is none. */
export function listPriceAt(prices: readonly MetricsPriceRow[], planId: string, at: Date): MetricsPriceRow | null {
  let found: MetricsPriceRow | null = null;
  for (const row of prices) {
    if (row.planId !== planId || row.effectiveFrom.getTime() > at.getTime()) continue;
    if (!found || row.effectiveFrom.getTime() > found.effectiveFrom.getTime()) found = row;
  }
  return found;
}

/**
 * A company-week's MRR, whole KES: for an ACTIVE or GRACE row, its plan's list price at `at` plus its extra seats on
 * active projects, as a renewal charges them (`subscriptionAmount`, no extra projects), an annual one divided by 12.
 * 0 for any other status, or a row without a plan or a price.
 */
export function rowMrr(row: Pick<MetricsWeekRow, 'status' | 'planId' | 'interval' | 'extraSeats'>, prices: readonly MetricsPriceRow[], at: Date): number {
  if (!row.status || !MRR_STATUSES.includes(row.status) || !row.planId || !row.interval) return 0;
  const price = listPriceAt(prices, row.planId, at);
  if (!price) return 0;
  const amount = subscriptionAmount(price, row.interval, row.extraSeats, 0);
  return Math.round(row.interval === 'ANNUAL' ? amount / 12 : amount);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const ratio = (part: number, whole: number): number | null => (whole === 0 ? null : part / whole);
const oneDecimal = (n: number) => Math.round(n * 10) / 10;
const HOUR_MS = 3_600_000;

type ReasonCounts = NonNullable<PlatformMetricsWeek['cancelReasons']>;
const emptyReasons = (): ReasonCounts => ({ ...Object.fromEntries(CANCEL_REASONS.map((r) => [r, 0])), NONE: 0 }) as ReasonCounts;

/** Every number of `GET /platform/metrics`, from the rows read. */
export function computeMetrics(input: MetricsInput): PlatformMetrics {
  const { now, skip, prices } = input;
  const kept = <T>(id: (t: T) => string) => (t: T) => !skip.has(id(t).toLowerCase());
  const companies = input.companies.filter(kept((c) => c.id));
  const companyById = new Map(companies.map((c) => [c.id, c]));
  // Milestones and paid ids are only looked up for the kept companies, so they need no filter of their own.
  const milestones = new Map(input.milestones.map((m) => [m.companyId, m]));
  const rows = input.rows.filter(kept((r) => r.companyId));
  const rowsByWeek = new Map<string, Map<string, MetricsWeekRow>>();
  for (const row of rows) {
    const week = rowsByWeek.get(row.weekStart) ?? new Map<string, MetricsWeekRow>();
    week.set(row.companyId, row);
    rowsByWeek.set(row.weekStart, week);
  }
  const signupWeek = (c: MetricsCompany) => mondayOf(dayInZone(c.createdAt, c.timezone));

  const weeks = reportWeeks(now, input.weeks).map((weekStart): PlatformMetricsWeek => {
    // ---- the signup cohort
    const cohort = companies.filter((c) => signupWeek(c) === weekStart);
    const activated = cohort.filter((c) => milestones.get(c.id)?.activatedAt).length;
    const activationPending = cohort.filter(
      (c) => !milestones.get(c.id)?.activatedAt && c.createdAt.getTime() + ACTIVATION.windowHours * HOUR_MS > now.getTime(),
    ).length;
    const paid = cohort.filter((c) => input.paidCompanyIds.has(c.id)).length;
    const hoursToFirst = cohort.flatMap((c) => {
      const first = milestones.get(c.id)?.firstMovementAt;
      return first ? [Math.max(0, first.getTime() - c.createdAt.getTime()) / HOUR_MS] : [];
    });
    const medianHours = median(hoursToFirst);
    const signupsBySource = { SEARCH: 0, SOCIAL: 0, REFERRAL: 0, SALES: 0, OTHER: 0, UNKNOWN: 0 };
    for (const c of cohort) signupsBySource[(SIGNUP_SOURCES as readonly string[]).includes(c.signupSource ?? '') ? (c.signupSource as SignupSource) : 'UNKNOWN'] += 1;
    const cohortPart = {
      weekStart,
      signups: cohort.length,
      signupsBySource,
      activated,
      activationPending,
      activationRate: ratio(activated, cohort.length),
      paid,
      trialToPaidRate: ratio(paid, cohort.length),
      medianHoursToFirstMovement: medianHours === null ? null : oneDecimal(medianHours),
    };

    // ---- the rollup
    const week = [...(rowsByWeek.get(weekStart)?.values() ?? [])];
    if (week.length === 0) {
      return {
        ...cohortPart,
        reportingCompanies: 0,
        activeCompanies: null,
        activeStorekeepers: null,
        movements: null,
        activeProjects: null,
        movementsPerActiveProject: null,
        movementsViaQueue: null,
        viaQueueShare: null,
        syncApplied: null,
        syncRejected: null,
        syncIssueRate: null,
        mrrKes: null,
        newMrrKes: null,
        expansionMrrKes: null,
        contractionMrrKes: null,
        churnedMrrKes: null,
        cancellations: null,
        cancelReasons: null,
        refundedKes: null,
      };
    }
    const sum = (key: 'activeStorekeepers' | 'movements' | 'activeProjects' | 'movementsViaQueue' | 'cancellations' | 'refundedKes' | 'syncApplied' | 'syncRejected') =>
      week.reduce((n, r) => n + r[key], 0);
    const movements = sum('movements');
    const activeProjects = sum('activeProjects');
    const movementsViaQueue = sum('movementsViaQueue');
    const syncApplied = sum('syncApplied');
    const syncRejected = sum('syncRejected');

    // MRR at each week's last instant (or now, for the week in progress), at list price. The week's end is exclusive:
    // a rise effective at the next Monday 00:00 (as billing:set-price writes it) belongs to the next week, never this one.
    const previousStart = addDays(weekStart, -7);
    const priceAt = (monday: string) => new Date(Math.min(zonedDayBounds(addDays(monday, 7), METRICS_ANCHOR_ZONE).start.getTime() - 1, now.getTime()));
    const at = priceAt(weekStart);
    const atBefore = priceAt(previousStart);
    const before = rowsByWeek.get(previousStart);
    const previousWeekFrom = zonedDayBounds(previousStart, METRICS_ANCHOR_ZONE).start.getTime();
    let mrr = 0;
    let added = 0;
    let expansion = 0;
    let contraction = 0;
    let churned = 0;
    for (const row of week) {
      const current = rowMrr(row, prices, at);
      mrr += current;
      const prior = before?.get(row.companyId);
      if (!prior) {
        // No row the week before: a company that signed up since then starts from nothing. For an older company the
        // week before is unknown (before the rollup's first run), so it moves nothing.
        const company = companyById.get(row.companyId);
        if (company && company.createdAt.getTime() >= previousWeekFrom) added += current;
        continue;
      }
      const was = rowMrr(prior, prices, atBefore);
      if (was === 0) added += current;
      else if (current === 0) churned += was;
      else if (current > was) expansion += current - was;
      else contraction += was - current;
    }

    const reasons = emptyReasons();
    for (const row of week) {
      if (row.cancellations === 0) continue;
      const code = (CANCEL_REASONS as readonly string[]).includes(row.cancelReason ?? '') ? (row.cancelReason as CancelReason) : 'NONE';
      reasons[code] += 1;
    }

    return {
      ...cohortPart,
      reportingCompanies: week.length,
      activeCompanies: week.filter((r) => r.movements > 0).length,
      activeStorekeepers: sum('activeStorekeepers'),
      movements,
      activeProjects,
      movementsPerActiveProject: activeProjects === 0 ? null : oneDecimal(movements / activeProjects),
      movementsViaQueue,
      viaQueueShare: ratio(movementsViaQueue, movements),
      syncApplied,
      syncRejected,
      syncIssueRate: ratio(syncRejected, syncApplied + syncRejected),
      mrrKes: mrr,
      newMrrKes: added,
      expansionMrrKes: expansion,
      contractionMrrKes: contraction,
      churnedMrrKes: churned,
      cancellations: sum('cancellations'),
      cancelReasons: reasons,
      refundedKes: sum('refundedKes'),
    };
  });

  return { generatedAt: now.toISOString(), weeks };
}
