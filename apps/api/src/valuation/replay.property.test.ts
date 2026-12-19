import fc from 'fast-check';
import {
  MovementDirection,
  MovementType,
  dec,
  roundMoney,
  type MovementDirectionValue,
  type MovementTypeValue,
} from '@raseed/shared';
import {
  WHOLE_LEDGER,
  ZERO_STATE,
  replay,
  replayFrom,
  voidTargets,
  type LedgerMovement,
  type LedgerState,
  type ReplayContext,
  type ReplayFromResult,
  type ReplayResult,
  type StateAt,
} from './replay';

/**
 * Properties of the valuation replay (M15 Task 14, audit-11 C3), each checked on 10,000 generated ledgers.
 *
 * The seed is fixed and printed in every title, so a red run is reproduced by running this file again; fast-check's
 * own failure message adds the shrunk counterexample and its `path`. Every number is generated as an integer count
 * of thousandths (quantity) or ten-thousandths (price) and written out as a decimal string, so no float enters the
 * valuation (D-118's lint holds in this folder) and every row is one the API could have stored: quantity at 3 places
 * and at least 0.001, price at 4 places and at least zero.
 */
const SEED = 20_261_214;
const RUNS = 10_000;
const params = { seed: SEED, numRuns: RUNS };
/** Per property. 10,000 replays of up to 25 rows take seconds; the unit suite's 15 s backstop is too tight for six. */
const TIMEOUT_MS = 300_000;

/**
 * Runs `property` under the fixed seed. Fails with fast-check's own report (the shrunk counterexample, the seed and
 * the path to replay it) if any case fails, and otherwise unless exactly RUNS cases ran and held: a case a
 * precondition (`fc.pre`) skipped is replaced, not counted, so every property is checked on 10,000 real ledgers.
 */
function holds<Ts>(property: fc.IProperty<Ts>): void {
  const details = fc.check(property, params);
  if (details.failed) throw new Error(fc.defaultReportMessage(details));
  expect(details.numRuns).toBe(RUNS);
}

/** A non-negative integer count of 10^-dp units as a fixed-point string: (12345, 3) is '12.345'. */
function fixed(units: number, dp: number): string {
  const digits = units.toString().padStart(dp + 1, '0');
  return `${digits.slice(0, -dp)}.${digits.slice(-dp)}`;
}

/** A 3-place quantity string as thousandths, for the test's own bigint running balance. */
function milli(qty: LedgerMovement['qty']): bigint {
  const [whole = '0', frac = ''] = qty.toString().split('.');
  return BigInt(whole) * 1000n + BigInt(frac.padEnd(3, '0').slice(0, 3));
}

const day = (n: number) => new Date(Date.UTC(2026, 0, n));
const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n));

type Kind =
  | 'RECEIPT'
  | 'OPENING_BALANCE'
  | 'RETURN_FROM_SITE'
  | 'TRANSFER_IN'
  | 'ADJUSTMENT_IN'
  | 'ISSUE'
  | 'RETURN_TO_SUPPLIER'
  | 'ADJUSTMENT_OUT';

const KIND_TYPE: Record<Kind, [MovementTypeValue, MovementDirectionValue]> = {
  RECEIPT: [MovementType.RECEIPT, MovementDirection.IN],
  OPENING_BALANCE: [MovementType.OPENING_BALANCE, MovementDirection.IN],
  RETURN_FROM_SITE: [MovementType.RETURN_FROM_SITE, MovementDirection.IN],
  TRANSFER_IN: [MovementType.TRANSFER_IN, MovementDirection.IN],
  ADJUSTMENT_IN: [MovementType.ADJUSTMENT, MovementDirection.IN],
  ISSUE: [MovementType.ISSUE, MovementDirection.OUT],
  RETURN_TO_SUPPLIER: [MovementType.RETURN_TO_SUPPLIER, MovementDirection.OUT],
  ADJUSTMENT_OUT: [MovementType.ADJUSTMENT, MovementDirection.OUT],
};

