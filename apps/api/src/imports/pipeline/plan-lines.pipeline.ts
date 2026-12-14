import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  createItemSchema,
  createPlanLineSchema,
  IMPORT_TEMPLATES,
  ImportIssueCode,
  ImportKind,
  ProjectListKind,
  roundQty,
  type CreatePlanLineInput,
  type ImportIssue,
} from '@raseed/shared';
import { ItemsService } from '../../catalog/items.service';
import { planLineKey, PlansService } from '../../plans/plans.service';
import { matchTag, ProjectListsService } from '../../project-lists/project-lists.service';
import { PrismaService } from '../../prisma/prisma.service';
import { tenantCreate } from '../../tenancy/tenant-create';
import { ImportPipelineRegistry } from './registry';
import { chunks, issue, readRow, zodIssues, type CellValue } from './row-schema';
import type { ImportPipeline, ParsedRow, PipelineContext } from './types';

const COLUMNS = IMPORT_TEMPLATES.PLAN_LINES.columns;
/** An item code is the catalog's code rule (trimmed, upper case), so 'cem-001' names CEM-001. */
const codeField = createItemSchema.innerType().shape.code;
/** Stands in for an unknown item so the row's other columns are still judged by the schema. */
const NO_ITEM = '00000000-0000-4000-8000-000000000000';

interface PlanLinesPlan {
  lines: CreatePlanLineInput[];
}

const text = (v: CellValue | undefined): string | undefined => (v === undefined ? undefined : String(v));

/**
 * D-041 PLAN_LINES, for the project chosen at upload. Each row becomes `createPlanLineSchema`'s input.
 * The import adds:
 * - the item by code (UNKNOWN_ITEM); an inactive item is accepted, as `PlansService.create` accepts it;
 * - block and element through the project lists' one matching rule (`matchTag`, D-025): the listed
 *   spelling is stored, a value not in a non-empty list is TAG_NOT_IN_LIST;
 * - a duplicate under `plan_lines_unique` (item, lower(block or ''), lower(element or '')), against
 *   the stored lines (ALREADY_EXISTS) or an earlier row (DUPLICATE_IN_FILE, `detail.firstRow`). Both
 *   are row-level, column null, since the key is three columns.
 * The commit writes what `PlansService.create` writes (`roundQty`), plus the job's `importJobId` (C24), with `createMany`.
 */
@Injectable()
export class PlanLinesImportPipeline implements ImportPipeline, OnModuleInit {
  readonly kind = ImportKind.PLAN_LINES;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ImportPipelineRegistry,
    private readonly items: ItemsService,
    private readonly plans: PlansService,
    private readonly lists: ProjectListsService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async validate(rows: ParsedRow[], ctx: PipelineContext): Promise<{ issues: ImportIssue[]; plan: PlanLinesPlan }> {
    const projectId = ctx.projectId;
    if (projectId === null) throw new Error('PLAN_LINES needs a project');

    const read = rows.map((parsed) => ({ parsed, ...readRow(parsed, COLUMNS, ctx) }));
    const codes = read.flatMap(({ values }) => {
      const code = codeField.safeParse(text(values['itemCode']));
      return code.success ? [code.data] : [];
    });
    const [found, lists, existing] = await Promise.all([
      this.items.findByCodes(codes),
      this.lists.loadTagLists(projectId),
      this.plans.lineKeys(projectId),
    ]);
    const itemByCode = new Map(found.map((i) => [i.code, i.id]));
    const firstRowOfKey = new Map<string, number>();
    const issues: ImportIssue[] = [];
    const accepted: CreatePlanLineInput[] = [];

    for (const { parsed, values, issues: cellIssues, failed } of read) {
      const rowIssues = [...cellIssues];

      let itemId: string | undefined;
      if (!failed.has('itemCode')) {
        const code = codeField.safeParse(text(values['itemCode']));
        itemId = code.success ? itemByCode.get(code.data) : undefined;
        if (itemId === undefined) {
          rowIssues.push(issue(parsed.row, 'itemCode', ImportIssueCode.UNKNOWN_ITEM, { value: text(values['itemCode']) }));
        }
      }

      const tags: { block?: string; element?: string } = {};
      for (const [field, kind] of [
        ['block', ProjectListKind.BLOCK],
        ['element', ProjectListKind.ELEMENT],
      ] as const) {
        const value = text(values[field]);
        if (value === undefined) continue;
        const match = matchTag(lists[kind], value);
        if (match === null) {
          rowIssues.push(issue(parsed.row, field, ImportIssueCode.TAG_NOT_IN_LIST, { value, detail: { list: kind } }));
          failed.add(field);
        } else {
          tags[field] = match;
        }
      }

      const result = createPlanLineSchema.safeParse({
        projectId,
        itemId: itemId ?? NO_ITEM,
        block: tags.block,
        element: tags.element,
        plannedQty: values['plannedQty'],
      });
      if (!result.success) rowIssues.push(...zodIssues(parsed.row, result.error, { skip: failed, values }));

      // Only a row whose whole key is known can be a duplicate.
      if (itemId !== undefined && !failed.has('block') && !failed.has('element')) {
        const key = planLineKey(itemId, tags.block, tags.element);
        const first = firstRowOfKey.get(key);
        if (existing.has(key)) {
          rowIssues.push(issue(parsed.row, null, ImportIssueCode.ALREADY_EXISTS, { detail: { block: tags.block ?? null, element: tags.element ?? null } }));
        } else if (first !== undefined) {
          rowIssues.push(issue(parsed.row, null, ImportIssueCode.DUPLICATE_IN_FILE, { detail: { firstRow: first } }));
        } else {
          firstRowOfKey.set(key, parsed.row);
        }
      }
      if (result.success && itemId !== undefined && rowIssues.every((i) => i.severity !== 'ERROR')) accepted.push(result.data);
      issues.push(...rowIssues);
    }
    return { issues, plan: { lines: accepted } };
  }

  async commit(plan: unknown, ctx: PipelineContext): Promise<Record<string, number>> {
    const { lines } = plan as PlanLinesPlan;
    for (const chunk of chunks(lines)) {
      await this.prisma.db.planLine.createMany({
        data: chunk.map((l) =>
          tenantCreate<Prisma.PlanLineUncheckedCreateInput>({
            projectId: l.projectId,
            itemId: l.itemId,
            block: l.block ?? null,
            element: l.element ?? null,
            plannedQty: roundQty(l.plannedQty).toString(),
            importJobId: ctx.jobId,
          }),
        ),
      });
    }
    return { planLines: lines.length };
  }
}
