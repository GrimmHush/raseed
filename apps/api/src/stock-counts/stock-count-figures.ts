import { createHash } from 'node:crypto';
import { MovementDirection, roundQty, type Decimal, type MovementDirectionValue } from '@raseed/shared';

/** One counted line with what its ledger held at the moment it was counted. */
export interface CountedLine {
  lineId: string;
  counted: Decimal;
  book: Decimal;
  /** What its adjustment is worth, signed like the difference. */
  value: Decimal;
}

/** The longest a save may have been on its way: the screen gives one up after a minute. Further off is a clock that was set. */
const MAX_ON_ITS_WAY_MS = 120_000;

/**
 * When a line was counted (D-243): `agoMs` before its save was sent, never after it arrived (`now`) and never before the
 * count was started. `sentAt` is the client's reckoning of this server's time, so it may be a little past `now`: the span is
 * still taken from it, or a time read off a paper sheet would fall into the minute before.
 */
export function countedMoment({ now, sentAt, agoMs, startedAt }: { now: number; sentAt?: number; agoMs: number; startedAt: number }): Date {
  const sent = sentAt !== undefined && Math.abs(now - sentAt) <= MAX_ON_ITS_WAY_MS ? sentAt : now;
  return new Date(Math.max(Math.min(sent - agoMs, now), startedAt));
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

/**
 * What the reviewer saw, as one value the posting can compare (D-243): every counted line with its count, its difference
 * and what that is worth, whatever order they come in. A later movement that changes none of them does not change it.
 */
export function reviewKeyOf(lines: readonly CountedLine[]): string {
  const parts = lines.map((l) => `${l.lineId}:${l.counted.toFixed(3)}:${differenceOf(l).toFixed(3)}:${l.value.toFixed(2)}`).sort();
  return createHash('sha256').update(parts.join('\n')).digest('hex');
}
