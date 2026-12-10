import { Injectable } from '@nestjs/common';
import {
  CustomFieldEntity,
  ProjectStatus,
  RETURNABLE_ISSUE_READERS,
  SYNC_RETURNABLE_DAYS,
  SYNC_RETURNABLE_PER_PROJECT,
  subscriptionWritable,
  type CurrencyValue,
  type SyncReference,
} from '@raseed/shared';
import { SubscriptionService } from '../billing/subscription.service';
import { CustomFieldsService } from '../custom-fields/custom-fields.service';
import { MovementsService } from '../movements/movements.service';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { ProjectListsService } from '../project-lists/project-lists.service';
import { currentTenant } from '../tenancy/tenant-context';
import { TransfersService } from '../transfers/transfers.service';
import { ValuationService } from '../valuation/valuation.service';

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
    private readonly subscriptions: SubscriptionService,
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
      select: { name: true, timezone: true, currency: true, backdateLimitDays: true, hiddenIssueFields: true },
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
    // ACTIVE items only, as `items` is: filtered against the items read above, in this transaction.
    const activeItems = new Set(items.map((i) => i.id));
    const balances = (await this.valuation.ledgerQuantities(ids)).filter((b) => activeItems.has(b.itemId));
    // Only for the roles the online list admits: the snapshot holds only what the reader can already read.
    const returnableIssues =
      role !== null && RETURNABLE_ISSUE_READERS.includes(role)
        ? await this.movements.returnableIssuesIn(ids, new Date(asOf.getTime() - SYNC_RETURNABLE_DAYS * 86_400_000), SYNC_RETURNABLE_PER_PROJECT)
        : [];
    const incomingTransfers = await this.transfers.inTransitTo(ids);

    // D-049: whether offline entry may queue at all; the server refuses each command anyway when not.
    const subscription = await this.subscriptions.current();

    return {
      asOf: asOf.toISOString(),
      writable: subscription !== null && subscriptionWritable(subscription.status),
      company: { ...company, currency: company.currency as CurrencyValue },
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
