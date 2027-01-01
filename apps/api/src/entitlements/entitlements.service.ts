import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODES, ProjectStatus } from '@raseed/shared';
import { waitingHoldings } from '../billing/paddle-next';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';

/** D-051: the PLAN_DOWNGRADE_BLOCKED details, and whether usage fits. */
export interface DowngradeFit {
  fits: boolean;
  details: {
    activeProjects: number;
    maxProjects: number | null;
    projects: { id: string; name: string }[];
    seatOverflows: { projectId: string; used: number; total: number }[];
  };
}

/**
 * Plan limits (HANDOVER section 5). Limits and seat counts are read from the
 * Plan and Project rows, never from constants: prices and limits live in the
 * database, and SEATS_PER_PROJECT exists only to seed it.
 *
 * Both assert* methods run inside the caller's request transaction (the one
 * runInTenant opened), so the company row lock they take is held until that
 * request commits or rolls back. Callers must insert the project or user in
 * the same request, after the assertion; the lock is what makes
 * check-then-insert safe.
 */
@Injectable()
export class EntitlementsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Locks the company row, counts ACTIVE projects, throws PLAN_PROJECT_LIMIT. */
  async assertCanAddProject(): Promise<void> {
    await this.lockCompany();
    const { used, max } = await this.projectUsage();
    // Explicit null branch. Null means unlimited, and `used >= null` is NOT
    // safe: null coerces to 0, so it is true for every used >= 0 and would
    // reject every project on an unlimited plan.
    if (max !== null && used >= max) {
      throw DomainException.conflict(ERROR_CODES.PLAN_PROJECT_LIMIT, { used, max, upgrade: true });
    }
    const next = await this.nextLimits();
    if (typeof next?.projects === 'number' && used >= next.projects) throw DomainException.conflict(ERROR_CODES.NEXT_PAYMENT_LIMIT, { used, max: next.projects });
  }

  /**
   * Locks the company row, then refuses an unknown project (NOT_FOUND), an ARCHIVED
   * project (PROJECT_ARCHIVED: HANDOVER section 5.6 makes it read-only, and a new
   * seat is a write into it) and a full one (SEAT_LIMIT). The archived check lives
   * here so every caller inherits it. Status is read after the lock.
   */
  async assertCanAddSeat(projectId: string): Promise<void> {
    await this.lockCompany();
    const project = await this.prisma.db.project.findFirst({ where: { id: projectId }, select: { status: true, extraSeats: true } });
    if (!project) throw DomainException.notFound('project');
    if (project.status === ProjectStatus.ARCHIVED) {
      throw DomainException.conflict(ERROR_CODES.PROJECT_ARCHIVED, { projectId });
    }
    const { used, total } = await this.seatUsage(projectId);
    if (used >= total) {
      throw DomainException.conflict(ERROR_CODES.SEAT_LIMIT, { projectId, used, total });
    }
    const next = await this.nextLimits();
    if (next && used >= next.seats(projectId, project.extraSeats)) {
      throw DomainException.conflict(ERROR_CODES.NEXT_PAYMENT_LIMIT, { projectId, used, total: next.seats(projectId, project.extraSeats) });
    }
  }

  /**
   * D-238: refuses to bring an archived project back with more active people than it would have seats (SEAT_LIMIT), today
   * or from the next payment (NEXT_PAYMENT_LIMIT). `extraSeats` is what the project comes back with, which may be less
   * than its row holds. Takes the company lock, as every seat check does.
   */
  async assertCanRestoreSeats(projectId: string, extraSeats: number): Promise<void> {
    await this.lockCompany();
    const { seatsPerProject } = await this.plan();
    const used = await this.prisma.db.user.count({ where: { homeProjectId: projectId, active: true } });
    const total = seatsPerProject + extraSeats;
    if (used > total) throw DomainException.conflict(ERROR_CODES.SEAT_LIMIT, { projectId, used, total });
    const next = (await this.nextLimits())?.seats(projectId, extraSeats);
    if (next !== undefined && used > next) throw DomainException.conflict(ERROR_CODES.NEXT_PAYMENT_LIMIT, { projectId, used, total: next });
  }

  /**
   * D-229: what will still fit once the next payment has made the plan smaller; null when it changes no limit. Taking on
   * more than that is refused, or the smaller plan would start over its limits. It holds while a cancel is scheduled too:
   * undoing the cancel brings the smaller plan back.
   */
  private async nextLimits(): Promise<{ projects: number | null; seats: (projectId: string, own: number) => number } | null> {
    const waiting = await waitingHoldings(this.prisma.db);
    if (waiting.length === 0) return null;
    const plans = await this.prisma.db.plan.findMany({ where: { id: { in: waiting.map((w) => w.planId) } }, select: { id: true, maxProjects: true, seatsPerProject: true } });
    const limits = waiting.flatMap((w) => plans.filter((p) => p.id === w.planId).map((plan) => ({ ...w, plan })));
    const projects = Math.min(...limits.map(({ plan, extraProjects }) => (plan.maxProjects === null ? Infinity : plan.maxProjects + extraProjects)));
    return {
      projects: Number.isFinite(projects) ? projects : null,
      seats: (projectId, own) => Math.min(...limits.map(({ plan, seats }) => plan.seatsPerProject + (seats[projectId] ?? own))),
    };
  }

  /**
   * Locks the company row, then refuses an `extraSeats` value that would leave the
   * project with more active users than seats (HANDOVER section 5: a reduction must
   * fit current usage, as a downgrade must). Throws EXTRA_SEATS_IN_USE with the same
   * details as assertCanAddSeat.
   *
   * Whether the value is a reduction is decided HERE, from the project's extraSeats
   * read after the lock, never from a read the caller took earlier: a concurrent
   * PATCH can change it in between. A raise or a no-op returns before the count.
   *
   * Returns the value read under the lock, so the caller can tell a raise (refused outside the
   * trial, D-050) from a reduction without a second, possibly stale, read.
   */
  async assertExtraSeatsFit(projectId: string, extraSeats: number): Promise<{ previous: number }> {
    await this.lockCompany();
    const project = await this.prisma.db.project.findFirst({
      where: { id: projectId },
      select: { extraSeats: true },
    });
    if (!project) throw DomainException.notFound('project');
    const previous = project.extraSeats;
    if (extraSeats >= previous) return { previous };

    const { seatsPerProject } = await this.plan();
    const used = await this.prisma.db.user.count({ where: { homeProjectId: projectId, active: true } });
    const total = seatsPerProject + extraSeats;
    if (used > total) {
      throw DomainException.conflict(ERROR_CODES.EXTRA_SEATS_IN_USE, { projectId, used, total });
    }
    return { previous };
  }

  /**
   * D-051: whether the company's current usage fits another plan's limits. Fits when the ACTIVE
   * projects are within `maxProjects + extraProjects` (null: unlimited) and every ACTIVE project's active users are
   * within `seatsPerProject + extraSeats`. When the projects do not fit, `projects` lists every ACTIVE
   * project (oldest first) for the "archive these first" prompt; otherwise it is empty.
   *
   * `extras` (D-229): the add-ons it is judged with, when they are not today's.
   *
   * Takes the company lock, so the answer holds until the caller's transaction ends.
   */
  async downgradeFit(plan: { maxProjects: number | null; seatsPerProject: number }, extras?: { extraProjects: number; seats: Readonly<Record<string, number>> }): Promise<DowngradeFit> {
    await this.lockCompany();
    const db = this.prisma.db;
    // R5: purchased extra projects carry across plan changes, so the target limit includes them.
    const extraProjects = extras?.extraProjects ?? (await this.plan()).extraProjects;
    const maxProjects = plan.maxProjects === null ? null : plan.maxProjects + extraProjects;
    const active = await db.project.findMany({
      where: { status: ProjectStatus.ACTIVE },
      select: { id: true, name: true, extraSeats: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const counts = await db.user.groupBy({
      by: ['homeProjectId'],
      where: { active: true, homeProjectId: { in: active.map((p) => p.id) } },
      _count: { _all: true },
    });
    const usedBy = new Map(counts.map((c) => [c.homeProjectId, c._count._all]));
    const seatOverflows = active
      .map((p) => ({ projectId: p.id, used: usedBy.get(p.id) ?? 0, total: plan.seatsPerProject + (extras?.seats[p.id] ?? p.extraSeats) }))
      .filter((s) => s.used > s.total);
    const tooMany = maxProjects !== null && active.length > maxProjects;
    return {
      fits: !tooMany && seatOverflows.length === 0,
      details: {
        activeProjects: active.length,
        maxProjects,
        projects: tooMany ? active.map((p) => ({ id: p.id, name: p.name })) : [],
        seatOverflows,
      },
    };
  }

  /** For the UI's "2 of 3 used" counter (HANDOVER section 8.13). Takes no lock. */
  async seatUsage(projectId: string): Promise<{ used: number; total: number }> {
    const db = this.prisma.db;
    const project = await db.project.findFirst({ where: { id: projectId }, select: { extraSeats: true } });
    if (!project) throw DomainException.notFound('project');
    const { seatsPerProject } = await this.plan();
    // Deactivated users free their seat (HANDOVER section 5.5).
    const used = await db.user.count({ where: { homeProjectId: projectId, active: true } });
    return { used, total: seatsPerProject + project.extraSeats };
  }

  /** For the UI's "Add project" disabled state. Takes no lock. `max: null` means unlimited. */
  async projectUsage(): Promise<{ used: number; max: number | null; extraProjects: number }> {
    const { maxProjects, extraProjects } = await this.plan();
    // Archived projects free their slot (HANDOVER section 5.5).
    const used = await this.prisma.db.project.count({ where: { status: 'ACTIVE' } });
    return { used, max: maxProjects === null ? null : maxProjects + extraProjects, extraProjects };
  }

  /**
   * SELECT ... FOR NO KEY UPDATE on the company row. This conflicts with itself
   * and with FOR UPDATE, so two checks still serialise, but it does NOT conflict
   * with the FOR KEY SHARE that every composite foreign-key insert into
   * `companies` takes. FOR UPDATE would block essentially every other write for
   * the tenant while held, and turn an insert-before-assert ordering mistake
   * into a deadlock.
   *
   * `$queryRaw` is NOT rewritten by
   * the tenancy extension, so the id is interpolated explicitly (as a bound
   * parameter, never concatenated). RLS still applies to the statement: a
   * forged or unknown company id selects zero rows and locks nothing, so
   * anything other than exactly one row is refused. A missing lock must never
   * read as a taken one.
   *
   * Public so a caller that must READ state and then decide (user updates) can take
   * the lock first and read after it, instead of deciding from a pre-lock read.
   * Re-taking it within the same transaction is a no-op.
   */
  async lockCompany(): Promise<void> {
    const { companyId } = currentTenant();
    const rows = await this.prisma.db.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "companies" WHERE "id" = ${companyId}::uuid FOR NO KEY UPDATE`;
    if (rows.length !== 1) {
      throw new DomainException(ERROR_CODES.TENANT_CONTEXT_MISSING, HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  /** The plan's limits and the subscription's purchased extra projects, in one query. */
  private async plan(): Promise<{ maxProjects: number | null; seatsPerProject: number; extraProjects: number }> {
    const subscription = await this.prisma.db.subscription.findFirst({
      select: { extraProjects: true, plan: { select: { maxProjects: true, seatsPerProject: true } } },
    });
    // Every company gets a subscription at signup; absence is a data fault, not a limit.
    if (!subscription) throw new DomainException(ERROR_CODES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR);
    return { ...subscription.plan, extraProjects: subscription.extraProjects };
  }
}