interface RowSpec {
  kind: Kind;
  qtyMilli: number;
  priceUnits: number;
  /** RECEIPT only: entered without a price. */
  pending: boolean;
  /** RECEIPT only, when pending: a price left on the pending row (a half-applied update), which must not count. */
  stalePrice: boolean;
  /** ADJUSTMENT_IN, RETURN_FROM_SITE and TRANSFER_IN: no cost of their own, so they enter at the running average. */
  noCost: boolean;
  /**
   * RETURN_FROM_SITE only (T14 minor): the return names an ISSUE of the ledger (`sourceMovementId`, D-019), the
   * `source`-th one, whichever it is: earlier, later, voided or dropped, so the issue-cost branch and its fall-throughs
   * are both generated.
   */
  namesIssue: boolean;
  source: number;
  /** Few days and few seconds, so ties on occurredAt and on createdAt are common. */
  day: number;
  second: number;
}

const rowSpec: fc.Arbitrary<RowSpec> = fc.record({
  kind: fc.constantFrom<Kind>(
    'RECEIPT',
    'RECEIPT',
    'OPENING_BALANCE',
    'RETURN_FROM_SITE',
    'RETURN_FROM_SITE',
    'TRANSFER_IN',
    'ADJUSTMENT_IN',
    'ISSUE',
    'ISSUE',
    'RETURN_TO_SUPPLIER',
    'ADJUSTMENT_OUT',
  ),
  // 0.001 to 500.000, with the small end weighted in so 3-place fractions are common.
  qtyMilli: fc.oneof(fc.integer({ min: 1, max: 1_000 }), fc.integer({ min: 1, max: 500_000 })),
  // 0.0000 to 5,000.0000, zero (a free delivery) included.
  priceUnits: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 99 }), fc.integer({ min: 0, max: 50_000_000 })),
  pending: fc.boolean(),
  stalePrice: fc.boolean(),
  noCost: fc.boolean(),
  namesIssue: fc.boolean(),
  source: fc.nat(),
  day: fc.integer({ min: 1, max: 6 }),
  second: fc.integer({ min: 0, max: 4 }),
});

/** A hand-placed row's defaults; each use overrides the kind, the date and what it needs. */
const FIXED_ROW: RowSpec = {
  kind: 'ISSUE',
  qtyMilli: 1,
  priceUnits: 0,
  pending: false,
  stalePrice: false,
  noCost: false,
  namesIssue: false,
  source: 0,
  day: 1,
  second: 0,
};

function toRow(spec: RowSpec, index: number): LedgerMovement {
  const [type, direction] = KIND_TYPE[spec.kind];
  const price = fixed(spec.priceUnits, 4);
  let unitPrice: string | null = null;
  let sourceUnitCost: string | null = null;
  let pricePending = false;
  if (direction === MovementDirection.IN) {
    if (spec.kind === 'RECEIPT' && spec.pending) {
      pricePending = true;
      unitPrice = spec.stalePrice ? price : null;
    } else if (spec.kind === 'TRANSFER_IN') {
      // A transfer carries its source project's cost (D-018), or none when the source's cost was not known.
      sourceUnitCost = spec.noCost ? null : price;
    } else if ((spec.kind === 'ADJUSTMENT_IN' || spec.kind === 'RETURN_FROM_SITE') && spec.noCost) {
      unitPrice = null;
    } else {
      unitPrice = price;
    }
  }
  return {
    id: `m${index.toString().padStart(3, '0')}`,
    type,
    direction,
    qty: fixed(spec.qtyMilli, 3),
    unitPrice,
    pricePending,
    sourceUnitCost,
    sourceMovementId: null,
    voided: false,
    voidsMovementId: null,
    occurredAt: day(spec.day),
    createdAt: at(spec.second),
  };
}

