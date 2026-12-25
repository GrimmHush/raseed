import { HttpStatus } from '@nestjs/common';
import { createItemSchema, dayInZone, ERROR_CODES, ImportIssueCode, roundQty, type ImportColumn, type ImportIssue } from '@raseed/shared';
import type { ItemsService } from '../../catalog/items.service';
import { DomainException } from '../../common/errors/domain.exception';
import { entryFor, type ImportedMovement, type MovementsService } from '../../movements/movements.service';
import { ledgerKey, type LedgerKey, type LedgerRow, type ValuationService } from '../../valuation/valuation.service';
import { addedNegatives, PREVIEW_CREATED_AT, type PreviewFileRow } from './ledger-preview';
import { issue, readCell } from './row-schema';
import type { ImportDays, ParsedRow, PipelineContext } from './types';

/**
 * The pieces the two ledger imports, MOVEMENTS and OPENING_BALANCES, share (D-042, D-043): the item
 * codes a file names, the one ledger-lock call, A3's negative warnings over the planned rows, and the
 * write with its backstop.
 */

/** An item code is the catalog's code rule (trimmed, upper case), so 'cem-001' names CEM-001. */
export const codeField = createItemSchema.shape.code;

/** The item codes the rows name in `column`, under the catalog's code rule; unreadable cells are skipped. */
export function itemCodesOf(rows: readonly ParsedRow[], column: ImportColumn, ctx: Pick<PipelineContext, 'date1904'>): string[] {
  return rows.flatMap((parsed) => {
    const read = readCell(parsed.row, column, parsed.cells[column.key] ?? null, ctx);
    const code = read.ok && read.value !== undefined ? codeField.safeParse(String(read.value)) : undefined;
    return code?.success ? [code.data] : [];
  });
}

/**
 * D-043 step 1, at commit, after the job lock and before the re-validation: every ledger the file
 * names is locked in ONE `lockLedgers` call (sorted by item, the order every writer shares), so the
 * item's active flag, the stored ledgers the preview replays and the balances cannot move until the
 * commit ends. Returns the item ids locked; `validate` refuses to plan a row outside them.
 */
export async function lockFileLedgers(
  items: Pick<ItemsService, 'findByCodes'>,
  valuation: Pick<ValuationService, 'lockLedgers'>,
  projectId: string,
  codes: readonly string[],
): Promise<ReadonlySet<string>> {
  const found = await items.findByCodes(codes);
  await valuation.lockLedgers(found.map((i) => ({ projectId, itemId: i.id })));
  return new Set(found.map((i) => i.id));
}

/** A planned row as the engine will replay it once written: the same `entryFor` mapping the write uses. */
export function previewRow(row: number, movement: ImportedMovement, occurredAt: Date): PreviewFileRow {
  const { direction, specific } = entryFor(movement.entry);
  return {
    row,
    id: movement.id,
    type: movement.entry.type,
    direction,
    qty: roundQty(movement.entry.input.qty).toString(),
    unitPrice: specific.unitPrice == null ? null : String(specific.unitPrice),
    pricePending: specific.pricePending ?? false,
    sourceUnitCost: null,
    sourceMovementId: specific.sourceMovementId ?? null,
    voided: false,
    voidsMovementId: null,
    occurredAt,
    createdAt: PREVIEW_CREATED_AT,
  };
}

export function distinctKeys(keys: readonly LedgerKey[]): LedgerKey[] {
  return [...new Map(keys.map((k) => [ledgerKey(k), k])).values()];
}

/** A row the pipeline plans to write: its sheet row, item code, company day and the movement. */
export interface AcceptedRow {
  row: number;
  code: string;
  day: string;
  occurredAt: Date;
  movement: ImportedMovement;
}

/** The first and last day of the accepted rows; undefined when there is none. */
export function daysOf(accepted: readonly AcceptedRow[]): ImportDays | undefined {
  if (accepted.length === 0) return undefined;
  const days = accepted.map((a) => a.day).sort();
  return { firstDay: days[0]!, lastDay: days[days.length - 1]! };
}

