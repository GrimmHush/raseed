import { randomUUID } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import {
  createCategorySchema,
  createItemSchema,
  CustomFieldEntity,
  ERROR_CODES,
  IMPORT_TEMPLATES,
  ImportIssueCode,
  ImportKind,
  type CreateItemInput,
  type FieldDefinitionDto,
  type ImportIssue,
} from '@raseed/shared';
import { CategoriesService } from '../../catalog/categories.service';
import { ItemsService } from '../../catalog/items.service';
import { CustomFieldsService } from '../../custom-fields/custom-fields.service';
import { PrismaService } from '../../prisma/prisma.service';
import { tenantCreate } from '../../tenancy/tenant-create';
import { ImportPipelineRegistry } from './registry';
import { chunks, issue, readCustomFields, readRow, zodIssues, type CellValue } from './row-schema';
import type { ImportPipeline, ParsedRow, PipelineContext } from './types';

const COLUMNS = IMPORT_TEMPLATES.ITEMS.columns;
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFC]/;

/** A category the commit creates: its id is fixed at validation so the items can name it. */
interface NewCategory {
  id: string;
  nameEn: string | null;
  nameAr: string | null;
}

interface ItemsPlan {
  categories: NewCategory[];
  items: { input: CreateItemInput; customFields: Record<string, unknown> | null }[];
}

/** The schema's own code rule (trimmed, upper case), so a duplicate is what the unique index will see. */
const codeField = createItemSchema.innerType().shape.code;

/** The template column a createItemSchema path names: `categoryId` is the category column, a custom field its key. */
function itemColumn(path: (string | number)[]): string | null {
  if (path[0] === 'categoryId') return 'category';
  if (path[0] === 'customFields') return typeof path[1] === 'string' ? path[1] : null;
  return typeof path[0] === 'string' ? path[0] : null;
}

/** Plain text for an optional text column: blank is "not provided". */
const text = (v: CellValue | undefined): string | undefined => (v === undefined ? undefined : String(v));

/**
 * D-041 ITEMS. Each row becomes `createItemSchema`'s input: the code is uppercased and trimmed by the
 * schema, at least one name is the schema's refine (REQUIRED on nameEn). The import adds:
 * - the category by name, matched case-insensitively to an existing `nameEn` or `nameAr`; an unknown
 *   one is created at commit (Arabic script into `nameAr`, else `nameEn`, through
 *   `createCategorySchema`), a NEW_CATEGORY warning on its first row only;
 * - a name matching more than one existing category is INVALID_VALUE on category with
 *   `detail { reason: 'AMBIGUOUS_CATEGORY', candidates }` (Ruling T3-d): never a pick;
 * - ALREADY_EXISTS for a code in the catalog, DUPLICATE_IN_FILE for a repeat (on the repeat, with
 *   `detail.firstRow`);
 * - ITEM custom fields through `validateCustomFields` in create mode.
 * The commit writes categories, then items, with `createMany`, exactly the columns
 * `ItemsService.create` writes, plus the job's `importJobId` on both (C24); the import's single audit row stands for them (D-039).
 */
@Injectable()
export class ItemsImportPipeline implements ImportPipeline, OnModuleInit {
  readonly kind = ImportKind.ITEMS;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ImportPipelineRegistry,
    private readonly items: ItemsService,
    private readonly categories: CategoriesService,
    private readonly customFields: CustomFieldsService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async validate(rows: ParsedRow[], ctx: PipelineContext): Promise<{ issues: ImportIssue[]; plan: ItemsPlan }> {
    const [defs, existingCategories] = await Promise.all([
      this.customFields.listActive(CustomFieldEntity.ITEM),
      this.categories.list(),
    ]);
    // The file's codes, under the schema's own code rule, so ALREADY_EXISTS is known inside the row loop.
    const read = readItemRows(rows, ctx);
    const existingCodes = new Set(
      (await this.items.findByCodes(read.flatMap((r) => (r.code === undefined ? [] : [r.code])))).map((i) => i.code),
    );
    return judgeItemRows(read, { defs, existingCategories, existingCodes, date1904: ctx.date1904 });
  }