/** A VOID row as `CorrectionsService.voidMovement` writes it: same quantity, opposite direction. */
function voidRow(target: LedgerMovement, id: string, when: { day: number; second: number }): LedgerMovement {
  return {
    id,
    type: MovementType.VOID,
    direction: target.direction === MovementDirection.IN ? MovementDirection.OUT : MovementDirection.IN,
    qty: target.qty,
    unitPrice: null,
    pricePending: false,
    sourceUnitCost: null,
    sourceMovementId: null,
    voided: false,
    voidsMovementId: target.id,
    occurredAt: day(when.day),
    createdAt: at(when.second),
  };
}

interface VoidSpec {
  target: number;
  /** The write path flips the target's flag; the replay must also honour a VOID whose flag flip went missing. */
  flagFlipped: boolean;
  day: number;
  second: number;
}

const voidSpec: fc.Arbitrary<VoidSpec> = fc.record({
  target: fc.nat(),
  flagFlipped: fc.boolean(),
  day: fc.integer({ min: 1, max: 6 }),
  second: fc.integer({ min: 0, max: 4 }),
});

/** Whether a row is a live, non-VOID row no VOID in the ledger points at: one that may be voided. */
function voidable(ledger: readonly LedgerMovement[]): LedgerMovement[] {
  const targeted = new Set(ledger.filter((m) => m.type === MovementType.VOID && !m.voided).map((m) => m.voidsMovementId));
  return ledger.filter((m) => m.type !== MovementType.VOID && !m.voided && !targeted.has(m.id));
}

/** Appends a VOID for `target`, flipping its flag when asked. Never mutates `ledger`. */
function withVoid(ledger: readonly LedgerMovement[], target: LedgerMovement, spec: VoidSpec, id: string): LedgerMovement[] {
  return [
    ...ledger.map((m) => (m.id === target.id && spec.flagFlipped ? { ...m, voided: true } : m)),
    voidRow(target, id, spec),
  ];
}

/** Any ledger: priced, pending, average-cost and outbound rows, ties, back-dating, and void pairs. May go negative. */
const ledgerArb: fc.Arbitrary<LedgerMovement[]> = fc
  .tuple(fc.array(rowSpec, { minLength: 1, maxLength: 20 }), fc.array(voidSpec, { maxLength: 5 }))
  .map(([specs, voids]) => {
    let ledger = specs.map(toRow);
    const issues = ledger.filter((m) => m.type === MovementType.ISSUE);
    ledger = ledger.map((m, i) =>
      m.type === MovementType.RETURN_FROM_SITE && specs[i]!.namesIssue && issues.length > 0
        ? { ...m, sourceMovementId: issues[specs[i]!.source % issues.length]!.id }
        : m,
    );
    voids.forEach((spec, i) => {
      const candidates = voidable(ledger);
      if (candidates.length === 0) return;
      ledger = withVoid(ledger, candidates[spec.target % candidates.length]!, spec, `v${i}`);
    });
    return ledger;
  });

