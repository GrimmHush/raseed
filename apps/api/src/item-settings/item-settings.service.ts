import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { roundQty, type UpsertItemMinInput } from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { DomainException } from '../common/errors/domain.exception';
import { BUMP_VERSION, expectVersion, staleWrite } from '../common/errors/stale-write';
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

  /**
   * Every active project with its override for the item, null where there is none. `version` (O8, D-128) is the
   * override's, 0 where there is none: sent back with a save, it makes the save refuse an outdated copy.
   */
  async list(itemId: string) {
    await this.assertItem(itemId);
    const projects = await this.prisma.db.project.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, name: true, itemSettings: { where: { itemId }, select: { minQty: true, version: true } } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return projects.map((p) => ({
      projectId: p.id,
      projectName: p.name,
      minQty: p.itemSettings[0]?.minQty?.toString() ?? null,
      version: p.itemSettings[0]?.version ?? 0,
    }));
  }

  /**
   * Sets, or with `minQty: null` clears, the override. Idempotent; audited either way.
   *
   * O8 (D-128): with a `version`, the save is written only while the override still has it, and is refused 409
   * STALE_WRITE { current } otherwise. An absent override is version 0; the insert writes 1, each update bumps it, and
   * a clear deletes the row (version 0 again). Without one (an older client) it is last-write-wins, as before. An
   * insert that meets an override another request inserted meanwhile is refused the same way, with or without a
   * version: ON CONFLICT DO NOTHING (createMany skipDuplicates) waits for that insert and then skips, where catching
   * the unique violation would leave the request transaction aborted and the 409's row unreadable.
   */
  async set(input: UpsertItemMinInput) {
    const { projectId, itemId, version: expected } = input;
    await this.assertItem(itemId);
    const project = await this.prisma.db.project.findFirst({ where: { id: projectId }, select: { id: true } });
    if (!project) throw DomainException.notFound('project');

    const existing = await this.prisma.db.projectItemSetting.findUnique({
      where: { projectId_itemId: { projectId, itemId } },
      select: { minQty: true },
    });
    const before = existing?.minQty?.toString() ?? null;
    const where = { projectId, itemId, ...expectVersion(expected) };
    let after: string | null;
    if (input.minQty === null) {
      after = null;
      if (existing) {
        const { count } = await this.prisma.db.projectItemSetting.deleteMany({ where });
        if (count === 0 && expected !== undefined) throw staleWrite(await this.current(projectId, itemId));
      } else if (expected !== undefined && expected !== 0) {
        throw staleWrite(await this.current(projectId, itemId));
      }
    } else {
      after = roundQty(input.minQty).toString();
      let count = 0;
      if (existing) {
        ({ count } = await this.prisma.db.projectItemSetting.updateMany({ where, data: { minQty: after, ...BUMP_VERSION } }));
      }
      // Inserted when there was no override, or (an older client, A2: no version) when the one read was cleared
      // meanwhile, so the update found nothing: last-write-wins sets it again rather than answering a 409.
      const insert = existing ? count === 0 && expected === undefined : expected === undefined || expected === 0;
      if (insert) {
        ({ count } = await this.prisma.db.projectItemSetting.createMany({
          data: [tenantCreate<Prisma.ProjectItemSettingCreateManyInput>({ projectId, itemId, minQty: after, version: 1 })],
          skipDuplicates: true,
        }));
      }
      if (count === 0) throw staleWrite(await this.current(projectId, itemId));
    }
    await this.audit.record({
      action: 'ITEM_MIN_SET',
      entity: 'ProjectItemSetting',
      entityId: itemId,
      before: { projectId, minQty: before },
      after: { projectId, minQty: after },
    });
    return this.current(projectId, itemId);
  }

  /** The override as PUT answers it (and STALE_WRITE carries it): an absent one is `minQty: null`, version 0. */
  private async current(projectId: string, itemId: string) {
    const row = await this.prisma.db.projectItemSetting.findUnique({
      where: { projectId_itemId: { projectId, itemId } },
      select: { minQty: true, version: true },
    });
    return { projectId, itemId, minQty: row?.minQty?.toString() ?? null, version: row?.version ?? 0 };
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
