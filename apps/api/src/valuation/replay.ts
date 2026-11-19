import {
  Decimal,
  MovementDirection,
  MovementType,
  UNIT_COST_DP,
  dec,
  roundMoney,
  roundQty,
  weightedAverage,
  type MovementDirectionValue,
  type MovementTypeValue,
} from '@raseed/shared';
import { compareMovements, type MovementOrderKey } from './movement-order';

/**
 * One row of the append-only movement ledger, as the valuation engine reads it
 * (HANDOVER section 7.2). Hand-written rather than Prisma-generated so the engine
 * stays a pure function with no database in its type signature.
 */
export interface LedgerMovement extends MovementOrderKey {
  id: string;
  type: MovementTypeValue;
  /** Persisted per row, because ADJUSTMENT and VOID are not fixed by type (D-010). */
  direction: MovementDirectionValue;
  /** Always positive (D-010); `direction` carries the sign. */
  qty: Decimal.Value;
  /** Entered price for inbound rows. Null when pricePending, or for outbound rows. */
  unitPrice: Decimal.Value | null;
  pricePending: boolean;
  /**
   * The entry cost a TRANSFER_IN carries from its source project, written by the transfer
   * (D-018). A RETURN_FROM_SITE does not use a stored copy: see `sourceMovementId`.
   */
  sourceUnitCost: Decimal.Value | null;
  /**
   * The movement this row took its cost from. For a RETURN_FROM_SITE, the issue it names: the
   * return enters at that issue's cost as replayed in this same fold (D-019).
   */
  sourceMovementId: string | null;
  voided: boolean;
  /** The movement this row reverses, for VOID. */
  voidsMovementId: string | null;
}

export interface ValuedMovement {
  id: string;
  unitCost: Decimal;
  totalValue: Decimal;
  /** Running balance AFTER this movement -- what the item card's balance column shows. */
  balanceQty: Decimal;
  balanceAvgCost: Decimal;
  balanceValue: Decimal;
}

export interface ReplayResult {
  movements: ValuedMovement[];
  qty: Decimal;
  avgCost: Decimal;
  value: Decimal;
  /** Non-zero means this balance is provisional (HANDOVER 7.3). */
  pricePendingCount: number;
  /**
   * Ids of the movements that left the running balance below zero, in replay order.
   *
   * Non-empty means the ledger is physically impossible, most often a back-dated
   * outbound that exceeds the balance at its own date. Reported rather than thrown
   * because the engine's callers need opposite things from it: a write path rejects
   * such a ledger (INSUFFICIENT_STOCK), a read path renders the item card with a flag,
   * and the pilot import reports it as a data defect (HANDOVER 14: defects are
   * "reported, not silently fixed"). Each id's `balanceQty` in `movements` says how far
   * below zero it went.
   */
  negativeAt: string[];
}

/** Unit costs and average costs land in a Decimal(18,4) column. */
function roundUnitCost(value: Decimal.Value): Decimal {
  return dec(value).toDecimalPlaces(UNIT_COST_DP);
}

/**
 * The ids that a live VOID row in this window reverses.
 *
 * A VOID row that is itself voided has been undone and reverses nothing, so the
 * movement it pointed at stands.
 */
function voidTargets(movements: readonly LedgerMovement[]): ReadonlySet<string> {
  const targets = new Set<string>();
  for (const m of movements) {
    if (!m.voided && m.type === MovementType.VOID && m.voidsMovementId !== null) {
      targets.add(m.voidsMovementId);
    }
  }
  return targets;
}

/**
 * Whether a row changes the balance at all.
 *
 * Being voided is the **union** of the two fields that record it: the row's own
 * `voided` flag, and a live VOID row in this window pointing at it. The union rather
 * than an assumption that the two agree, because if a write path ever inserts the VOID
 * without flipping the flag, trusting the flag alone would skip the VOID as a cancelled
 * pair while still counting the row it voids in full -- the void would do nothing, and
 * the error would compound forward through every later movement.
 *
 * A VOID and the row it reverses cancel, so when both are inside the window neither
 * contributes. A VOID whose target lies outside the window has nothing to cancel
 * against, so it applies its own reversal -- in its `direction`, which is the opposite
 * of the row it voided.
 */
function contributes(
  movement: LedgerMovement,
  idsInWindow: ReadonlySet<string>,
  voidedInWindow: ReadonlySet<string>,
): boolean {
  if (movement.voided || voidedInWindow.has(movement.id)) return false;
  if (movement.type !== MovementType.VOID) return true;
  return movement.voidsMovementId === null || !idsInWindow.has(movement.voidsMovementId);
}

/**
 * The unit cost a priced inbound row enters at: the first of these that applies.
 *
 *  1. A RETURN_FROM_SITE that names an issue this fold has already valued takes that issue's
 *     cost -- the stock coming back is the stock that left, at what it left at (HANDOVER 7.3,
 *     D-019). The cost is read from the fold itself rather than from a copy stored on the
 *     return, so a late price on an earlier receipt, which revalues the issue, revalues the
 *     return in the same replay; a stored copy would need a second write path to keep it true.
 *     The issue is in `costById` only if it contributed and was replayed BEFORE the return,
 *     which is why the write path requires the return's `occurredAt` to be no earlier than the
 *     issue's. A voided issue, or one this window cannot see, falls through to the average.
 *  2. `sourceUnitCost`: the cost a TRANSFER_IN carries from its source project (D-018).
 *  3. `unitPrice`: the price entered on a RECEIPT or OPENING_BALANCE.
 *  4. The running average -- 7.3's "or current avg if not traceable" for RETURN_FROM_SITE
 *     (Q6). Entering at zero instead would silently write off stock whose source cost went
 *     missing.
 *
 * The caller has already handled `pricePending`, which enters at zero ahead of all four.
 */