/** The ledger order of HANDOVER 7.3, written out again here so the oracle does not share movement-order.ts. */
function byLedgerOrder(a: LedgerMovement, b: LedgerMovement): number {
  const occurred = a.occurredAt.getTime() - b.occurredAt.getTime();
  if (occurred !== 0) return occurred;
  const created = a.createdAt.getTime() - b.createdAt.getTime();
  if (created !== 0) return created;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** The ids a VOID pair takes out: the target (flag or live VOID) and the VOID itself. Window-complete ledgers only. */
function cancelled(ledger: readonly LedgerMovement[]): Set<string> {
  const out = new Set<string>();
  for (const m of ledger) {
    if (m.voided) out.add(m.id);
    if (m.type === MovementType.VOID && !m.voided && m.voidsMovementId !== null) {
      out.add(m.id);
      out.add(m.voidsMovementId);
    }
  }
  return out;
}

/** The test's own running balance in thousandths, in ledger order, over the rows that count. Not `replay`. */
function balanceMilli(ledger: readonly LedgerMovement[]): bigint {
  const out = cancelled(ledger);
  let balance = 0n;
  for (const m of ledger) {
    if (out.has(m.id)) continue;
    balance += m.direction === MovementDirection.IN ? milli(m.qty) : -milli(m.qty);
  }
  return balance;
}

/**
 * Makes a ledger physically possible without consulting `replay`: walks it in ledger order with a bigint balance and
 * cuts every outbound row that would take the balance below zero down to what is on hand, dropping it when nothing
 * is. Void pairs stay (they contribute nothing), so the result still has back-dating, ties and voids in it.
 */
function feasible(ledger: readonly LedgerMovement[]): LedgerMovement[] {
  const out = cancelled(ledger);
  const ordered = [...ledger].sort(byLedgerOrder);
  const kept: LedgerMovement[] = [];
  let balance = 0n;
  for (const m of ordered) {
    if (out.has(m.id)) {
      kept.push(m);
      continue;
    }
    const q = milli(m.qty);
    if (m.direction === MovementDirection.IN) {
      balance += q;
      kept.push(m);
    } else if (balance === 0n) {
      continue;
    } else if (q > balance) {
      kept.push({ ...m, qty: qtyFromMilli(balance) });
      balance = 0n;
    } else {
      balance -= q;
      kept.push(m);
    }
  }
  return kept;
}

/** A non-negative bigint count of thousandths as a 3-place quantity string. */
function qtyFromMilli(value: bigint): string {
  return `${value / 1000n}.${(value % 1000n).toString().padStart(3, '0')}`;
}

/**
 * HANDOVER 7.3's moving weighted average written out plainly, in Decimal, as a reference the replay is checked
 * against. It shares no code with `replay` or `weightedAverage`, and it handles feasible ledgers only (the balance
 * never goes below zero), so it needs none of the replay's negative-balance rules. Per contributing row: the unit cost
 * it moved at and the average it left, both at 4 places; and the final quantity, average and value.
 */
function referenceValuation(ledger: readonly LedgerMovement[]) {
  const out = cancelled(ledger);
  let qty = dec(0);
  let avg = dec(0);
  const rows: string[] = [];
  // The cost each counted row moved at, so far: a return takes the cost of the issue it names when that issue has
  // already moved (D-019, T14 minor); an issue later in the ledger, voided or gone is not here, and the return falls
  // through to its own cost, else the average.
  const movedAt = new Map<string, typeof avg>();
  for (const m of [...ledger].sort(byLedgerOrder)) {
    if (out.has(m.id)) continue;
    const q = dec(m.qty);
    let cost: typeof avg;
    if (m.direction === MovementDirection.IN) {
      // Pending enters at nothing; a return at its issue's cost; otherwise the cost carried in (a transfer), its own
      // price, else (no cost of its own) the average on hand.
      const own = m.sourceUnitCost ?? m.unitPrice;
      const issueCost = m.type === MovementType.RETURN_FROM_SITE && m.sourceMovementId !== null ? movedAt.get(m.sourceMovementId) : undefined;
      cost = m.pricePending ? dec(0) : issueCost !== undefined ? issueCost : own === null ? avg : dec(own);
      const onHandCost = qty.times(avg);
      qty = qty.plus(q);
      avg = onHandCost.plus(q.times(cost)).dividedBy(qty);
    } else {
      cost = avg;
      qty = qty.minus(q);
      if (qty.isZero()) avg = dec(0);
    }
    movedAt.set(m.id, cost);
    rows.push(`${m.id} ${cost.toFixed(4)} ${avg.toFixed(4)}`);
  }
  const avgStored = avg.toFixed(4);
  return { rows, qty: qty.toFixed(3), avgCost: avgStored, value: qty.times(avgStored).toFixed(2) };
}

/** Everything a replay stores or reports, as fixed-place strings, so two results compare exactly. */
function snapshot(result: ReplayResult) {
  return {
    movements: result.movements.map((m) =>
      [m.id, m.unitCost.toFixed(4), m.totalValue.toFixed(2), m.balanceQty.toFixed(3), m.balanceAvgCost.toFixed(4), m.balanceValue.toFixed(2)].join(' '),
    ),
    qty: result.qty.toFixed(3),
    avgCost: result.avgCost.toFixed(4),
    value: result.value.toFixed(2),
    pricePendingCount: result.pricePendingCount,
    negativeAt: result.negativeAt,
  };
}

/**
 * Lowers `split` until no RETURN_FROM_SITE at or after it names a row before it. A return takes its issue's cost only
 * from the fold it is replayed in (D-019), so a resumed fold starts at or before every issue its returns name.
 */
function backPastReturnSources(rows: readonly LedgerMovement[], split: number): number {
  let s = split;
  for (;;) {
    const before = new Set(rows.slice(0, s).map((r) => r.id));
    const named = rows
      .slice(s)
      .some((r) => r.type === MovementType.RETURN_FROM_SITE && r.sourceMovementId !== null && before.has(r.sourceMovementId));
    if (!named) return s;
    s -= 1;
  }
}

/** What a window of `rows` must know about the rest of the ledger, worked out here without `replayFrom`. */
function contextIn(rows: readonly LedgerMovement[], window: readonly LedgerMovement[]): ReplayContext {
  const reversedAnywhere = voidTargets(rows);
  const ledgerIds = new Set(rows.map((r) => r.id));
  return {
    reversed: new Set(window.filter((r) => reversedAnywhere.has(r.id)).map((r) => r.id)),
    voidsOfLedgerRows: new Set(
      window
        .filter((r) => r.type === MovementType.VOID && r.voidsMovementId !== null && ledgerIds.has(r.voidsMovementId))
        .map((r) => r.id),
    ),
    checkpointEvery: null,
  };
}

/** The state after the last row of `window` the whole fold (checkpointing every row) counted, if any. */
function lastStateIn(whole: ReplayFromResult, window: readonly LedgerMovement[]): LedgerState | undefined {
  const ids = new Set(window.map((r) => r.id));
  return [...whole.checkpoints].reverse().find((c) => ids.has(c.id))?.state;
}

/** A state as text, the average with every digit as a checkpoint stores it (D-013). */
const stateText = (s: LedgerState) => `${s.qty.toFixed()} ${s.avgCost.toFixed()} ${s.pricePendingCount} ${s.rowsFolded}`;
const cpText = (c: StateAt) => `${c.id} ${stateText(c.state)}`;

describe(`replayFrom properties (fast-check, seed ${SEED}, ${RUNS / 10} runs)`, () => {
  it(
    `replayFrom from any split equals the whole replay's tail (seed ${SEED})`,
    () => {
      fc.assert(
        fc.property(ledgerArb, fc.nat(), (rows0, cut) => {
          const rows = [...rows0].sort(byLedgerOrder);
          const whole = replayFrom(ZERO_STATE, rows, { ...WHOLE_LEDGER, checkpointEvery: 1 });
          const wholeK3 = replayFrom(ZERO_STATE, rows, { ...WHOLE_LEDGER, checkpointEvery: 3 });
          for (let split = 0; split <= rows.length; split++) {
            const s = backPastReturnSources(rows, split);
            const prefixIds = new Set(rows.slice(0, s).map((r) => r.id));
            const window = rows.slice(s, s + (cut % (rows.length - s + 1)));
            const at = [...whole.checkpoints].reverse().find((c) => prefixIds.has(c.id))?.state ?? ZERO_STATE;
            const tail = replayFrom(at, window, { ...contextIn(rows, window), checkpointEvery: 3 });
            const ids = new Set(window.map((r) => r.id));
            expect(snapshot(tail).movements).toEqual(snapshot(whole).movements.filter((m) => ids.has(m.split(' ')[0]!)));
            expect(stateText(tail.final)).toEqual(stateText(lastStateIn(whole, window) ?? at));
            expect(tail.checkpoints.map(cpText)).toEqual(wholeK3.checkpoints.filter((c) => ids.has(c.id)).map(cpText));
          }
        }),
        { seed: SEED, numRuns: RUNS / 10 },
      );
    },
    TIMEOUT_MS,
  );
});

describe(`replay properties (fast-check, seed ${SEED}, ${RUNS} runs each)`, () => {
  it(
    `gives the same answer in any input order (seed ${SEED})`,
    () => {
      const arb = ledgerArb.chain((ledger) =>
        fc.tuple(fc.constant(ledger), fc.shuffledSubarray(ledger, { minLength: ledger.length, maxLength: ledger.length })),
      );
      holds(
        fc.property(arb, ([ledger, shuffled]) => {
          expect(snapshot(replay(shuffled))).toEqual(snapshot(replay(ledger)));
        }),
      );
    },
    TIMEOUT_MS,
  );

  it(
    `a void pair gives the same answer as removing the voided row (seed ${SEED})`,
    () => {
      const arb = fc.tuple(ledgerArb, voidSpec);
      holds(
        fc.property(arb, ([ledger, spec]) => {
          const candidates = voidable(ledger);
          fc.pre(candidates.length > 0);
          const target = candidates[spec.target % candidates.length]!;

          const paired = replay(withVoid(ledger, target, spec, 'v-pair'));
          const removed = replay(ledger.filter((m) => m.id !== target.id));
          expect(snapshot(paired)).toEqual(snapshot(removed));
        }),
      );
    },
    TIMEOUT_MS,
  );

  it(
    // The row-for-row claim for a late price is the e2e's (valuation-property.e2e-spec.ts): there the price goes
    // through PATCH /movements/:id/price and the stored ledger is compared with a fresh replay. In a pure engine a
    // receipt priced late IS the row priced from the start, so this property claims only the state in between.
    `a price-pending receipt counts its quantity at once and its cost not at all (seed ${SEED})`,
    () => {
      const arb = fc.tuple(ledgerArb, fc.nat(), fc.boolean());
      holds(
        fc.property(arb, ([ledger, pick, staleLeft]) => {
          const priced = voidable(ledger).filter((m) => m.type === MovementType.RECEIPT && !m.pricePending);
          fc.pre(priced.length > 0);
          const target = priced[pick % priced.length]!;

          // Entered without a price: pending, with or without a price left on the row by a half-applied update.
          const pendingLedger = ledger.map((m) =>
            m.id === target.id ? { ...m, pricePending: true, unitPrice: staleLeft ? '1234.5678' : null } : m,
          );
          const fromStart = replay(ledger);
          const pending = replay(pendingLedger);

          // Every quantity column and every negative position as priced, one more pending row, the row itself at
          // zero, and nothing before it moved.
          expect(pending.pricePendingCount).toBe(fromStart.pricePendingCount + 1);
          expect(pending.negativeAt).toEqual(fromStart.negativeAt);
          expect(pending.qty.toFixed(3)).toBe(fromStart.qty.toFixed(3));
          expect(pending.movements.map((m) => `${m.id} ${m.balanceQty.toFixed(3)}`)).toEqual(
            fromStart.movements.map((m) => `${m.id} ${m.balanceQty.toFixed(3)}`),
          );
          const at = pending.movements.findIndex((m) => m.id === target.id);
          expect(pending.movements[at]!.unitCost.toFixed(4)).toBe('0.0000');
          expect(pending.movements[at]!.totalValue.toFixed(2)).toBe('0.00');
          expect(snapshot(pending).movements.slice(0, at)).toEqual(snapshot(fromStart).movements.slice(0, at));
        }),
      );
    },
    TIMEOUT_MS,
  );

  it(
    `returns to the new receipt's price after the balance reaches zero (seed ${SEED})`,
    () => {
      const arb = fc.tuple(
        ledgerArb.map(feasible),
        fc.integer({ min: 1, max: 500_000 }),
        fc.integer({ min: 0, max: 50_000_000 }),
      );
      holds(
        fc.property(arb, ([prefix, qtyMilli, priceUnits]) => {
          const onHand = balanceMilli(prefix);
          const ledger = [...prefix];
          // The prefix's days are 1 to 6: the issue that empties the store and the new receipt come after all of it.
          if (onHand > 0n) {
            const empties = toRow({ ...FIXED_ROW, kind: 'ISSUE', day: 10 }, 900);
            ledger.push({ ...empties, qty: qtyFromMilli(onHand) });
          }
          const receipt = toRow({ ...FIXED_ROW, kind: 'RECEIPT', qtyMilli, priceUnits, day: 11 }, 901);
          ledger.push(receipt);

          const result = replay(ledger);
          const last = result.movements[result.movements.length - 1]!;
          const price = fixed(priceUnits, 4);
          expect(result.negativeAt).toEqual([]);
          expect(last.id).toBe(receipt.id);
          expect(last.balanceQty.toFixed(3)).toBe(fixed(qtyMilli, 3));
          expect(last.balanceAvgCost.toFixed(4)).toBe(price);
          expect(result.avgCost.toFixed(4)).toBe(price);
          expect(result.value.toFixed(2)).toBe(roundMoney(dec(fixed(qtyMilli, 3)).times(price)).toFixed(2));
        }),
      );
    },
    TIMEOUT_MS,
  );

  it(
    `every stored pair multiplies out by hand (D-013) (seed ${SEED})`,
    () => {
      holds(
        fc.property(ledgerArb, (ledger) => {
          const result = replay(ledger);
          const qtyOf = new Map(ledger.map((m) => [m.id, dec(m.qty)]));
          for (const m of result.movements) {
            expect(m.unitCost.decimalPlaces()).toBeLessThanOrEqual(4);
            expect(m.balanceAvgCost.decimalPlaces()).toBeLessThanOrEqual(4);
            expect(m.totalValue.decimalPlaces()).toBeLessThanOrEqual(2);
            expect(m.balanceValue.decimalPlaces()).toBeLessThanOrEqual(2);
            expect(m.balanceQty.decimalPlaces()).toBeLessThanOrEqual(3);
            expect(m.totalValue.toFixed(2)).toBe(roundMoney(qtyOf.get(m.id)!.times(m.unitCost)).toFixed(2));
            expect(m.balanceValue.toFixed(2)).toBe(roundMoney(m.balanceQty.times(m.balanceAvgCost)).toFixed(2));
          }
          expect(result.value.toFixed(2)).toBe(roundMoney(result.qty.times(result.avgCost)).toFixed(2));
        }),
      );
    },
    TIMEOUT_MS,
  );

  it(
    `agrees with a plainly written moving average on every feasible ledger (seed ${SEED})`,
    () => {
      holds(
        fc.property(ledgerArb.map(feasible), (ledger) => {
          const result = replay(ledger);
          const reference = referenceValuation(ledger);
          expect(result.movements.map((m) => `${m.id} ${m.unitCost.toFixed(4)} ${m.balanceAvgCost.toFixed(4)}`)).toEqual(reference.rows);
          expect([result.qty.toFixed(3), result.avgCost.toFixed(4), result.value.toFixed(2)]).toEqual([
            reference.qty,
            reference.avgCost,
            reference.value,
          ]);
        }),
      );
    },
    TIMEOUT_MS,
  );

  it(
    `a feasible ledger reports no negative position (seed ${SEED})`,
    () => {
      holds(
        fc.property(ledgerArb.map(feasible), (ledger) => {
          const result = replay(ledger);
          expect(result.negativeAt).toEqual([]);
          // The test's own balance agrees with the replay's, so "feasible" was judged on the same ledger.
          const own = balanceMilli(ledger);
          expect(result.qty.toFixed(3)).toBe(qtyFromMilli(own));
        }),
      );
    },
    TIMEOUT_MS,
  );
});