  async commit(plan: unknown, ctx: PipelineContext): Promise<Record<string, number>> {
    const { categories, items } = plan as ItemsPlan;
    const db = this.prisma.db;
    for (const chunk of chunks(categories)) {
      await db.category.createMany({
        data: chunk.map((c) => tenantCreate<Prisma.CategoryUncheckedCreateInput>({ id: c.id, nameEn: c.nameEn, nameAr: c.nameAr, importJobId: ctx.jobId })),
      });
    }
    // Inserted in categoryId order (stable within a category): each insert's foreign-key check takes FOR KEY SHARE on
    // its category, so this takes those locks in the order an import undo takes its category FOR UPDATE locks (by id),
    // and the two cannot deadlock on categories (T5 minor; before, a deadlock was a rare 500 plus rollback).
    const byCategory = [...items].sort((a, b) => (a.input.categoryId < b.input.categoryId ? -1 : a.input.categoryId > b.input.categoryId ? 1 : 0));
    for (const chunk of chunks(byCategory)) {
      await db.item.createMany({
        data: chunk.map(({ input, customFields }) =>
          tenantCreate<Prisma.ItemUncheckedCreateInput>({
            code: input.code,
            nameEn: input.nameEn ?? null,
            nameAr: input.nameAr ?? null,
            categoryId: input.categoryId,
            unit: input.unit,
            minQty: input.minQty ?? null,
            tracksExpiry: input.tracksExpiry ?? false,
            dimensions: input.dimensions ?? null,
            pcsPerBox: input.pcsPerBox ?? null,
            m2PerBox: input.m2PerBox ?? null,
            imageUrl: input.imageUrl ?? null,
            notes: input.notes ?? null,
            customFields: (customFields as Prisma.InputJsonValue | null) ?? Prisma.DbNull,
            importJobId: ctx.jobId,
          }),
        ),
      });
    }
    return { items: items.length, categories: categories.length };
  }
}

/** A row read with `readRow`, with its code under the schema's own code rule (undefined when unreadable). */
export type ReadItemRow = { parsed: ParsedRow; values: Record<string, CellValue | undefined>; issues: ImportIssue[]; failed: Set<string>; code: string | undefined };

/** Every row of an ITEMS file read with `readRow`, and its code under the schema's own code rule. Pure. */
export function readItemRows(rows: readonly ParsedRow[], ctx: { date1904: boolean }): ReadItemRow[] {
  return rows.map((parsed) => {
    const r = readRow(parsed, COLUMNS, ctx);
    const code = r.failed.has('code') ? undefined : codeField.safeParse(text(r.values['code']));
    return { parsed, ...r, code: code?.success ? code.data : undefined };
  });
}

/** What `judgeItemRows` needs beyond the rows: the reads `ItemsImportPipeline.validate` makes once per file. */
export interface ItemRowsEnv {
  date1904: boolean;
  defs: readonly FieldDefinitionDto[];
  existingCategories: readonly { id: string; nameEn: string | null; nameAr: string | null }[];
  /** The codes the file names that the catalog already holds. */
  existingCodes: ReadonlySet<string>;
}

/**
 * Every rule `ItemsImportPipeline.validate` applies to the rows read by `readItemRows`: categories,
 * custom fields, the create schema, DUPLICATE_IN_FILE and ALREADY_EXISTS. Pure: the reads it needs
 * come in `env`.
 */
