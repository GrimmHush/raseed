/** The fields the ledger's total order is defined on (HANDOVER section 7.3). */
export interface MovementOrderKey {
  id: string;
  /** Business date the user chose. */
  occurredAt: Date;
  /** Server insert time. */
  createdAt: Date;
}

/**
 * Orders a ledger by `occurredAt`, then `createdAt`, then `id`
 * (HANDOVER section 7.3).
 *
 * The `id` tie-break is what makes replay deterministic. Returning 0 for a genuine
 * tie would leave the order to `Array#sort`'s stability, which is input order, so
 * the same ledger would value differently depending on how its rows were read.
 * Ids are uuid v4, so the order between two otherwise identical rows is arbitrary
 * but stable, which is all determinism needs.
 */
export function compareMovements(a: MovementOrderKey, b: MovementOrderKey): number {
  const byOccurred = a.occurredAt.getTime() - b.occurredAt.getTime();
  if (byOccurred !== 0) return byOccurred;
  const byCreated = a.createdAt.getTime() - b.createdAt.getTime();
  if (byCreated !== 0) return byCreated;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
