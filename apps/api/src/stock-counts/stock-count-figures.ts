import { createHash } from 'node:crypto';
import { MovementDirection, dec, roundMoney, roundQty, type Decimal, type MovementDirectionValue } from '@raseed/shared';

/** One counted line with what its ledger held at the moment it was counted. */
export interface CountedLine {
  lineId: string;
  counted: Decimal;
  book: Decimal;
}

/** Counted less book: below zero, less was found than the books say. */
export function differenceOf(line: Pick<CountedLine, 'counted' | 'book'>): Decimal {
  return roundQty(line.counted.minus(line.book));
}

/** The adjustment that makes the book equal the count; null when it already does. */
export function adjustmentFor(line: Pick<CountedLine, 'counted' | 'book'>): { direction: MovementDirectionValue; qty: Decimal } | null {
  const difference = differenceOf(line);
  if (difference.isZero()) return null;
  return { direction: difference.isPositive() ? MovementDirection.IN : MovementDirection.OUT, qty: difference.abs() };
}

/** A difference at a unit cost, signed like the difference. */
export function valueOf(difference: Decimal, unitCost: Decimal.Value): Decimal {
  return roundMoney(difference.times(dec(unitCost)));
}

/**
 * What the reviewer saw, as one value the posting can compare (D-243): every counted line with its count and its
 * difference, whatever order they come in. A later movement that changes no difference does not change it.
 */
export function reviewKeyOf(lines: readonly CountedLine[]): string {
  const parts = lines.map((l) => `${l.lineId}:${l.counted.toFixed(3)}:${differenceOf(l).toFixed(3)}`).sort();
  return createHash('sha256').update(parts.join('\n')).digest('hex');
}
