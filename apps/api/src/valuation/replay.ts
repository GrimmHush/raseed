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
  /** TRANSFER_IN and RETURN_FROM_SITE enter at a cost established elsewhere (HANDOVER 7.3). */
  sourceUnitCost: Decimal.Value | null;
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
}

/** Unit costs and average costs land in a Decimal(18,4) column. */
function roundUnitCost(value: Decimal.Value): Decimal {
  return dec(value).toDecimalPlaces(UNIT_COST_DP);
}

/**
 * Whether a row changes the balance at all.
 *
 * A VOID and the row it reverses cancel, so when both are inside the replay window
 * neither contributes. A VOID whose target lies outside the window has nothing to
 * cancel against, so it applies its own reversal -- in its `direction`, which is the
 * opposite of the row it voided.
 */
function contributes(movement: LedgerMovement, idsInWindow: ReadonlySet<string>): boolean {
  if (movement.voided) return false;
  if (movement.type !== MovementType.VOID) return true;
  return movement.voidsMovementId === null || !idsInWindow.has(movement.voidsMovementId);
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
 * The running quantity and average are carried at full precision and rounded only
 * when written onto a result, so a long ledger does not accumulate rounding error.
 */
export function replay(movements: readonly LedgerMovement[]): ReplayResult {
  const idsInWindow = new Set(movements.map((m) => m.id));
  const ordered = [...movements].sort(compareMovements);

  let qty = dec(0);
  let avgCost = dec(0);
  let pricePendingCount = 0;
  const valued: ValuedMovement[] = [];

  for (const movement of ordered) {
    if (!contributes(movement, idsInWindow)) continue;

    const moveQty = dec(movement.qty);
    let unitCost: Decimal;

    if (movement.direction === MovementDirection.IN) {
      if (movement.pricePending) {
        // HANDOVER 7.3: quantity counts immediately, cost is unknown. The row
        // contributes no cost, and the caller marks the balance provisional.
        pricePendingCount += 1;
        unitCost = dec(0);
      } else {
        // TRANSFER_IN and RETURN_FROM_SITE enter at the cost established where they
        // came from; a RECEIPT or OPENING_BALANCE at the price entered on it. With
        // neither, the row enters at the current average -- 7.3's "or current avg if
        // not traceable" for RETURN_FROM_SITE (Q6). Entering at zero instead would
        // silently write off stock whose source cost went missing.
        unitCost = dec(movement.sourceUnitCost ?? movement.unitPrice ?? avgCost);
      }
      avgCost = weightedAverage({ qty, avgCost, inQty: moveQty, inUnitCost: unitCost });
      qty = qty.plus(moveQty);
    } else {
      // Outbound leaves at the average at this moment; the average itself is unchanged.
      unitCost = avgCost;
      qty = qty.minus(moveQty);
    }

    // A balance of nothing has no average cost. Keeping the old one would value the
    // next outbound at a price none of the stock on hand was bought at.
    if (qty.isZero()) avgCost = dec(0);

    valued.push({
      id: movement.id,
      unitCost: roundUnitCost(unitCost),
      totalValue: roundMoney(moveQty.times(unitCost)),
      balanceQty: roundQty(qty),
      balanceAvgCost: roundUnitCost(avgCost),
      // Derived from the quantity and average it came from, never accumulated, so a
      // cached value can never drift away from the two numbers that explain it.
      balanceValue: roundMoney(qty.times(avgCost)),
    });
  }

  return {
    movements: valued,
    qty: roundQty(qty),
    avgCost: roundUnitCost(avgCost),
    value: roundMoney(qty.times(avgCost)),
    pricePendingCount,
  };
}