/**
 * A3: every ADDED negative position of each touched ledger (`addedNegatives`) as a NEGATIVE_BALANCE
 * WARNING with `detail { balance, itemCode, day }`: on its file row (column `qty`), or on row 0 with
 * `detail.movementId` for a stored row a back-dated file row pushed below zero.
 */
export function negativeIssues(
  keys: readonly LedgerKey[],
  stored: ReadonlyMap<string, LedgerRow[]>,
  accepted: readonly AcceptedRow[],
  timezone: string,
): ImportIssue[] {
  const out: ImportIssue[] = [];
  const codeOfItem = new Map(accepted.map((a) => [a.movement.entry.input.itemId, a.code]));
  const dayOf = new Map(accepted.map((a) => [a.row, a.day]));
  for (const key of keys) {
    const file = accepted.filter((a) => a.movement.entry.input.itemId === key.itemId).map((a) => previewRow(a.row, a.movement, a.occurredAt));
    for (const neg of addedNegatives(stored.get(ledgerKey(key)) ?? [], file)) {
      const detail: Record<string, unknown> = {
        balance: neg.balance,
        itemCode: codeOfItem.get(key.itemId),
        day: neg.movementId === null ? dayOf.get(neg.row) : dayInZone(neg.occurredAt, timezone),
      };
      if (neg.movementId !== null) detail['movementId'] = neg.movementId;
      out.push(issue(neg.row, neg.movementId === null ? 'qty' : null, ImportIssueCode.NEGATIVE_BALANCE, { severity: 'WARNING', detail }));
    }
  }
  return out;
}

/**
 * D-043's write and A3's backstop, shared by the MOVEMENTS and OPENING_BALANCES imports. The caller
 * holds every touched ledger's lock and validated the rows. Writes the rows, then recomputes each
 * touched ledger once. Without `acceptNegative` the recompute is `assertNoNewNegatives` with the
 * written ids, which re-derives the added negative positions from the recomputed ledgers exactly as
 * a row-by-row write is judged (D-016): any added position then means the preview missed it, and the
 * commit is refused with 422 IMPORT_NEGATIVE_NOT_ACCEPTED `{ id, ...engine details, backstop: true }`, rolling back.
 */
export async function writeImportedLedgers(
  movements: Pick<MovementsService, 'insertImportedMovements'>,
  valuation: Pick<ValuationService, 'recompute' | 'assertNoNewNegatives'>,
  plan: { keys: readonly LedgerKey[]; rows: readonly ImportedMovement[] },
  opts: { acceptNegative: boolean; jobId: string },
): Promise<number> {
  const { acceptNegative, jobId } = opts;
  const written = await movements.insertImportedMovements(plan.rows, jobId);
  if (acceptNegative) {
    // Each ledger is told only its own rows (as import-undo does), so its earliest-row lookup reads its own ids, not the
    // whole file's. A ledger none of whose rows were written replays whole, exactly as an id list naming none of its rows
    // did before (D-195).
    const idsOf = new Map<string, string[]>();
    for (const r of plan.rows) {
      const key = ledgerKey({ projectId: r.entry.input.projectId, itemId: r.entry.input.itemId });
      const ids = idsOf.get(key);
      if (ids) ids.push(r.id);
      else idsOf.set(key, [r.id]);
    }
    for (const { projectId, itemId } of plan.keys) {
      await valuation.recompute(projectId, itemId, { movementIds: idsOf.get(ledgerKey({ projectId, itemId })) ?? [] });
    }
    return written;
  }
  try {
    await valuation.assertNoNewNegatives({ keys: plan.keys, insertedIds: plan.rows.map((r) => r.id), voidedIds: [], replaces: [] });
  } catch (error) {
    if (error instanceof DomainException && error.code === ERROR_CODES.INSUFFICIENT_STOCK) {
      throw new DomainException(ERROR_CODES.IMPORT_NEGATIVE_NOT_ACCEPTED, HttpStatus.UNPROCESSABLE_ENTITY, { id: jobId, ...error.details, backstop: true });
    }
    throw error;
  }
  return written;
}
