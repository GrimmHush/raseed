import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ERROR_CODES,
  Role,
  dec,
  roundQty,
  type CreatePlanLineInput,
  type Decimal,
  type UpdatePlanLineInput,
} from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { isUniqueViolation } from '../catalog/catalog-errors';
import { DomainException } from '../common/errors/domain.exception';
import { PrismaService } from '../prisma/prisma.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { ProjectListsService } from '../project-lists/project-lists.service';
import { currentTenant } from '../tenancy/tenant-context';
import { tenantCreate } from '../tenancy/tenant-create';
import { planLineMatches, type PlanTags } from './plan-matching';

const LINE_SELECT = {
  id: true,
  projectId: true,
  itemId: true,
  block: true,
  element: true,
  plannedQty: true,
  item: { select: { id: true, code: true, nameEn: true, nameAr: true, unit: true } },
} satisfies Prisma.PlanLineSelect;

type LineRow = Prisma.PlanLineGetPayload<{ select: typeof LINE_SELECT }>;

function toView(row: LineRow) {
  return { ...row, plannedQty: row.plannedQty.toString() };
}

/**
 * A plan line's identity under `plan_lines_unique`: (project, item, lower(coalesce(block, '')),
 * lower(coalesce(element, ''))), within one project.
 */
export function planLineKey(itemId: string, block: string | null | undefined, element: string | null | undefined): string {
  return JSON.stringify([itemId, (block ?? '').toLowerCase(), (element ?? '').toLowerCase()]);
}

/** One `vsActual` row from an actuals row. */
function toVsActualRow(r: ActualRow) {
  const { planned, issued, returned, actual } = figures(r);
  return {
    planLineId: r.planLineId,
    item: { id: r.itemId, code: r.code, nameEn: r.nameEn, nameAr: r.nameAr, unit: r.unit },
    block: r.block,
    element: r.element,
    planned: planned.toString(),
    issued: issued.toString(),
    returned: returned.toString(),
    actual: actual.toString(),
    remaining: planned.minus(actual).toString(),
    // plan_lines_planned_positive: planned is never zero.
    pctUsed: actual.div(planned).times(100).toFixed(1),
    overrun: actual.greaterThan(planned),
  };
}

/** A line's figures as plan vs actual reports them: `actual = issued − returned` (D-026). */
function figures(r: ActualRow) {
  const planned = dec(r.planned.toString());
  const issued = dec(r.issued.toString());
  const returned = dec(r.returned.toString());
  return { planned, issued, returned, actual: issued.minus(returned) };
}

/** One plan line with its live issued and returned quantities, as `actuals` reads them. */
interface ActualRow {
  planLineId: string;
  projectId: string;
  itemId: string;
  block: string | null;
  element: string | null;
  planned: Prisma.Decimal;
  issued: Prisma.Decimal;
  returned: Prisma.Decimal;
  code: string;
  nameEn: string | null;
  nameAr: string | null;
  unit: string;
}

/**
 * Plan lines and plan vs actual (HANDOVER 7.6, D-026). Nothing here writes the ledger: actuals are
 * computed on read from live ISSUE and RETURN_FROM_SITE rows, and the over-plan check only refuses.
 */
