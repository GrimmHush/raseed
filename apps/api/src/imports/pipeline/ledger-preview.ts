import { replay, type LedgerMovement } from '../../valuation/replay';
import { toEngine, type LedgerRow } from '../../valuation/valuation.service';

/**
 * A row of the file as the engine will see it once written: its pre-generated id (the id the commit
 * writes, D-043), its computed `occurredAt`, and its sheet row for the issue.
 */
export interface PreviewFileRow extends LedgerMovement {
  row: number;
}

/** One ADDED negative position (A3): on a file row, or on row 0 naming an existing movement. */
export interface AddedNegative {
  /** The sheet row of a file row; 0 for an existing row. */
  row: number;
  /** The existing movement's id; null for a file row. */
  movementId: string | null;
  /** The running balance after the row, as stored (`roundQty`). */
  balance: string;
  occurredAt: Date;
}

/**
 * The `createdAt` the preview gives every file row: later than any stored row's. The rows are
 * written in the commit's transaction, after every row already in the ledger, so on an `occurredAt`
 * tie with an existing row they sort after it (`compareMovements`: occurredAt, createdAt, id). File
 * rows never tie with each other: their `occurredAt` differ by their position (D-043).
 */
export const PREVIEW_CREATED_AT = new Date(8_640_000_000_000_000);

/**
 * A3, pure. One ledger replayed twice with the engine's `replay`: the existing rows alone (before) and
 * with the file's rows (after). Every position in the after-verdict that is not in the before-verdict
 * is ADDED, positions being movement ids as D-016 defines them and `assertNoNewNegatives` diffs them:
 * - a file row below zero is always added (its id is new), on its own sheet row, inbound or not;
 * - an existing row that was not negative before and is now (a back-dated file row pushed it under)
 *   is added, reported on row 0 with its `movementId`;
 * - an existing row negative before stays negative, known, and is not reported again.
 * `existing` is every stored row of the ledger, voided ones and VOID rows included (the engine's
 * void rule needs both), in the shape `ValuationService.readLedger` returns. Results are in ledger order.
 */
export function addedNegatives(existing: readonly LedgerRow[], file: readonly PreviewFileRow[]): AddedNegative[] {
  const engineRows = toEngine(existing);
  const before = replay(engineRows);
  const after = replay([...engineRows, ...file.map(({ row: _row, ...m }) => m)]);
  const known = new Set(before.negativeAt);
  const fileById = new Map(file.map((f) => [f.id, f]));
  const existingById = new Map(existing.map((r) => [r.id, r]));
  const balanceOf = new Map(after.movements.map((m) => [m.id, m.balanceQty.toString()]));
  return after.negativeAt
    .filter((id) => !known.has(id))
    .map((id) => {
      const f = fileById.get(id);
      if (f) return { row: f.row, movementId: null, balance: balanceOf.get(id)!, occurredAt: f.occurredAt };
      return { row: 0, movementId: id, balance: balanceOf.get(id)!, occurredAt: existingById.get(id)!.occurredAt };
    });
}
