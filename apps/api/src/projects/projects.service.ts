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
import { changesAtRenewal, lowerWaiting } from '../billing/paddle-next';
import { SubscriptionService } from '../billing/subscription.service';
import { DomainException } from '../common/errors/domain.exception';
import { BUMP_VERSION, expectVersion, staleWrite } from '../common/errors/stale-write';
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
  version: true,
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
    // O8 (D-128): `version` is the save's precondition, not a field: never written from the input, never audited, and
    // not a third setting a STORES_MANAGER would be refused for.
    const { version: expected, ...fields } = input;
    const keys = (Object.keys(fields) as (keyof typeof fields)[]).filter((k) => fields[k] !== undefined);
    // The route admits STORES_MANAGER for the two settings only; anything else is MANAGEMENT's.
    if (
      currentTenant().role !== Role.MANAGEMENT &&
      keys.some((key) => !STORES_MANAGER_FIELDS.includes(key))
    ) {
      throw DomainException.forbidden();
    }
    // An unlocked read. A project restored right after it is refused all the same, which writes nothing: the save is sent
    // again (D-238). A project archived right after it is caught by the write's own WHERE below.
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
      // D-229: seats already paid for by card are given back at the next payment (POST /billing/paddle/change).
      if (extraSeats < previous && (await changesAtRenewal(this.prisma.db))) throw DomainException.conflict(ERROR_CODES.BILLING_ACTION_UNAVAILABLE, { reason: 'AT_RENEWAL' });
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
      if (fields[key] === before[key]) continue;
      data[key] = fields[key];
      previous[key] = before[key];
    }
    // Nothing to change writes nothing, but an outdated copy is refused all the same.
    if (Object.keys(data).length === 0) {
      if (expected !== undefined && expected !== before.version) throw staleWrite(before);
      return before;
    }

    // Written only while the row still has the version the client loaded, if it sent one; every save bumps it. The
    // extra-seat payment effect (BillingService) writes this row without bumping it, so a purchase never makes an open
    // settings form stale.
    let count;
    try {
      ({ count } = await this.prisma.db.project.updateMany({
        // ACTIVE in the same WHERE: the ARCHIVED check above is an unlocked read, and archive does not bump the version,
        // so a PATCH racing an archive would otherwise write to the project it just archived.
        where: { id, status: ProjectStatus.ACTIVE, ...expectVersion(expected) },
        data: { ...(data as Prisma.ProjectUpdateManyMutationInput), ...BUMP_VERSION },
      }));
    } catch (error) {
      throw this.translateUniqueViolation(error);
    }
    if (count === 0) {
      const now = await this.find(id);
      if (now.status === ProjectStatus.ARCHIVED) throw DomainException.conflict(ERROR_CODES.PROJECT_ARCHIVED, { projectId: id });
      throw staleWrite(now);
    }
    const after = await this.find(id);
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
      if (after.extraSeats < before.extraSeats) await lowerWaiting(this.prisma.db, { seats: { [id]: after.extraSeats } });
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

  /**
   * D-238: the way back from `archive`. It adds usage, so unlike archiving it is refused in read-only mode, and the plan's
   * project limit and the project's seats must allow it. In the trial the extra seats return with the project. After it
   * they return as none: a card subscription was lowered when the project was archived, and nothing raises it by itself
   * (D-050: a raise is bought). The name needs no check: an archived project keeps it, so nobody else can have taken it.
   */
  async restore(id: string) {
    await this.find(id);
    // `archive`'s lock order; the subscription row comes before the company lock, as in `update`.
    await this.subscriptions.current();
    await this.entitlements.lockCompany();
    const { companyId } = currentTenant();
    await this.prisma.db.$queryRaw`
      SELECT "id" FROM "projects" WHERE "companyId" = ${companyId}::uuid AND "id" = ${id}::uuid FOR UPDATE`;
    const before = await this.find(id);
    if (before.status !== ProjectStatus.ARCHIVED) {
      throw DomainException.conflict(ERROR_CODES.PROJECT_NOT_ARCHIVED, { projectId: id });
    }
    const trial = (await this.subscriptions.current())?.status === 'TRIALING';
    const extraSeats = trial ? before.extraSeats : 0;
    await this.entitlements.assertCanAddProject();
    await this.entitlements.assertCanRestoreSeats(id, extraSeats);

    // The version is not bumped, as `archive` does not: no setting a form could hold has changed.
    const after = await this.prisma.db.project.update({
      where: { id },
      data: { status: ProjectStatus.ACTIVE, extraSeats },
      select: PROJECT_SELECT,
    });
    await this.audit.record({
      action: 'PROJECT_RESTORED',
      entity: 'Project',
      entityId: id,
      before: { status: before.status, extraSeats: before.extraSeats },
      after: { status: after.status, extraSeats: after.extraSeats },
    });
    // Seats this project was to have from the next payment were forgotten while it was archived; what is left of them must
    // not raise, and charge for, what came back with fewer.
    await lowerWaiting(this.prisma.db, { seats: { [id]: extraSeats } });
    // The open SUBSCRIPTION quote priced the active projects' seats, so it is stale only when seats came back.
    if (extraSeats > 0) await this.billing.voidOpenInvoices({ kinds: [InvoiceKind.SUBSCRIPTION], reason: 'PROJECT_RESTORED' });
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