function inboundCost(
  movement: LedgerMovement,
  costById: ReadonlyMap<string, Decimal>,
  avgCost: Decimal,
): Decimal {
  if (movement.type === MovementType.RETURN_FROM_SITE && movement.sourceMovementId !== null) {
    const issueCost = costById.get(movement.sourceMovementId);
    if (issueCost !== undefined) return issueCost;
  }
  return dec(movement.sourceUnitCost ?? movement.unitPrice ?? avgCost);
}

/**
 * Values an ordered movement ledger with the moving weighted average of
 * HANDOVER section 7.3, returning each movement's unit cost and total value plus
 * the balance it left behind.
 *
 * Pure and synchronous: the same rows always produce the same numbers, in any input
 * order, which is what makes replay after a back-dated or newly priced movement safe
 * to run. Sorts a copy; never mutates its input.
 *
 * Total: every orderable ledger of well-formed rows produces a result, and nothing here
 * throws. A balance that goes below zero is a possible ledger state (a back-dated
 * outbound reorders ahead of the receipt that covered it) and is reported in
 * `negativeAt` for the caller to act on, not raised.
 *
 * The running quantity and average are carried at full precision for the whole fold, so
 * a long ledger does not accumulate rounding error; rounding happens only on the way
 * out, where every money figure is derived from the rounded unit cost stored beside it.
 */
export function replay(movements: readonly LedgerMovement[]): ReplayResult {
  const idsInWindow = new Set(movements.map((m) => m.id));
  const voidedInWindow = voidTargets(movements);
  const ordered = [...movements].sort(compareMovements);

  let qty = dec(0);
  let avgCost = dec(0);
  let pricePendingCount = 0;
  const negativeAt: string[] = [];
  const valued: ValuedMovement[] = [];
  // The unrounded unit cost of every row that has contributed so far, so a later row can take
  // its cost from an earlier one in the same fold (D-019). Only contributing rows are entered:
  // a voided issue never left the store, so it has no cost to give back to a return.
  const costById = new Map<string, Decimal>();

  for (const movement of ordered) {
    if (!contributes(movement, idsInWindow, voidedInWindow)) continue;

    const moveQty = dec(movement.qty);
    let unitCost: Decimal;

    if (movement.direction === MovementDirection.IN) {
      if (movement.pricePending) {
        // HANDOVER 7.3: quantity counts immediately, cost is unknown. The row
        // contributes no cost, and the caller marks the balance provisional.
        pricePendingCount += 1;
        unitCost = dec(0);
      } else {
        unitCost = inboundCost(movement, costById, avgCost);
      }
      // A balance below zero contributes no cost basis: the stock that went out before
      // it arrived left at a cost nobody knows, so the arriving stock sets the average
      // on its own rather than being averaged against a negative quantity.
      const basisQty = qty.lessThan(0) ? dec(0) : qty;
      avgCost = weightedAverage({
        qty: basisQty,
        avgCost,
        inQty: moveQty,
        inUnitCost: unitCost,
      });
      qty = qty.plus(moveQty);
    } else {
      // Outbound leaves at the average at this moment; the average itself is unchanged.
      unitCost = avgCost;
      qty = qty.minus(moveQty);
    }

    costById.set(movement.id, unitCost);

    if (qty.lessThan(0)) negativeAt.push(movement.id);

    // A balance of nothing has no average cost. Keeping the old one would value the
    // next outbound at a price none of the stock on hand was bought at.
    if (qty.isZero()) avgCost = dec(0);

    // One rounding rule, for both pairs this row stores: every money figure is derived
    // from the rounded unit cost printed beside it, so any pair a user can see
    // multiplies out by hand. HANDOVER 7.3 persists the cost and the value together, and
    // two stored numbers that disagree cost more trust than a cent of accuracy. The
    // values are still *derived* rather than accumulated from earlier rows, so a cached
    // balance can never drift from the quantity and average it describes.
    const storedUnitCost = roundUnitCost(unitCost);
    const storedAvgCost = roundUnitCost(avgCost);

    valued.push({
      id: movement.id,
      unitCost: storedUnitCost,
      totalValue: roundMoney(moveQty.times(storedUnitCost)),
      balanceQty: roundQty(qty),
      balanceAvgCost: storedAvgCost,
      balanceValue: roundMoney(qty.times(storedAvgCost)),
    });
  }

  // The ItemBalance row this ledger leaves behind, under the same rule as each movement:
  // qty x the average stored beside it reproduces the value stored beside them both.
  const finalAvgCost = roundUnitCost(avgCost);

  return {
    movements: valued,
    qty: roundQty(qty),
    avgCost: finalAvgCost,
    value: roundMoney(qty.times(finalAvgCost)),
    pricePendingCount,
    negativeAt,
  };
}
