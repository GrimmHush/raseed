import { Injectable } from '@nestjs/common';
import { Prisma, type BillingInterval, type SubscriptionStatus } from '@prisma/client';
import { addDays, ACTIVATION, CANCEL_REASONS, dayInZone, resolveSubscription, zonedDayBounds, type CancelReason } from '@raseed/shared';
import { Clock } from '../common/clock';
import { activationMovementWhere, COUNTED_MOVEMENT_SQL, COUNTED_MOVEMENT_WHERE } from '../metrics/activation';
import { PrismaService } from '../prisma/prisma.service';
import type { JobCallState, JobCompanyResult, JobRunner } from './job-runner';

/** The audit actions counted as a report export (`REPORT_EXPORTED`, and the item card's own export). */
export const REPORT_EXPORT_ACTIONS = ['REPORT_EXPORTED', 'ITEM_CARD_EXPORTED'] as const;

/** A week in a company's zone: its Monday (YYYY-MM-DD) and its instants, `[from, to)`. */
export interface ZonedWeek {
  weekStart: string;
  from: Date;
  to: Date;
}

/** The Monday (YYYY-MM-DD) of the week `day` falls in. Calendar arithmetic, zone-free. */
export function mondayOf(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(day, -((weekday + 6) % 7));
}

/** The week starting on Monday `weekStart` in zone `tz` (D-024): from that day's first instant to the next Monday's. */
export function zonedWeek(weekStart: string, tz: string): ZonedWeek {
  return { weekStart, from: zonedDayBounds(weekStart, tz).start, to: zonedDayBounds(addDays(weekStart, 7), tz).start };
}

/** The week in progress at `now` in zone `tz`, and the one before it: the two weeks each run recomputes. */
export function rollupWeeks(now: Date, tz: string): { current: ZonedWeek; previous: ZonedWeek } {
  const monday = mondayOf(dayInZone(now, tz));
  return { current: zonedWeek(monday, tz), previous: zonedWeek(addDays(monday, -7), tz) };
}

/** M18-a: a stored reason code, or null for a row without one (an older client) or with anything else. */
export function cancelReasonCode(value: string | null | undefined): CancelReason | null {
  return value !== null && value !== undefined && (CANCEL_REASONS as readonly string[]).includes(value) ? (value as CancelReason) : null;
}

/** The week's counts, as `weekCounts` reads them. */
export interface WeekCounts {
  activeProjects: number;
  activeUsers: number;
  activeStorekeepers: number;
  movements: number;
  movementsViaQueue: number;
  transfersDispatched: number;
  transfersReceived: number;
  importsCommitted: number;
  reportsExported: number;
  refundedKes: number;
  cancellations: number;
  cancelReason: CancelReason | null;
}

type WeekCountsRow = Omit<WeekCounts, 'cancelReason'> & { cancelReason: string | null };

