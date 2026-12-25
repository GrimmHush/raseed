import { randomUUID } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  dayInZone,
  IMPORT_TEMPLATES,
  ImportIssueCode,
  ImportKind,
  MovementType,
  movementInputByType,
  zonedDayBounds,
  type ImportIssue,
} from '@raseed/shared';
import { ItemsService } from '../../catalog/items.service';
import { MovementsService, type ImportedMovement } from '../../movements/movements.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ledgerKey, ValuationService, type LedgerKey, type LedgerRow } from '../../valuation/valuation.service';
import { codeField, daysOf, distinctKeys, itemCodesOf, lockFileLedgers, negativeIssues, writeImportedLedgers, type AcceptedRow } from './ledger-import';
import { ImportPipelineRegistry } from './registry';
import { cellText, issue, readRow, swappedDateIssues, zodIssues } from './row-schema';
import type { ImportDays, ImportPipeline, ParsedRow, PipelineContext } from './types';

const COLUMNS = IMPORT_TEMPLATES.OPENING_BALANCES.columns;
const ITEM_CODE_COLUMN = COLUMNS.find((c) => c.key === 'itemCode')!;
/** Stands in for an unknown item so the row's other columns are still judged by the schema. */
const NO_ITEM = '00000000-0000-4000-8000-000000000000';

/** The template column a `createOpeningBalanceSchema` path names: the template's names are the schema's, but for these two. */
export function openingBalanceColumn(path: PropertyKey[]): string | null {
  const head = path[0];
  if (head === 'occurredAt') return 'date';
  if (head === 'itemId') return 'itemCode';
  if (head === 'projectId') return null;
  return typeof head === 'string' ? head : null;
}

/** Whether a stored ledger already holds a live (not voided) opening balance (D-041). */
export function hasLiveOpeningBalance(ledger: readonly Pick<LedgerRow, 'type' | 'voided'>[]): boolean {
  return ledger.some((m) => m.type === MovementType.OPENING_BALANCE && !m.voided);
}

interface OpeningBalancesPlan {
  keys: LedgerKey[];
  rows: ImportedMovement[];
}

/**
 * D-041 OPENING_BALANCES, for the project chosen at upload. Each row becomes
 * `createOpeningBalanceSchema`'s input (`movementInputByType.OPENING_BALANCE`) and is parsed with it.
 * The import adds:
 * - the item by code (UNKNOWN_ITEM); an inactive item is ITEM_INACTIVE on every row, since an opening
 *   balance is inbound and `insertMovement` refuses an inactive item on an IN movement (A4);
 * - the date: a blank one is the job's `createdAt` company day, never the commit's (A1); a day after
 *   the company's today is DATE_IN_FUTURE; `occurredAt` is the day's start + N ms, N the row's 1-based
 *   position among the file's data rows (D-043);
 * - ALREADY_EXISTS on `itemCode` when the ledger holds a live OPENING_BALANCE (voided ones do not
 *   count; other movements never block it), DUPLICATE_IN_FILE on a repeat of an item in the file
 *   (`detail.firstRow`; keyed by item, so `cem-001` repeats `CEM-001`);
 * - A3's NEGATIVE_BALANCE warnings (an opening balance dated inside a stretch already below zero).
 * The stored ledgers of every item the file names are read in one query; at commit that read is
 * under the ledger locks `lockLedgers` took. The commit is MOVEMENTS' write path (`writeImportedLedgers`).
 */
@Injectable()
export class OpeningBalancesImportPipeline implements ImportPipeline, OnModuleInit {
  readonly kind = ImportKind.OPENING_BALANCES;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ImportPipelineRegistry,
    private readonly items: ItemsService,
    private readonly movements: MovementsService,
    private readonly valuation: ValuationService,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  /** D-043 step 1, at commit: every ledger the file names, in one `lockLedgers` call. */
  async lockLedgers(rows: ParsedRow[], ctx: PipelineContext): Promise<ReadonlySet<string>> {
    const projectId = ctx.projectId;
    if (projectId === null) throw new Error('OPENING_BALANCES needs a project');
    return lockFileLedgers(this.items, this.valuation, projectId, itemCodesOf(rows, ITEM_CODE_COLUMN, ctx));
  }

