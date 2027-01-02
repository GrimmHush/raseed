import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { roundQty, type UpsertItemMinInput } from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { DomainException } from '../common/errors/domain.exception';
import { expectVersion, staleWrite } from '../common/errors/stale-write';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../tenancy/tenant-context';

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

/**
 * The balances (`b`, with item `i`) at or below their effective minimum: active items in ACTIVE projects whose minimum is
 * above 0 (ruling H-R2: a minimum of 0 means no minimum; NULL > 0 is not true, so no minimum raises nothing either).
 * The one definition, for the alert and for the item list's filter (D-237). FROM and WHERE only; the caller selects.
 */
export function belowMinSql(companyId: string, projectId: string | undefined): Prisma.Sql {
  const forProject = projectId === undefined ? Prisma.empty : Prisma.sql`AND b."projectId" = ${projectId}::uuid`;
  return Prisma.sql`
      FROM "item_balances" b
      JOIN "items" i ON i."companyId" = b."companyId" AND i."id" = b."itemId"
      JOIN "projects" p ON p."companyId" = b."companyId" AND p."id" = b."projectId" AND p."status" = 'ACTIVE'
      LEFT JOIN "project_item_settings" pis
        ON pis."companyId" = b."companyId" AND pis."projectId" = b."projectId" AND pis."itemId" = b."itemId"
      WHERE b."companyId" = ${companyId}::uuid ${forProject}
        AND i."active" = true
        AND ${EFFECTIVE_MIN_QTY_SQL} > 0
        AND b."qty" <= ${EFFECTIVE_MIN_QTY_SQL}`;
}

/**
 * M17-m (audit 11b): the version an insert or update writes comes from one global sequence, so an override that is
 * cleared (row deleted, version 0) and set again never takes back a version an outdated copy still holds (A-B-A).
 * An update writes the larger of the next value and `version + 1`, so a row's version never goes backwards even if
 * the sequence lags behind it (pre-M17 rows, a restore). Versions jump by other edits, other tenants' too (M17-s).
 */
const NEXT_VERSION = Prisma.sql`nextval('project_item_settings_version_seq')`;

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
   * STALE_WRITE { current } otherwise. An absent override is version 0; the insert and each update write a version
   * above any the override has had (NEXT_VERSION, M17-m), and a clear deletes the row (version 0 again). Without one
   * (an older client) it is last-write-wins, as before. An insert that meets an override another request inserted
   * meanwhile is refused the same way, with or without a version: ON CONFLICT DO NOTHING waits for that insert and
   * then skips, where catching the unique violation would leave the request transaction aborted and the 409's row
   * unreadable.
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
        // Raw SQL for the sequence; each statement starts with its verb (the lock-wait tests match on it). Raw SQL
        // bypasses the tenancy extension, so the tenant is named here as the insert names it; RLS still checks it.
        const sameVersion = expected === undefined ? Prisma.empty : Prisma.sql`AND "version" = ${expected}`;
        count = await this.prisma.db.$executeRaw`UPDATE "project_item_settings"
          SET "minQty" = ${after}::decimal, "version" = GREATEST(${NEXT_VERSION}, "version" + 1)
          WHERE "companyId" = ${currentTenant().companyId}::uuid AND "projectId" = ${projectId}::uuid AND "itemId" = ${itemId}::uuid ${sameVersion}`;
      }
      // Inserted when there was no override, or (an older client, A2: no version) when the one read was cleared
      // meanwhile, so the update found nothing: last-write-wins sets it again rather than answering a 409.
      const insert = existing ? count === 0 && expected === undefined : expected === undefined || expected === 0;
      if (insert) {
        // Raw SQL bypasses the tenancy extension, so companyId is written here; RLS still checks it.
        const { companyId } = currentTenant();
        count = await this.prisma.db.$executeRaw`INSERT INTO "project_item_settings" ("companyId", "projectId", "itemId", "minQty", "version")
          VALUES (${companyId}::uuid, ${projectId}::uuid, ${itemId}::uuid, ${after}::decimal, ${NEXT_VERSION})
          ON CONFLICT DO NOTHING`;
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