/** `audit_logs.at`, `movements.createdAt` and the like are `timestamp(3)` holding UTC; a bound instant, read as UTC. */
const utc = (at: Date) => Prisma.sql`(${at.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

/**
 * `POST /jobs/metrics-rollup` (M18 Task 7; owner answers O1, O2 and Q3; rulings M18-a, M18-b and M18-c; D-170): the
 * count-only rollups the platform metrics read, run once a day by the `backup` cron (the 00 UTC run,
 * `docker/ops/backup.sh` `run_jobs`). No third-party tool and no client event: every number comes from rows the
 * company already has.
 *
 * Per company, inside its tenant transaction (`JobsController`: system context, `raseed_app` under RLS;
 * JOBS_SKIP_COMPANY_IDS, the synthetic tenant, passed over), it upserts:
 * - `company_activity_weeks` for the week in progress and the one before it (Monday in the company's zone), so a run
 *   is idempotent and a missed day is caught up. Weeks before the previous one are never backfilled, and a week that
 *   ended before the company's signup is skipped.
 *   - Counts, recomputed every run: counted movements (`COUNTED_MOVEMENT_WHERE`) by server `createdAt`, the projects
 *     and users that recorded them (and of those users, the ones whose current role is STOREKEEPER), the ones that
 *     came through the offline queue (`movementsViaQueue`: a MOVEMENT_CREATED audit row, or for a TRANSFER_IN its
 *     transfer's TRANSFER_RECEIVED row, whose `requestId` is `<request>:<command>`, `sync.service.ts`; a TRANSFER_IN
 *     written after that row is a later part of a short transfer, received online only, D-239), the
 *     TRANSFER_DISPATCHED, TRANSFER_RECEIVED, IMPORT_COMMITTED and report-export audit rows, the refunded KES
 *     (`payment_refunds.at`), and the SUBSCRIPTION_CANCELLED rows (an undo is not subtracted) with the latest row's
 *     reason CODE (M18-a: the note is never read).
 *   - A snapshot, written while the week is in progress and then left alone: the subscription's status resolved at the
 *     job's clock (`resolveSubscription`, because the stored status is written lazily; never `SubscriptionService
 *     .current()`, which writes through), its plan and interval, and the extra seats on active projects. A previous
 *     week first written by this run (no row yet), or whose row has a null status and a null plan (made by the sync
 *     route before any rollup ran: M26, D-197), takes the snapshot at the run's clock. The rollup never writes
 *     `syncApplied` or `syncRejected`: `SyncService.recordOutcomes` owns them.
 * - `company_milestones`: the first project, the first user a manager created (USER_CREATED), the first counted
 *   movement, and `activatedAt`, the `createdAt` of the 10th movement `activationMovementWhere` finds in the 72 hours
 *   after signup. It latches: once set it is never recomputed, so a later role change cannot un-activate a company.
 *
 * Writes nothing else and reads no free text. Findings are always 0 (a company whose run throws is counted by the
 * controller).
 */
@Injectable()
export class MetricsRollupJob implements JobRunner {
  readonly name = 'metrics-rollup' as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  async runCompany(companyId: string, _state: JobCallState): Promise<JobCompanyResult> {
    const db = this.prisma.db;
    const now = this.clock.now();
    const company = await db.company.findFirst({ select: { timezone: true, createdAt: true } });
    if (!company) return { findings: 0 };

    const snapshot = await this.snapshot(now);
    const { current, previous } = rollupWeeks(now, company.timezone);
    for (const week of [previous, current]) {
      // A week that ended before the company existed gets no row: it would carry a snapshot of a week it never had.
      if (week.to.getTime() <= company.createdAt.getTime()) continue;
      const counts = await this.weekCounts(companyId, week);
      const weekStart = new Date(`${week.weekStart}T00:00:00Z`);
      // M26: a row the sync route created has no snapshot yet (null status and plan); this run is the first to see it.
      const existing = await db.companyActivityWeek.findUnique({ where: { companyId_weekStart: { companyId, weekStart } }, select: { status: true, planId: true } });
      const unsnapshotted = !!existing && existing.status === null && existing.planId === null;
      await db.companyActivityWeek.upsert({
        where: { companyId_weekStart: { companyId, weekStart } },
        create: { companyId, weekStart, ...snapshot, ...counts, computedAt: now },
        update: { ...(week === current || unsnapshotted ? snapshot : {}), ...counts, computedAt: now },
      });
    }
    await this.milestones(companyId, company.createdAt);
    return { findings: 0 };
  }

  /** The subscription and seats as they are at `now`: status resolved, plan, interval, extra seats on active projects. */
  private async snapshot(now: Date): Promise<{ status: SubscriptionStatus | null; planId: string | null; interval: BillingInterval | null; extraSeats: number }> {
    const db = this.prisma.db;
    const sub = await db.subscription.findFirst({
      select: { status: true, planId: true, interval: true, trialEndsAt: true, periodEndsAt: true, graceEndsAt: true, cancelsAt: true },
    });
    // The same sum BillingService charges for: extra seats on ACTIVE projects.
    const seats = await db.project.aggregate({ where: { status: 'ACTIVE' }, _sum: { extraSeats: true } });
    return {
      status: sub ? resolveSubscription(sub, now).status : null,
      planId: sub?.planId ?? null,
      interval: sub?.interval ?? null,
      extraSeats: seats._sum.extraSeats ?? 0,
    };
  }

  /** One week's counts, in one statement. `$queryRaw` is not rewritten by the tenancy extension: the company is stated (RLS applies as well). */
  async weekCounts(companyId: string, week: ZonedWeek): Promise<WeekCounts> {
    const from = utc(week.from);
    const to = utc(week.to);
    const audited = (actions: readonly string[]) =>
      Prisma.sql`(SELECT count(*) FROM "audit_logs" a
                   WHERE a."companyId" = ${companyId}::uuid AND a."at" >= ${from} AND a."at" < ${to}
                     AND a."action" IN (${Prisma.join(actions)}))::int`;
    const [row] = await this.prisma.db.$queryRaw<WeekCountsRow[]>`
      WITH counted AS (
        SELECT m."id", m."projectId", m."createdById", m."type", m."transferLineId", m."createdAt"
        FROM "movements" m
        WHERE m."companyId" = ${companyId}::uuid AND m."createdAt" >= ${from} AND m."createdAt" < ${to} AND ${COUNTED_MOVEMENT_SQL}
      )
      SELECT
        (SELECT count(*) FROM counted)::int AS "movements",
        (SELECT count(DISTINCT c."projectId") FROM counted c)::int AS "activeProjects",
        (SELECT count(DISTINCT c."createdById") FROM counted c)::int AS "activeUsers",
        (SELECT count(DISTINCT c."createdById") FROM counted c
           JOIN "users" u ON u."companyId" = ${companyId}::uuid AND u."id" = c."createdById"
          WHERE u."role" = ${ACTIVATION.role}::"Role")::int AS "activeStorekeepers",
        (SELECT count(*) FROM counted c
          WHERE EXISTS (SELECT 1 FROM "audit_logs" a
                         WHERE a."companyId" = ${companyId}::uuid AND a."entity" = 'Movement' AND a."entityId" = c."id"::text
                           AND a."action" = 'MOVEMENT_CREATED' AND a."requestId" LIKE '%:%')
             OR (c."type" = 'TRANSFER_IN' AND EXISTS (
                   SELECT 1 FROM "transfer_lines" tl
                     JOIN "audit_logs" a ON a."companyId" = ${companyId}::uuid AND a."entity" = 'Transfer'
                                        AND a."entityId" = tl."transferId"::text
                    WHERE tl."companyId" = ${companyId}::uuid AND tl."id" = c."transferLineId"
                      AND a."action" = 'TRANSFER_RECEIVED' AND a."requestId" LIKE '%:%'
                      AND c."createdAt" <= a."at")))::int AS "movementsViaQueue",
        ${audited(['TRANSFER_DISPATCHED'])} AS "transfersDispatched",
        ${audited(['TRANSFER_RECEIVED'])} AS "transfersReceived",
        ${audited(['IMPORT_COMMITTED'])} AS "importsCommitted",
        ${audited(REPORT_EXPORT_ACTIONS)} AS "reportsExported",
        (SELECT COALESCE(sum(r."amountKes"), 0) FROM "payment_refunds" r
          WHERE r."companyId" = ${companyId}::uuid
            AND r."at" >= ${week.from.toISOString()}::timestamptz AND r."at" < ${week.to.toISOString()}::timestamptz)::int AS "refundedKes",
        ${audited(['SUBSCRIPTION_CANCELLED'])} AS "cancellations",
        (SELECT a."after"->>'reason' FROM "audit_logs" a
          WHERE a."companyId" = ${companyId}::uuid AND a."at" >= ${from} AND a."at" < ${to} AND a."action" = 'SUBSCRIPTION_CANCELLED'
          ORDER BY a."at" DESC, a."id" DESC LIMIT 1) AS "cancelReason"`;
    if (!row) throw new Error('metrics-rollup: the week query answered no row');
    return { ...row, cancelReason: cancelReasonCode(row.cancelReason) };
  }

  /** The milestone row: firsts recomputed, `activatedAt` latched (M18-b). */
  private async milestones(companyId: string, companyCreatedAt: Date): Promise<void> {
    const db = this.prisma.db;
    const existing = await db.companyMilestone.findFirst({ select: { activatedAt: true } });
    // One after another: the queries share the company's one transaction connection.
    const project = await db.project.aggregate({ _min: { createdAt: true } });
    const user = await db.auditLog.aggregate({ where: { action: 'USER_CREATED' }, _min: { at: true } });
    const movement = await db.movement.aggregate({ where: COUNTED_MOVEMENT_WHERE, _min: { createdAt: true } });
    const activatedAt =
      existing?.activatedAt ??
      (
        await db.movement.findFirst({
          where: activationMovementWhere(companyCreatedAt, { windowed: true }),
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          skip: ACTIVATION.movements - 1,
          select: { createdAt: true },
        })
      )?.createdAt ??
      null;
    const firsts = {
      firstProjectAt: project._min.createdAt,
      firstUserCreatedAt: user._min.at,
      firstMovementAt: movement._min.createdAt,
    };
    await db.companyMilestone.upsert({
      where: { companyId },
      create: { companyId, ...firsts, activatedAt },
      update: { ...firsts, ...(existing?.activatedAt ? {} : { activatedAt }) },
    });
  }
}
