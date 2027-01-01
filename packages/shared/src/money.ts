import Decimal from 'decimal.js';

// Half-up (away from zero on a tie) matches how invoices and the client's spreadsheets round. Every rounding in the
// valuation goes through the rounders below, so this one line is the mode (C1, D-118); changing it later is a code
// change, not a migration.
Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export const MONEY_DP = 2;
export const QTY_DP = 3;
/** D-236: a movement's quantity stays under 1,000,000,000, so a barcode scanned into the field is refused. */
export const QTY_INTEGER_DIGITS = 9;
/** Scale of unit price / unit cost / average cost columns, Decimal(18,4). */
export const UNIT_COST_DP = 4;

/**
 * The only way to construct a Decimal in this codebase. Rejects NaN and
 * Infinity at the boundary so a bad value fails where it enters rather than
 * surfacing later as a NaN balance in the ledger.
 */
export function dec(value: Decimal.Value): Decimal {
  let d: Decimal;
  try {
    d = value instanceof Decimal ? value : new Decimal(value);
  } catch {
    // decimal.js throws its own DecimalError for unparseable strings; normalise it.
    throw new TypeError(`dec(): ${String(value)} is not a finite number`);
  }
  if (!d.isFinite()) throw new TypeError(`dec(): ${String(value)} is not a finite number`);
  return d;
}

export function addMoney(...values: Decimal.Value[]): Decimal {
  return values.reduce<Decimal>((sum, v) => sum.plus(dec(v)), dec(0));
}

export function mulMoney(a: Decimal.Value, b: Decimal.Value): Decimal {
  return dec(a).times(dec(b));
}

export function roundMoney(value: Decimal.Value): Decimal {
  return dec(value).toDecimalPlaces(MONEY_DP);
}

export function roundQty(value: Decimal.Value): Decimal {
  return dec(value).toDecimalPlaces(QTY_DP);
}

/**
 * A unit price, unit cost or average cost at the scale it is stored, Decimal(18,4) (D-013). The one rounder for them
 * (C1, D-118): the replay, a late price entry, a correction's comparison and the stock figures all call it.
 */
export function roundUnitCost(value: Decimal.Value): Decimal {
  return dec(value).toDecimalPlaces(UNIT_COST_DP);
}

export interface WeightedAverageArgs {
  /** Quantity currently on hand. */
  qty: Decimal.Value;
  /** Current moving weighted average unit cost. */
  avgCost: Decimal.Value;
  /** Incoming quantity. */
  inQty: Decimal.Value;
  /** Unit cost of the incoming quantity. */
  inUnitCost: Decimal.Value;
}

/**
 * Moving weighted average cost (HANDOVER section 7.3):
 *   newAvg = (qty * avg + inQty * inUnitCost) / (qty + inQty)
 *
 * Pure and total: every input combination returns a Decimal or throws. Never
 * returns NaN, because a NaN average silently corrupts every later valuation.
 */
export function weightedAverage(args: WeightedAverageArgs): Decimal {
  const qty = dec(args.qty);
  const avgCost = dec(args.avgCost);
  const inQty = dec(args.inQty);
  const inUnitCost = dec(args.inUnitCost);

  if (inQty.isNegative()) throw new RangeError('weightedAverage(): inQty must not be negative');
  if (qty.isNegative()) throw new RangeError('weightedAverage(): qty must not be negative');

  const totalQty = qty.plus(inQty);
  if (totalQty.isZero()) return dec(0);
  if (inQty.isZero()) return avgCost;
  if (qty.isZero()) return inUnitCost;

  return qty.times(avgCost).plus(inQty.times(inUnitCost)).dividedBy(totalQty);
}

export { Decimal };
