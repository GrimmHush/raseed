import { Injectable } from '@nestjs/common';
import {
  CustomFieldEntity,
  ProjectStatus,
  Role,
  SYNC_RETURNABLE_DAYS,
  SYNC_RETURNABLE_PER_PROJECT,
  type RoleValue,
  type SyncReference,
} from '@raseed/shared';
import { CustomFieldsService } from '../custom-fields/custom-fields.service';
import { MovementsService } from '../movements/movements.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { ProjectListsService } from '../project-lists/project-lists.service';
import { currentTenant } from '../tenancy/tenant-context';
import { TransfersService } from '../transfers/transfers.service';
import { ValuationService } from '../valuation/valuation.service';

/** The roles `GET /movements/returnable-issues` admits; the snapshot holds only what the reader could already read. */
const RETURNABLE_READERS: readonly RoleValue[] = [Role.STOREKEEPER, Role.STORES_MANAGER];

/**
 * D-045: the offline reference snapshot. Every part is scoped by ONE list, the reader's reachable
 * ACTIVE projects (`ProjectAccessService.scopeFilter`, the one scoping rule, plus status), so an
 * archived project's ledgers never reach the cache. Runs in the request's tenant transaction, so
 * the parts are one consistent read.
 */
@Injectable()
export class SyncReferenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly lists: ProjectListsService,
    private readonly fields: CustomFieldsService,
    private readonly valuation: ValuationService,
    private readonly movements: MovementsService,
    private readonly transfers: TransfersService,
  ) {}

  async snapshot(): Promise<SyncReference> {
    const asOf = new Date();
    const db = this.prisma.db;
    const { projectId: home } = this.access.scopeFilter();
    const projects = await db.project.findMany({
      where: { status: ProjectStatus.ACTIVE, ...(home ? { id: home } : {}) },
      select: { id: true, name: true, status: true, storekeeperCanEnterPrices: true, requireApprovalOverPlan: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const ids = projects.map((p) => p.id);
    const { role } = currentTenant();

    const company = await db.company.findFirstOrThrow({
      select: { name: true, timezone: true, backdateLimitDays: true, hiddenIssueFields: true },
    });
    const items = await db.item.findMany({
      where: { active: true },
      select: { id: true, code: true, nameEn: true, nameAr: true, unit: true, tracksExpiry: true, customFields: true },
      orderBy: { code: 'asc' },
    });
    const customFields = [
      ...(await this.fields.listActive(CustomFieldEntity.ITEM)),
      ...(await this.fields.listActive(CustomFieldEntity.MOVEMENT)),
    ];
    const lists = await this.lists.listsOf(ids);
    const balances = await this.valuation.ledgerQuantities(ids);
    const returnableIssues =
      role !== null && RETURNABLE_READERS.includes(role)
        ? await this.movements.returnableIssuesIn(ids, new Date(asOf.getTime() - SYNC_RETURNABLE_DAYS * 86_400_000), SYNC_RETURNABLE_PER_PROJECT)
        : [];
    const incomingTransfers = await this.transfers.inTransitTo(ids);

    return {
      asOf: asOf.toISOString(),
      company,
      projects,
      projectLists: Object.fromEntries(lists),
      items: items.map((i) => ({ ...i, customFields: (i.customFields as Record<string, string | null> | null) ?? null })),
      customFields,
      balances: balances.map((b) => ({ projectId: b.projectId, itemId: b.itemId, qty: b.qty.toString() })),
      returnableIssues,
      incomingTransfers,
    };
  }
}
