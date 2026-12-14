import { Injectable, type OnModuleInit } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createAssetSchema, IMPORT_TEMPLATES, ImportIssueCode, ImportKind, type CreateAssetInput, type ImportIssue } from '@raseed/shared';
import { AssetsService } from '../../assets/assets.service';
import { PrismaService } from '../../prisma/prisma.service';
import { tenantCreate } from '../../tenancy/tenant-create';
import { ImportPipelineRegistry } from './registry';
import { chunks, issue, readRow, zodIssues, type CellValue } from './row-schema';
import type { ImportPipeline, ParsedRow, PipelineContext } from './types';

const COLUMNS = IMPORT_TEMPLATES.ASSETS.columns;

interface AssetsPlan {
  assets: CreateAssetInput[];
}

/** The serial numbers cell: split on commas and semicolons, each trimmed, empties dropped. */
export function splitSerials(value: CellValue | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const parts = String(value)
    .split(/[,;]/)
    .map((s) => s.trim())
    .filter((s) => s !== '');
  return parts.length === 0 ? undefined : parts;
}

const text = (v: CellValue | undefined): string | undefined => (v === undefined ? undefined : String(v));

/**
 * D-041 ASSETS. Each row becomes `createAssetSchema`'s input. Names are not unique, so a name repeated
 * in the file (case-insensitive, trimmed) or already held by an asset is a DUPLICATE_NAME WARNING,
 * never an error: `detail.firstRow` for a repeat in the file, `detail.existing` for a stored name.
 * The commit writes the columns `AssetsService.create` writes, plus the job's `importJobId` (C24), with `createMany`.
 */
@Injectable()
export class AssetsImportPipeline implements ImportPipeline, OnModuleInit {
  readonly kind = ImportKind.ASSETS;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ImportPipelineRegistry,
    private readonly assets: AssetsService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async validate(rows: ParsedRow[], ctx: PipelineContext): Promise<{ issues: ImportIssue[]; plan: AssetsPlan }> {
    const stored = new Set((await this.assets.names()).map((n) => n.trim().toLowerCase()));
    const firstRowOfName = new Map<string, number>();
    const issues: ImportIssue[] = [];
    const accepted: CreateAssetInput[] = [];

    for (const parsed of rows) {
      const { values, issues: cellIssues, failed } = readRow(parsed, COLUMNS, ctx);
      const rowIssues = [...cellIssues];
      const input = {
        name: text(values['name']),
        category: text(values['category']),
        unitPrice: values['unitPrice'],
        totalQty: values['totalQty'],
        serialNumbers: splitSerials(values['serialNumbers']),
        notes: text(values['notes']),
      };
      const result = createAssetSchema.safeParse(input);
      if (!result.success) rowIssues.push(...zodIssues(parsed.row, result.error, { skip: failed, values }));

      if (input.name !== undefined && !failed.has('name')) {
        const key = input.name.trim().toLowerCase();
        const first = firstRowOfName.get(key);
        if (first !== undefined) {
          rowIssues.push(issue(parsed.row, 'name', ImportIssueCode.DUPLICATE_NAME, { severity: 'WARNING', value: input.name, detail: { firstRow: first } }));
        } else {
          firstRowOfName.set(key, parsed.row);
          if (stored.has(key)) {
            rowIssues.push(issue(parsed.row, 'name', ImportIssueCode.DUPLICATE_NAME, { severity: 'WARNING', value: input.name, detail: { existing: true } }));
          }
        }
      }
      if (result.success && rowIssues.every((i) => i.severity !== 'ERROR')) accepted.push(result.data);
      issues.push(...rowIssues);
    }
    return { issues, plan: { assets: accepted } };
  }

  async commit(plan: unknown, ctx: PipelineContext): Promise<Record<string, number>> {
    const { assets } = plan as AssetsPlan;
    for (const chunk of chunks(assets)) {
      await this.prisma.db.asset.createMany({
        data: chunk.map((a) =>
          tenantCreate<Prisma.AssetUncheckedCreateInput>({
            name: a.name,
            // AssetsService.create's blankToNull: the schema has trimmed, so blank is ''.
            category: a.category === undefined || a.category === '' ? null : a.category,
            unitPrice: a.unitPrice,
            totalQty: a.totalQty,
            notes: a.notes === undefined || a.notes === '' ? null : a.notes,
            serialNumbers: a.serialNumbers ?? [],
            importJobId: ctx.jobId,
          }),
        ),
      });
    }
    return { assets: assets.length };
  }
}
