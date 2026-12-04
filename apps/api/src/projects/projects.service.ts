import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  COMPANY_WIDE_ROLES,
  ERROR_CODES,
  InvoiceKind,
  ProjectStatus,
  Role,
  TransferStatus,
  type CreateProjectInput,
  type UpdateProjectInput,
} from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { BillingService } from '../billing/billing.service';
import { SubscriptionService } from '../billing/subscription.service';
import { DomainException } from '../common/errors/domain.exception';
import { EntitlementsService } from '../entitlements/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant, requireUserId } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';
import { ProjectAccessService } from './project-access.service';

const PROJECT_SELECT = {
  id: true,
  name: true,
  status: true,
  extraSeats: true,
  storekeeperCanEnterPrices: true,
  requireApprovalOverPlan: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ProjectSelect;

/** Settings a STORES_MANAGER may toggle (HANDOVER section 4); the name and seats are MANAGEMENT's. */
const STORES_MANAGER_FIELDS: readonly (keyof UpdateProjectInput)[] = [
  'storekeeperCanEnterPrices',
  'requireApprovalOverPlan',
];

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly entitlements: EntitlementsService,
    private readonly audit: AuditService,
    private readonly subscriptions: SubscriptionService,
    private readonly billing: BillingService,
  ) {}

  async list() {
    const { projectId } = this.access.scopeFilter();
    const projects = await this.prisma.db.project.findMany({
      where: projectId ? { id: projectId } : {},
      select: PROJECT_SELECT,
      orderBy: { createdAt: 'asc' },
    });
    // Feeds the "Add project" button state only. It takes no lock and must never
    // decide whether a write proceeds; create() asserts under the lock instead.
    // Company-wide roles only: the plan limit and project count are beyond a
    // STOREKEEPER's or ACCOUNTANT's scope (HANDOVER section 4).
    const role = currentTenant().role;
    if (role === null || !COMPANY_WIDE_ROLES.includes(role)) return { projects };
    return { projects, usage: await this.entitlements.projectUsage() };
  }

  async get(id: string) {
    await this.access.assertCanAccess(id);
    return this.find(id);
  }

  async create(input: CreateProjectInput) {
    // Assert BEFORE inserting: the assertion takes the company row lock, and
    // inserting first would turn an ordering mistake into a deadlock.
    await this.entitlements.assertCanAddProject();

    let project;
    try {
      project = await this.prisma.db.project.create({
        data: tenantCreate<Prisma.ProjectUncheckedCreateInput>({ name: input.name }),
        select: PROJECT_SELECT,
      });
    } catch (error) {
      throw this.translateUniqueViolation(error);
    }
    await this.audit.record({
      action: 'PROJECT_CREATED',
      entity: 'Project',
      entityId: project.id,
      after: { name: project.name },
    });

    // Q1: signup leaves the founder with no home project because none exists yet.
    // Left null, every BASIC company would get a free fourth seat. The check is part
    // of the write, not a decision made from the token's claim: that claim was read
    // before the company lock, so two concurrent creations can both see null. Only
    // the statement that actually moved the user may audit the move.
    const actorId = requireUserId();
    const assigned = await this.prisma.db.user.updateMany({
      where: { id: actorId, homeProjectId: null },
      data: { homeProjectId: project.id },
    });
    if (assigned.count === 1) {
      await this.audit.record({
        action: 'USER_HOME_PROJECT_ASSIGNED',
        entity: 'User',
        entityId: actorId,
        before: { homeProjectId: null },
        after: { homeProjectId: project.id },
      });
    }
    return project;
  }

  async update(id: string, input: UpdateProjectInput) {
    const keys = (Object.keys(input) as (keyof UpdateProjectInput)[]).filter((k) => input[k] !== undefined);
    // The route admits STORES_MANAGER for the two settings only; anything else is MANAGEMENT's.
    if (
      currentTenant().role !== Role.MANAGEMENT &&
      keys.some((key) => !STORES_MANAGER_FIELDS.includes(key))
    ) {
      throw DomainException.forbidden();
    }
    // ARCHIVED never reverts, so this early read cannot go stale in a way that matters.
    const current = await this.find(id);
    if (current.status === ProjectStatus.ARCHIVED) {
      throw DomainException.conflict(ERROR_CODES.PROJECT_ARCHIVED, { projectId: id });
    }
    // Whenever extraSeats is in the payload, the assertion takes the company lock and
    // decides under it whether this is a reduction that must fit current usage. Taking
    // the lock for a raise too is the price of never deciding from a pre-lock read.
    // Everything compared or audited below is read after it.
    const { extraSeats } = input;
    if (extraSeats !== undefined) {
      // Lock order (BillingService.applyPayment): the subscription row before the company lock. The
      // read-only gate has already resolved it for this write route; resolving again here keeps a
      // boundary crossed since then from being written through while the company lock is held.
      await this.subscriptions.current();
      const { previous } = await this.entitlements.assertExtraSeatsFit(id, extraSeats);
      // D-050: outside the trial a raise is bought (POST /billing/extra-seats), not edited. Decided
      // from the value read under the lock, and from the effective status, not the stored one.
      if (extraSeats > previous) {
        const status = (await this.subscriptions.current())?.status ?? 'READ_ONLY';
        if (status !== 'TRIALING') {
          throw DomainException.conflict(ERROR_CODES.EXTRA_SEATS_PAYMENT_REQUIRED, { projectId: id, status });
        }
      }
    }
    const before = extraSeats !== undefined ? await this.find(id) : current;

    const data: Record<string, unknown> = {};
    const previous: Record<string, unknown> = {};
    for (const key of keys) {
      if (input[key] === before[key]) continue;
      data[key] = input[key];
      previous[key] = before[key];
    }
    if (Object.keys(data).length === 0) return before;

    let after;
    try {
      after = await this.prisma.db.project.update({
        where: { id },
        data: data as Prisma.ProjectUpdateInput,
        select: PROJECT_SELECT,
      });
    } catch (error) {
      throw this.translateUniqueViolation(error);
    }
    await this.audit.record({
      action: 'PROJECT_UPDATED',
      entity: 'Project',
      entityId: id,
      before: previous as Prisma.InputJsonObject,
      after: data as Prisma.InputJsonObject,
    });
    // A3: an open SUBSCRIPTION quote priced the old seat count. Void it so the next checkout prices
    // the new one, instead of a payment meeting PRICE_CHANGED (a raise) or overpaying (a reduction).
    if ('extraSeats' in data) {
      await this.billing.voidOpenInvoices({ kinds: [InvoiceKind.SUBSCRIPTION], reason: 'EXTRA_SEATS_CHANGED' });
    }
    return after;
  }

  /** Archives, never deletes (HANDOVER section 5.5/5.6): the slot frees, the data stays read-only. */
  async archive(id: string) {
    await this.find(id);
    // The company lock first, then the project row: the order every billing path takes (an extra-seat
    // payment updates the project under the company lock), so the two can never deadlock.
    await this.entitlements.lockCompany();
    // FOR UPDATE, not the FOR NO KEY UPDATE the status UPDATE would take: it is the mode that
    // conflicts with the FOR KEY SHARE a transfer dispatch takes on both its projects, so a
    // dispatch in flight finishes before the count below runs (and is counted), and a dispatch
    // that starts now waits and then reads the project as archived. Everything decided on is
    // read after it.
    const { companyId } = currentTenant();
    await this.prisma.db.$queryRaw`
      SELECT "id" FROM "projects" WHERE "companyId" = ${companyId}::uuid AND "id" = ${id}::uuid FOR UPDATE`;
    const before = await this.find(id);
    if (before.status === ProjectStatus.ARCHIVED) {
      throw DomainException.conflict(ERROR_CODES.PROJECT_ARCHIVED, { projectId: id });
    }
    // D-022: goods in transit would be stranded -- neither side could receive or cancel them.
    const inTransit = await this.prisma.db.transfer.count({
      where: { status: TransferStatus.DISPATCHED, OR: [{ fromProjectId: id }, { toProjectId: id }] },
    });
    if (inTransit > 0) {
      throw DomainException.conflict(ERROR_CODES.PROJECT_HAS_TRANSFERS_IN_TRANSIT, { projectId: id, transfers: inTransit });
    }
    const after = await this.prisma.db.project.update({
      where: { id },
      data: { status: ProjectStatus.ARCHIVED },
      select: PROJECT_SELECT,
    });
    await this.audit.record({
      action: 'PROJECT_ARCHIVED',
      entity: 'Project',
      entityId: id,
      before: { status: before.status },
      after: { status: after.status },
    });
    // A3: the open SUBSCRIPTION quote counted this project's extra seats, and seats for it can no longer apply.
    await this.billing.voidOpenInvoices({ kinds: [InvoiceKind.SUBSCRIPTION], reason: 'PROJECT_ARCHIVED' });
    await this.billing.voidOpenInvoices({ kinds: [InvoiceKind.EXTRA_SEAT], reason: 'PROJECT_ARCHIVED', projectId: id });
    return after;
  }

  private async find(id: string) {
    // RLS and the tenancy filter hide other companies' rows, so a foreign id is
    // NOT_FOUND here. A 403 would confirm the id exists in some other tenant.
    const project = await this.prisma.db.project.findFirst({ where: { id }, select: PROJECT_SELECT });
    if (!project) throw DomainException.notFound('project');
    return project;
  }

  /**
   * The only unique constraint a project write can trip is (companyId, name), so
   * the code comes from the input, not from meta.target: Postgres withholds the
   * violation DETAIL from RLS-subject roles, so Prisma reports target as null
   * (docs/DECISIONS.md D-004).
   */
  private translateUniqueViolation(error: unknown): unknown {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return DomainException.conflict(ERROR_CODES.PROJECT_NAME_TAKEN);
    }
    return error;
  }
}
