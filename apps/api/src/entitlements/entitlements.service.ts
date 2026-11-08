import { HttpStatus, Injectable } from '@nestjs/common';
import { ERROR_CODES, ProjectStatus } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';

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
    if (max === null) return;
    if (used >= max) {
      throw DomainException.conflict(ERROR_CODES.PLAN_PROJECT_LIMIT, { used, max, upgrade: true });
    }
  }

  /**
   * Locks the company row, then refuses an unknown project (NOT_FOUND), an ARCHIVED
   * project (PROJECT_ARCHIVED: HANDOVER section 5.6 makes it read-only, and a new
   * seat is a write into it) and a full one (SEAT_LIMIT). The archived check lives
   * here so every caller inherits it. Status is read after the lock.
   */
  async assertCanAddSeat(projectId: string): Promise<void> {
    await this.lockCompany();
    const project = await this.prisma.db.project.findFirst({ where: { id: projectId }, select: { status: true } });
    if (!project) throw DomainException.notFound('project');
    if (project.status === ProjectStatus.ARCHIVED) {
      throw DomainException.conflict(ERROR_CODES.PROJECT_ARCHIVED, { projectId });
    }
    const { used, total } = await this.seatUsage(projectId);
    if (used >= total) {
      throw DomainException.conflict(ERROR_CODES.SEAT_LIMIT, { projectId, used, total });
    }
  }

  /**
   * Locks the company row, then refuses an `extraSeats` value that would leave the
   * project with more active users than seats (HANDOVER section 5: a reduction must
   * fit current usage, as a downgrade must). Throws SEAT_LIMIT with the same
   * details as assertCanAddSeat.
   *
   * Whether the value is a reduction is decided HERE, from the project's extraSeats
   * read after the lock, never from a read the caller took earlier: a concurrent
   * PATCH can change it in between. A raise or a no-op returns before the count.
   */
  async assertExtraSeatsFit(projectId: string, extraSeats: number): Promise<void> {
    await this.lockCompany();
    const project = await this.prisma.db.project.findFirst({
      where: { id: projectId },
      select: { extraSeats: true },
    });
    if (!project) throw DomainException.notFound('project');
    if (extraSeats >= project.extraSeats) return;

    const { seatsPerProject } = await this.plan();
    const used = await this.prisma.db.user.count({ where: { homeProjectId: projectId, active: true } });
    const total = seatsPerProject + extraSeats;
    if (used > total) {
      throw DomainException.conflict(ERROR_CODES.SEAT_LIMIT, { projectId, used, total });
    }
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
  async projectUsage(): Promise<{ used: number; max: number | null }> {
    const { maxProjects } = await this.plan();
    // Archived projects free their slot (HANDOVER section 5.5).
    const used = await this.prisma.db.project.count({ where: { status: 'ACTIVE' } });
    return { used, max: maxProjects };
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

  private async plan(): Promise<{ maxProjects: number | null; seatsPerProject: number }> {
    const subscription = await this.prisma.db.subscription.findFirst({
      select: { plan: { select: { maxProjects: true, seatsPerProject: true } } },
    });
    // Every company gets a subscription at signup; absence is a data fault, not a limit.
    if (!subscription) throw new DomainException(ERROR_CODES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR);
    return subscription.plan;
  }
}