@Injectable()
export class PlansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectAccessService,
    private readonly lists: ProjectListsService,
    private readonly audit: AuditService,
  ) {}

  async list(projectId: string) {
    await this.assertReadable(projectId);
    const rows = await this.prisma.db.planLine.findMany({
      where: { projectId },
      select: LINE_SELECT,
      orderBy: [{ item: { code: 'asc' } }, { block: { sort: 'asc', nulls: 'first' } }, { element: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }],
    });
    return rows.map(toView);
  }

  /**
   * The project's plan lines as `plan_lines_unique` keys them (the PLAN_LINES import, D-041): item,
   * block and element, with no access check (the caller has made it). Use `planLineKey` to compare.
   */
  async lineKeys(projectId: string): Promise<Set<string>> {
    const rows = await this.prisma.db.planLine.findMany({ where: { projectId }, select: { itemId: true, block: true, element: true } });
    return new Set(rows.map((r) => planLineKey(r.itemId, r.block, r.element)));
  }

  async create(input: CreatePlanLineInput) {
    await this.projects.assertCanAccess(input.projectId);
    await this.projects.assertWritable(input.projectId);
    const item = await this.prisma.db.item.findFirst({ where: { id: input.itemId }, select: { id: true } });
    if (!item) throw DomainException.notFound('item');
    // The issue's rule, so a line and the issues it counts store one spelling (D-025).
    const tags = await this.lists.normaliseIssueTags(input.projectId, { block: input.block, element: input.element });
    let row: LineRow;
    try {
      row = await this.prisma.db.planLine.create({
        data: tenantCreate<Prisma.PlanLineUncheckedCreateInput>({
          projectId: input.projectId,
          itemId: input.itemId,
          block: tags.block ?? null,
          element: tags.element ?? null,
          plannedQty: roundQty(input.plannedQty).toString(),
        }),
        select: LINE_SELECT,
      });
    } catch (error) {
      // plan_lines_unique, on (projectId, itemId, lower(coalesce(block, '')),
      // lower(coalesce(element, ''))): an expression index Prisma cannot name, so any unique
      // violation here is that one. "Block A" and "block a" collide, as they match alike (D-026).
      if (isUniqueViolation(error)) {
        throw DomainException.conflict(ERROR_CODES.PLAN_LINE_TAKEN, {
          itemId: input.itemId,
          block: tags.block ?? null,
          element: tags.element ?? null,
        });
      }
      throw error;
    }
    const view = toView(row);
    await this.audit.record({
      action: 'PLAN_LINE_CREATED',
      entity: 'PlanLine',
      entityId: view.id,
      after: { projectId: view.projectId, itemId: view.itemId, block: view.block, element: view.element, plannedQty: view.plannedQty },
    });
    return view;
  }

  /** Only the planned quantity changes (the column grant allows nothing else); a line is otherwise deleted. */
  async update(id: string, input: UpdatePlanLineInput) {
    const before = await this.writableLine(id);
    // FR-M2: the line can go between that read and this write (an import undo deletes it, D-121). updateMany answers
    // a count instead of throwing P2025 (a 500), so the edit is the same 404 as one sent after the delete.
    const { count } = await this.prisma.db.planLine.updateMany({ where: { id }, data: { plannedQty: roundQty(input.plannedQty).toString() } });
    if (count === 0) throw DomainException.notFound('planLine');
    const row = await this.prisma.db.planLine.findFirst({ where: { id }, select: LINE_SELECT });
    if (!row) throw DomainException.notFound('planLine');
    const view = toView(row);
    await this.audit.record({
      action: 'PLAN_LINE_UPDATED',
      entity: 'PlanLine',
      entityId: id,
      before: { plannedQty: before.plannedQty.toString() },
      after: { plannedQty: view.plannedQty },
    });
    return view;
  }

  async remove(id: string): Promise<void> {
    const before = await this.writableLine(id);
    await this.prisma.db.planLine.deleteMany({ where: { id } });
    await this.audit.record({
      action: 'PLAN_LINE_DELETED',
      entity: 'PlanLine',
      entityId: id,
      before: {
        projectId: before.projectId,
        itemId: before.itemId,
        block: before.block,
        element: before.element,
        plannedQty: before.plannedQty.toString(),
      },
    });
  }

  /** `actual = issued − returned`, `remaining = planned − actual` (may be negative), `pctUsed` to one place. */
  async vsActual(projectId: string) {
    await this.assertReadable(projectId);
    const rows = await this.actuals(projectId);
    return { rows: rows.map(toVsActualRow) };
  }

  /**
   * `vsActual` for every project the caller may read, from ONE actuals query (the plan-vs-actual
   * report, M13). Each row is `vsActual`'s row plus its `projectId`; order is the query's
   * (project, item code, block, element, line), which the report re-sorts. `scopeFilter` refuses a
   * scoped user without a home project and narrows a scoped one to it, as the per-project access check did.
   */
  async vsActualAllProjects() {
    const rows = await this.actuals(this.projects.scopeFilter().projectId);
    return rows.map((r) => ({ projectId: r.projectId, ...toVsActualRow(r) }));
  }

  /**
   * Every plan line of one project, or with `projectId` undefined of the whole company, with the
   * same figures `vsActual` reports, from the same query. The alerts engine reads plan
   * reached/exceeded from here (D-027); scope is the caller's job (`ProjectAccessService.scopeFilter`).
   */
  async linesWithActuals(projectId: string | undefined) {
    const rows = await this.actuals(projectId);
    return rows.map((r) => {
      const { planned, actual } = figures(r);
      return {
        planLineId: r.planLineId,
        projectId: r.projectId,
        item: { id: r.itemId, code: r.code, nameEn: r.nameEn, nameAr: r.nameAr },
        planned,
        actual,
      };
    });
  }

  /**
   * D-026: refuses PLAN_APPROVAL_REQUIRED when a STOREKEEPER's issue pushes any matching line's
   * actual above its plan, on a project with `requireApprovalOverPlan`. Every other role passes: the
   * stores manager is the approver.
   *
   * Called AFTER the issue row is inserted (ruling M3a-R13), so the actuals read here already count
   * it: a line refuses when `actual > planned`. The back-date and stock refusals therefore come
   * first, and throwing rolls the insert back. Call it under the item's ledger lock, which every
   * issue of the item takes, so two issues each within plan alone cannot both pass (Review Focus 3).
   * Callers: a new issue (`createIssue`) and a storekeeper's direct correction's ISSUE replacement
   * (ruling M3a-R10; the original is voided by then, so it no longer counts). `tags` are the
   * issue's canonical block and element; `insertedQty` is the new row's quantity, reported back
   * as `requested` beside the actual without it.
   */
  async assertWithinPlan(projectId: string, itemId: string, tags: PlanTags, insertedQty: Decimal | string): Promise<void> {
    if (currentTenant().role !== Role.STOREKEEPER) return;
    const project = await this.prisma.db.project.findFirst({
      where: { id: projectId },
      select: { requireApprovalOverPlan: true },
    });
    if (!project?.requireApprovalOverPlan) return;
    const requested = roundQty(insertedQty);
    const over = (await this.actuals(projectId, itemId))
      .filter((line) => planLineMatches(line, tags))
      .map((line) => ({ planLineId: line.planLineId, ...figures(line) }))
      .filter((line) => line.actual.greaterThan(line.planned));
    if (over.length === 0) return;
    throw new DomainException(ERROR_CODES.PLAN_APPROVAL_REQUIRED, HttpStatus.CONFLICT, {
      lines: over.map((line) => ({
        planLineId: line.planLineId,
        planned: line.planned.toString(),
        actual: line.actual.minus(requested).toString(),
        requested: requested.toString(),
      })),
    });
  }

  /**
   * H-R1 (refines M3a-R10): a STOREKEEPER's direct correction of an issue is refused
   * PLAN_APPROVAL_REQUIRED only for a line whose actual after the correction is above both its plan
   * and its own actual before. Lowering, keeping, or changing only tags or date is allowed, unless it moves quantity
   * onto another line that ends over plan.
   *
   * Call it after the original is voided and the replacement inserted (as `assertWithinPlan`), so
   * the one shared actuals read is the "after". The "before" is that read with the original put back
   * and the replacement taken out, through the same `planLineMatches` predicate, so no second plan
   * SQL exists. `before` and `after` are the original's and the replacement's item, canonical
   * tags and quantity.
   */
  async assertCorrectionWithinPlan(
    projectId: string,
    before: { itemId: string; tags: PlanTags; qty: Decimal | string },
    after: { itemId: string; tags: PlanTags; qty: Decimal | string },
  ): Promise<void> {
    if (currentTenant().role !== Role.STOREKEEPER) return;
    const project = await this.prisma.db.project.findFirst({
      where: { id: projectId },
      select: { requireApprovalOverPlan: true },
    });
    if (!project?.requireApprovalOverPlan) return;
    const beforeQty = roundQty(before.qty);
    const afterQty = roundQty(after.qty);
    const over = (await this.actuals(projectId))
      .map((line) => {
        const f = figures(line);
        const counted = line.itemId === before.itemId && planLineMatches(line, before.tags) ? beforeQty : dec(0);
        const replaced = line.itemId === after.itemId && planLineMatches(line, after.tags) ? afterQty : dec(0);
        return { planLineId: line.planLineId, planned: f.planned, actual: f.actual, replaced, actualBefore: f.actual.plus(counted).minus(replaced) };
      })
      .filter((line) => line.actual.greaterThan(line.planned) && line.actual.greaterThan(line.actualBefore));
    if (over.length === 0) return;
    throw new DomainException(ERROR_CODES.PLAN_APPROVAL_REQUIRED, HttpStatus.CONFLICT, {
      lines: over.map((line) => ({
        planLineId: line.planLineId,
        planned: line.planned.toString(),
        // As assertWithinPlan reports: the actual without the replacement, beside what it asks for.
        actual: line.actual.minus(line.replaced).toString(),
        requested: line.replaced.toString(),
      })),
    });
  }

  /**
   * The one statement of D-026's matching over rows (`planLineMatches` is the same predicate, pure).
   * Block and element compare case-insensitively, lower() on both sides (ruling M3a-R14).
   * Issues match on their own block and element; a return from site on its source issue's, through
   * the LEFT JOIN, so an unsourced return has null tags and counts only toward a line setting
   * neither. Live rows only. The explicit companyId sits beside RLS, as in every raw read here.
   * `projectId` undefined reads every project of the company (the alerts engine).
   */
  private actuals(projectId: string | undefined, itemId?: string): Promise<ActualRow[]> {
    const { companyId } = currentTenant();
    const forProject = projectId === undefined ? Prisma.empty : Prisma.sql`AND pl."projectId" = ${projectId}::uuid`;
    const forItem = itemId === undefined ? Prisma.empty : Prisma.sql`AND pl."itemId" = ${itemId}::uuid`;
    return this.prisma.db.$queryRaw<ActualRow[]>`
      SELECT pl."id" AS "planLineId", pl."projectId", pl."itemId", pl."block", pl."element", pl."plannedQty" AS planned,
        i."code", i."nameEn", i."nameAr", i."unit",
        COALESCE((
          SELECT sum(m."qty") FROM "movements" m
          WHERE m."companyId" = pl."companyId" AND m."projectId" = pl."projectId" AND m."itemId" = pl."itemId"
            AND m."type" = 'ISSUE' AND m."voided" = false
            AND (pl."block" IS NULL OR lower(m."block") = lower(pl."block"))
            AND (pl."element" IS NULL OR lower(m."element") = lower(pl."element"))
        ), 0) AS issued,
        COALESCE((
          SELECT sum(r."qty") FROM "movements" r
          LEFT JOIN "movements" s ON s."companyId" = r."companyId" AND s."id" = r."sourceMovementId"
          WHERE r."companyId" = pl."companyId" AND r."projectId" = pl."projectId" AND r."itemId" = pl."itemId"
            AND r."type" = 'RETURN_FROM_SITE' AND r."voided" = false
            AND (pl."block" IS NULL OR lower(s."block") = lower(pl."block"))
            AND (pl."element" IS NULL OR lower(s."element") = lower(pl."element"))
        ), 0) AS returned
      FROM "plan_lines" pl
      JOIN "items" i ON i."companyId" = pl."companyId" AND i."id" = pl."itemId"
      WHERE pl."companyId" = ${companyId}::uuid ${forProject} ${forItem}
      ORDER BY pl."projectId", i."code", pl."block" NULLS FIRST, pl."element" NULLS FIRST, pl."id"`;
  }

  /** Scoped as the item card: FORBIDDEN outside the caller's reach, NOT_FOUND for an unknown project. */
  private async assertReadable(projectId: string): Promise<void> {
    await this.projects.assertCanAccess(projectId);
    const found = await this.prisma.db.project.findFirst({ where: { id: projectId }, select: { id: true } });
    if (!found) throw DomainException.notFound('project');
  }

  private async writableLine(id: string) {
    // RLS hides other companies' lines, so a foreign id is NOT_FOUND.
    const line = await this.prisma.db.planLine.findFirst({
      where: { id },
      select: { projectId: true, itemId: true, block: true, element: true, plannedQty: true },
    });
    if (!line) throw DomainException.notFound('planLine');
    await this.projects.assertCanAccess(line.projectId);
    await this.projects.assertWritable(line.projectId);
    return line;
  }
}
