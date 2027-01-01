import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { COMPANY_WIDE_ROLES, MovementType, zonedDayBounds, type MovementListResponse } from '@raseed/shared';
import { ItemsService } from '../catalog/items.service';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { currentTenant } from '../tenancy/tenant-context';
import type { MovementOrderKey } from '../valuation/movement-order';
import { decodeCursor, encodeCursor } from './item-card.service';
import type { MovementListQuery } from './movement-list.query';

const ROW_SELECT = {
  id: true,
  type: true,
  direction: true,
  occurredAt: true,
  createdAt: true,
  project: { select: { id: true, name: true } },
  item: { select: { id: true, code: true, nameEn: true, nameAr: true, unit: true } },
  qty: true,
  unitPrice: true,
  unitCost: true,
  totalValue: true,
  pricePending: true,
  supplier: true,
  docNo: true,
  block: true,
  floor: true,
  apartment: true,
  element: true,
  supervisor: true,
  customFields: true,
  reason: true,
  returnReason: true,
  returnNote: true,
  voided: true,
  // The live VOID reversing this row, and its reason (section 7.4).
  voidedBy: { where: { voided: false }, select: { reason: true } },
  transferLine: { select: { transferId: true } },
} satisfies Prisma.MovementSelect;

/**
 * The rows of one page, for the scope, filters and window already resolved. `type` is a plain filter over the two
 * order indexes: Prisma casts an enum parameter, so an index filtered on a type could not serve it (M24), and none is
 * needed for that.
 */
export function movementListWhere(filter: {
  projectId: string | null;
  itemId?: string;
  type?: MovementListQuery['type'];
  windowStart: Date | null;
  windowEnd: Date | null;
  after: MovementOrderKey | null;
}): Prisma.MovementWhereInput {
  const { projectId, itemId, type, windowStart, windowEnd, after } = filter;
  // The cursor's own instant bounds the range too, so a later page starts in the index where the last one ended; the OR
  // below only settles the ties at that instant.
  const until = after && (!windowEnd || after.occurredAt < windowEnd) ? after.occurredAt : windowEnd;
  return {
    ...(projectId ? { projectId } : {}),
    ...(itemId ? { itemId } : {}),
    ...(type ? { type } : {}),
    ...(windowStart || until ? { occurredAt: { ...(windowStart ? { gte: windowStart } : {}), ...(until ? { lte: until } : {}) } } : {}),
    ...(after
      ? {
          OR: [
            { occurredAt: { lt: after.occurredAt } },
            { occurredAt: after.occurredAt, createdAt: { lt: after.createdAt } },
            { occurredAt: after.occurredAt, createdAt: after.createdAt, id: { lt: after.id } },
          ],
        }
      : {}),
  };
}

/**
 * Every movement in the caller's scope, newest first by business date (M38, D-241). The costs are the stored ones,
 * which every recompute writes; there is no running balance, which has no meaning across items. Voided rows and the
 * VOIDs that reversed them are both listed, marked as the item card marks them.
 */
@Injectable()
export class MovementListService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly items: ItemsService,
  ) {}

  async list(query: MovementListQuery): Promise<MovementListResponse> {
    const projectId = await this.resolveScope(query.projectId);
    // An unknown item, or another company's, is a 404 as on its card, not an empty list.
    if (query.itemId) await this.items.get(query.itemId);
    const { timezone } = await this.prisma.db.company.findFirstOrThrow({ select: { timezone: true } });

    const found = await this.prisma.db.movement.findMany({
      where: movementListWhere({
        projectId,
        itemId: query.itemId,
        type: query.type,
        windowStart: query.from ? zonedDayBounds(query.from, timezone).start : null,
        windowEnd: query.to ? zonedDayBounds(query.to, timezone).end : null,
        after: query.cursor ? decodeCursor(query.cursor) : null,
      }),
      select: ROW_SELECT,
      orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
    });
    const page = found.slice(0, query.limit);

    return {
      rows: page.map((m) => ({
        id: m.id,
        type: m.type,
        direction: m.direction,
        occurredAt: m.occurredAt.toISOString(),
        project: m.project,
        item: m.item,
        qty: m.qty.toString(),
        unitPrice: m.unitPrice?.toString() ?? null,
        unitCost: m.unitCost?.toString() ?? null,
        totalValue: m.totalValue?.toString() ?? null,
        pricePending: m.pricePending,
        supplier: m.supplier,
        docNo: m.docNo,
        block: m.block,
        floor: m.floor,
        apartment: m.apartment,
        element: m.element,
        supervisor: m.supervisor,
        customFields: (m.customFields ?? null) as MovementListResponse['rows'][number]['customFields'],
        // A live VOID reverses its target even if the target's own flag was never set: the card's union rule.
        voided: m.voided || m.voidedBy.length > 0,
        voidReason: m.voidedBy[0]?.reason ?? null,
        // A VOID's reason is on the row it reverses, as on the card.
        reason: m.type === MovementType.VOID ? null : m.reason,
        returnReason: m.returnReason,
        returnNote: m.returnNote,
        transferId: m.transferLine?.transferId ?? null,
      })),
      nextCursor: found.length > page.length ? encodeCursor(page[page.length - 1]!) : null,
    };
  }

  /**
   * The project the list is limited to, or null for every project. A named project goes through the one read-scope rule
   * (`resolveReadScope`, D-031). Unnamed, a STOREKEEPER or ACCOUNTANT gets their home project, as on the transfer list:
   * every row names its project and nothing is summed, so there is no total to mislabel.
   */
  private async resolveScope(projectId: string | undefined): Promise<string | null> {
    const { role, homeProjectId } = currentTenant();
    if (projectId === undefined && role !== null && !COMPANY_WIDE_ROLES.includes(role)) {
      if (homeProjectId === null) throw DomainException.forbidden();
      return homeProjectId;
    }
    return (await this.projects.resolveReadScope(projectId)).projectId;
  }
}