  async validate(rows: ParsedRow[], ctx: PipelineContext): Promise<{ issues: ImportIssue[]; plan: OpeningBalancesPlan; days?: ImportDays }> {
    const projectId = ctx.projectId;
    if (projectId === null) throw new Error('OPENING_BALANCES needs a project');

    const [{ timezone }, found] = await Promise.all([
      this.prisma.db.company.findFirstOrThrow({ select: { timezone: true } }),
      this.items.findByCodes(itemCodesOf(rows, ITEM_CODE_COLUMN, ctx)),
    ]);
    for (const item of found) {
      // Created between the lock and this read: its ledger is not locked, so nothing may be planned on it.
      if (ctx.lockedItemIds && !ctx.lockedItemIds.has(item.id)) throw new Error(`OPENING_BALANCES commit: ledger of item ${item.id} is not locked`);
    }
    const itemByCode = new Map(found.map((i) => [i.code, i]));
    // Every named item's stored ledger, in one query: for ALREADY_EXISTS and for A3's replay.
    const stored = await this.valuation.readLedgers(found.map((i) => ({ projectId, itemId: i.id })));
    const today = dayInZone(new Date(), timezone);
    const blankDay = dayInZone(ctx.createdAt, timezone);

    const issues: ImportIssue[] = [];
    const accepted: AcceptedRow[] = [];
    const firstRowOfItem = new Map<string, number>();

    rows.forEach((parsed, index) => {
      const { values, issues: cellIssues, failed } = readRow(parsed, COLUMNS, ctx);
      // Ruling T8-b: a Date cell that may hold day and month swapped is read as stored and reported.
      const rowIssues: ImportIssue[] = [...cellIssues, ...swappedDateIssues(parsed, COLUMNS, failed)];

      let day: string | undefined;
      let occurredAt: Date | undefined;
      if (!failed.has('date')) {
        day = values['date'] === undefined ? blankDay : String(values['date']);
        if (day > today) {
          rowIssues.push(issue(parsed.row, 'date', ImportIssueCode.DATE_IN_FUTURE, { value: cellText(parsed.cells['date'] ?? null), detail: { today } }));
          failed.add('date');
          day = undefined;
        } else {
          occurredAt = new Date(zonedDayBounds(day, timezone).start.getTime() + index + 1);
        }
      }

      let item: { id: string; code: string; active: boolean } | undefined;
      if (!failed.has('itemCode') && values['itemCode'] !== undefined) {
        const text = String(values['itemCode']);
        const code = codeField.safeParse(text);
        item = code.success ? itemByCode.get(code.data) : undefined;
        if (item === undefined) {
          rowIssues.push(issue(parsed.row, 'itemCode', ImportIssueCode.UNKNOWN_ITEM, { value: text }));
        } else {
          const first = firstRowOfItem.get(item.id);
          if (first !== undefined) {
            rowIssues.push(issue(parsed.row, 'itemCode', ImportIssueCode.DUPLICATE_IN_FILE, { value: text, detail: { firstRow: first } }));
          } else {
            firstRowOfItem.set(item.id, parsed.row);
            if (hasLiveOpeningBalance(stored.get(ledgerKey({ projectId, itemId: item.id })) ?? [])) {
              rowIssues.push(issue(parsed.row, 'itemCode', ImportIssueCode.ALREADY_EXISTS, { value: text }));
            }
          }
          if (!item.active) rowIssues.push(issue(parsed.row, 'itemCode', ImportIssueCode.ITEM_INACTIVE, { value: item.code }));
        }
      }

      const raw = { projectId, itemId: item?.id ?? NO_ITEM, qty: values['qty'], unitCost: values['unitCost'], occurredAt: occurredAt?.toISOString() };
      const result = movementInputByType.OPENING_BALANCE.safeParse(raw);
      if (!result.success) rowIssues.push(...zodIssues(parsed.row, result.error, { columnOf: openingBalanceColumn, skip: failed, values }));

      if (result.success && item && day && occurredAt && rowIssues.every((i) => i.severity !== 'ERROR')) {
        accepted.push({ row: parsed.row, code: item.code, day, occurredAt, movement: { id: randomUUID(), entry: { type: MovementType.OPENING_BALANCE, input: result.data } } });
      }
      issues.push(...rowIssues);
    });

    const keys = distinctKeys(accepted.map((a) => ({ projectId, itemId: a.movement.entry.input.itemId })));
    issues.push(...negativeIssues(keys, stored, accepted, timezone));
    return { issues, days: daysOf(accepted), plan: { keys, rows: accepted.map((a) => a.movement) } };
  }

  async commit(plan: unknown, ctx: PipelineContext): Promise<Record<string, number>> {
    const { keys, rows } = plan as OpeningBalancesPlan;
    const openingBalances = await writeImportedLedgers(this.movements, this.valuation, { keys, rows }, { acceptNegative: ctx.acceptNegative, jobId: ctx.jobId });
    return { openingBalances };
  }
}
