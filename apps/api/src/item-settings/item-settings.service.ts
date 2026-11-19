import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { roundQty, type UpsertItemMinInput } from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';

/**
 * THE single definition of a project's effective minimum for an item (HANDOVER 7.1): the per-project
 * override when one exists, else the company-wide Item.minQty, else NULL (no minimum).
 *
 * For one query over many (project, item) pairs (the alerts engine), LEFT JOIN the settings table
 * under the alias `pis` and the items table under `i`, then select this fragment:
 *
 *   SELECT x."projectId", x."itemId", ${EFFECTIVE_MIN_QTY_SQL} AS "minQty"
 *   FROM ... x
 *   JOIN "items" i ON i."id" = x."itemId"
 *   LEFT JOIN "project_item_settings" pis ON pis."projectId" = x."projectId" AND pis."itemId" = x."itemId"
 *
 * A stored override of 0 is an override (COALESCE only skips NULL), so 0 beats a positive default.
 * `effectiveMinQty` below is the single-pair form and uses the same fragment.
 */
export const EFFECTIVE_MIN_QTY_SQL = Prisma.sql`COALESCE(pis."minQty", i."minQty")`;

@Injectable()
export class ItemSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Every active project with its override for the item, null where there is none. */
  async list(itemId: string) {
    await this.assertItem(itemId);
    const projects = await this.prisma.db.project.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, name: true, itemSettings: { where: { itemId }, select: { minQty: true } } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return projects.map((p) => ({
      projectId: p.id,
      projectName: p.name,
      minQty: p.itemSettings[0]?.minQty?.toString() ?? null,
    }));
  }

  /** Sets, or with `minQty: null` clears, the override. Idempotent; audited either way. */
  async set(input: UpsertItemMinInput) {
    const { projectId, itemId } = input;
    await this.assertItem(itemId);
    const project = await this.prisma.db.project.findFirst({ where: { id: projectId }, select: { id: true } });
    if (!project) throw DomainException.notFound('project');

    const existing = await this.prisma.db.projectItemSetting.findUnique({
      where: { projectId_itemId: { projectId, itemId } },
      select: { minQty: true },
    });
    const before = existing?.minQty?.toString() ?? null;
    let after: string | null;
    if (input.minQty === null) {
      await this.prisma.db.projectItemSetting.deleteMany({ where: { projectId, itemId } });
      after = null;
    } else {
      after = roundQty(input.minQty).toString();
      if (existing) {
        await this.prisma.db.projectItemSetting.update({
          where: { projectId_itemId: { projectId, itemId } },
          data: { minQty: after },
        });
      } else {
        await this.prisma.db.projectItemSetting.create({
          data: tenantCreate<Prisma.ProjectItemSettingUncheckedCreateInput>({ projectId, itemId, minQty: after }),
        });
      }
    }
    await this.audit.record({
      action: 'ITEM_MIN_SET',
      entity: 'ProjectItemSetting',
      entityId: itemId,
      before: { projectId, minQty: before },
      after: { projectId, minQty: after },
    });
    return { projectId, itemId, minQty: after };
  }

  /** Single-pair form of EFFECTIVE_MIN_QTY_SQL: a decimal string, or null when no minimum applies. */
  async effectiveMinQty(projectId: string, itemId: string): Promise<string | null> {
    const rows = await this.prisma.db.$queryRaw<{ minQty: Prisma.Decimal | null }[]>`
      SELECT ${EFFECTIVE_MIN_QTY_SQL} AS "minQty"
      FROM "items" i
      LEFT JOIN "project_item_settings" pis ON pis."itemId" = i."id" AND pis."projectId" = ${projectId}::uuid
      WHERE i."id" = ${itemId}::uuid`;
    return rows[0]?.minQty?.toString() ?? null;
  }

  private async assertItem(itemId: string): Promise<void> {
    currentTenant();
    const item = await this.prisma.db.item.findFirst({ where: { id: itemId }, select: { id: true } });
    if (!item) throw DomainException.notFound('item');
  }
}