export function judgeItemRows(read: readonly ReadItemRow[], env: ItemRowsEnv): { issues: ImportIssue[]; plan: ItemsPlan } {
  const { defs, existingCategories } = env;
  const existing = env.existingCodes;
  const ctx = { date1904: env.date1904 };
  // Every existing category a lower-cased name points at: by nameEn or nameAr, each category once.
  const categoriesByName = new Map<string, { id: string; nameEn: string | null; nameAr: string | null }[]>();
  for (const c of existingCategories) {
    for (const name of new Set([c.nameEn, c.nameAr].filter((n): n is string => !!n).map((n) => n.toLowerCase()))) {
      const list = categoriesByName.get(name) ?? [];
      list.push({ id: c.id, nameEn: c.nameEn, nameAr: c.nameAr });
      categoriesByName.set(name, list);
    }
  }
  const newCategories = new Map<string, NewCategory>();

  const issues: ImportIssue[] = [];
  const accepted: ItemsPlan['items'] = [];
  const firstRowOfCode = new Map<string, number>();

  for (const { parsed, values, issues: cellIssues, failed, code } of read) {
    const rowIssues: ImportIssue[] = [...cellIssues];

    // The category by name: one existing match, already new in this file, or new here. More than
    // one existing match (Ruling T3-d) is an error naming them all: the import never picks one.
    let categoryId: string | undefined;
    const categoryName = text(values['category']);
    if (categoryName !== undefined) {
      const key = categoryName.toLowerCase();
      const matches = categoriesByName.get(key) ?? [];
      if (matches.length > 1) {
        rowIssues.push(
          issue(parsed.row, 'category', ImportIssueCode.INVALID_VALUE, {
            value: categoryName,
            detail: { reason: 'AMBIGUOUS_CATEGORY', candidates: matches },
          }),
        );
        failed.add('category');
      } else {
        categoryId = matches[0]?.id ?? newCategories.get(key)?.id;
      }
      if (categoryId === undefined && !failed.has('category')) {
        const draft = ARABIC.test(categoryName) ? { nameAr: categoryName } : { nameEn: categoryName };
        const checked = createCategorySchema.safeParse(draft);
        if (checked.success) {
          const created: NewCategory = { id: randomUUID(), nameEn: checked.data.nameEn ?? null, nameAr: checked.data.nameAr ?? null };
          newCategories.set(key, created);
          categoryId = created.id;
          rowIssues.push(issue(parsed.row, 'category', ImportIssueCode.NEW_CATEGORY, { severity: 'WARNING', value: categoryName }));
        } else {
          rowIssues.push(...zodIssues(parsed.row, checked.error, { columnOf: () => 'category', values }));
          failed.add('category');
        }
      }
    }

    const custom = readCustomFields(parsed, defs, ctx);
    rowIssues.push(...custom.issues);

    const input = {
      code: text(values['code']),
      nameEn: text(values['nameEn']),
      nameAr: text(values['nameAr']),
      categoryId,
      unit: text(values['unit']),
      minQty: values['minQty'],
      tracksExpiry: values['tracksExpiry'],
      dimensions: text(values['dimensions']),
      pcsPerBox: values['pcsPerBox'],
      m2PerBox: values['m2PerBox'],
      notes: text(values['notes']),
      customFields: (custom.values as Record<string, string> | null) ?? undefined,
    };
    // `hasAName` is an object refine zod skips once any field fails, so it is asked directly: the
    // schema's rule (a name after trimming), reported as REQUIRED on nameEn.
    if (values['nameEn'] === undefined && values['nameAr'] === undefined && !failed.has('nameEn') && !failed.has('nameAr')) {
      rowIssues.push(issue(parsed.row, 'nameEn', ImportIssueCode.REQUIRED, { detail: { oneOf: ['nameEn', 'nameAr'] } }));
    }
    const result = createItemSchema.safeParse(input);
    if (!result.success) {
      const fieldErrors = result.error.issues.filter((z) => !(z.code === 'custom' && z.path[0] === 'nameEn' && z.message === ERROR_CODES.VALIDATION_FAILED));
      rowIssues.push(
        ...zodIssues(parsed.row, new ZodError(fieldErrors), {
          columnOf: itemColumn,
          skip: failed,
          values,
        }),
      );
    }

    if (code !== undefined) {
      const first = firstRowOfCode.get(code);
      if (first !== undefined) {
        rowIssues.push(issue(parsed.row, 'code', ImportIssueCode.DUPLICATE_IN_FILE, { value: code, detail: { firstRow: first } }));
      } else {
        firstRowOfCode.set(code, parsed.row);
      }
      // A code already in the catalog, on every row naming it.
      if (existing.has(code)) rowIssues.push(issue(parsed.row, 'code', ImportIssueCode.ALREADY_EXISTS, { value: code }));
    }
    // The plan holds only rows with no error, so it never carries a rejected one.
    if (result.success && rowIssues.every((i) => i.severity !== 'ERROR')) {
      accepted.push({ input: result.data, customFields: custom.values });
    }
    issues.push(...rowIssues);
  }

  // The plan is written only when no row has an error, so then every accepted row and new category is used.
  return { issues, plan: { categories: [...newCategories.values()], items: accepted } };
}
