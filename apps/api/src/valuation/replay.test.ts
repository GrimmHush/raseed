import { MovementDirection, dec, type Decimal } from '@raseed/shared';
import {
  WHOLE_LEDGER,
  ZERO_STATE,
  replay,
  replayFrom,
  type LedgerMovement,
  type LedgerState,
  type ReplayResult,
} from './replay';

/** A business date, the date the user chose. */
const day = (n: number) => new Date(Date.UTC(2026, 0, n));
/** A server insert time, for rows whose entry order differs from their business date. */
const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n));

interface RowOptions {
  qty: Decimal.Value;
  unitPrice?: Decimal.Value;
  sourceUnitCost?: Decimal.Value;
  pricePending?: boolean;
  occurredAt?: Date;
  createdAt?: Date;
  voided?: boolean;
  voidsMovementId?: string;
  sourceMovementId?: string;
}

function row(
  id: string,
  type: LedgerMovement['type'],
  direction: LedgerMovement['direction'],
  options: RowOptions,
): LedgerMovement {
  const occurredAt = options.occurredAt ?? day(1);
  return {
    id,
    type,
    direction,
    qty: options.qty,
    unitPrice: options.unitPrice ?? null,
    pricePending: options.pricePending ?? false,
    sourceUnitCost: options.sourceUnitCost ?? null,
    occurredAt,
    createdAt: options.createdAt ?? occurredAt,
    voided: options.voided ?? false,
    voidsMovementId: options.voidsMovementId ?? null,
    sourceMovementId: options.sourceMovementId ?? null,
  };
}

const inbound = (id: string, type: LedgerMovement['type'], options: RowOptions) =>
  row(id, type, MovementDirection.IN, options);

const outbound = (id: string, type: LedgerMovement['type'], options: RowOptions) =>
  row(id, type, MovementDirection.OUT, options);

describe('replay', () => {
  it('values the cement example from HANDOVER 7.3', () => {
    const result = replay([
      inbound('m1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      inbound('m2', 'RECEIPT', { qty: '50', unitPrice: '860', occurredAt: day(2) }),
      outbound('m3', 'ISSUE', { qty: '60', occurredAt: day(3) }),
    ]);

    const r1 = result.movements[0]!;
    const r2 = result.movements[1]!;
    const i1 = result.movements[2]!;
    expect(r1.totalValue.toFixed(2)).toBe('80000.00');
    expect(r2.totalValue.toFixed(2)).toBe('43000.00');
    expect(r2.balanceQty.toFixed(0)).toBe('150');
    expect(r2.balanceAvgCost.toFixed(0)).toBe('820');
    expect(r2.balanceValue.toFixed(2)).toBe('123000.00');
    expect(i1.unitCost.toFixed(0)).toBe('820');
    expect(i1.totalValue.toFixed(2)).toBe('49200.00');
    expect(result.qty.toFixed(0)).toBe('90');
    expect(result.avgCost.toFixed(0)).toBe('820');
    expect(result.value.toFixed(2)).toBe('73800.00');
  });

  it('leaves the average unchanged on an outbound movement', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      inbound('r2', 'RECEIPT', { qty: '50', unitPrice: '860', occurredAt: day(2) }),
      outbound('i1', 'ISSUE', { qty: '60', occurredAt: day(3) }),
    ]);

    const r2 = result.movements[1]!;
    const i1 = result.movements[2]!;
    expect(r2.balanceAvgCost.toFixed(4)).toBe('820.0000');
    expect(i1.balanceAvgCost.toFixed(4)).toBe('820.0000');
    // The row did move stock, so an unchanged average is not an untouched balance.
    expect(i1.balanceQty.toFixed(3)).toBe('90.000');
    expect(i1.balanceValue.toFixed(2)).toBe('73800.00');
  });

  it('values an outbound movement at the average at that moment, not the latest', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      outbound('i1', 'ISSUE', { qty: '50', occurredAt: day(2) }),
      inbound('r2', 'RECEIPT', { qty: '100', unitPrice: '1000', occurredAt: day(3) }),
    ]);

    const i1 = result.movements[1]!;
    expect(i1.unitCost.toFixed(4)).toBe('800.0000');
    expect(i1.totalValue.toFixed(2)).toBe('40000.00');
    // The later receipt moved the average, so 800 is this moment's and not the latest.
    expect(result.avgCost.toFixed(4)).toBe('933.3333');
    expect(result.value.toFixed(2)).toBe('140000.00');
  });

  it('treats a price-pending receipt as qty-only and counts it as pending', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      // The price on the row is deliberate: the pending flag decides, so a price left
      // on a still-pending row (a half-applied price update) cannot leak into the average.
      inbound('r2', 'RECEIPT', {
        qty: '50',
        unitPrice: '860',
        pricePending: true,
        occurredAt: day(2),
      }),
    ]);

    const pending = result.movements[1]!;
    expect(pending.unitCost.toFixed(4)).toBe('0.0000');
    expect(pending.totalValue.toFixed(2)).toBe('0.00');
    // Quantity counts immediately; the ledger's value is still the priced stock only.
    expect(result.qty.toFixed(3)).toBe('150.000');
    expect(result.value.toFixed(2)).toBe('80000.00');
    expect(result.avgCost.toFixed(4)).toBe('533.3333');
    expect(result.pricePendingCount).toBe(1);
  });

  it('revalues every later movement once a pending price is set', () => {
    const ledger = (receipt: RowOptions): LedgerMovement[] => [
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      inbound('r2', 'RECEIPT', { ...receipt, occurredAt: day(2) }),
      outbound('i1', 'ISSUE', { qty: '60', occurredAt: day(3) }),
    ];

    const whilePending = replay(ledger({ qty: '50', pricePending: true }));
    expect(whilePending.movements[2]!.unitCost.toFixed(4)).toBe('533.3333');
    expect(whilePending.movements[2]!.totalValue.toFixed(2)).toBe('32000.00');
    expect(whilePending.value.toFixed(2)).toBe('48000.00');
    expect(whilePending.pricePendingCount).toBe(1);

    const priced = replay(ledger({ qty: '50', unitPrice: '860' }));
    expect(priced.movements[1]!.totalValue.toFixed(2)).toBe('43000.00');
    expect(priced.movements[2]!.unitCost.toFixed(4)).toBe('820.0000');
    expect(priced.movements[2]!.totalValue.toFixed(2)).toBe('49200.00');
    expect(priced.value.toFixed(2)).toBe('73800.00');
    expect(priced.pricePendingCount).toBe(0);
  });

  it('does not count a voided price-pending receipt as pending', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      inbound('p1', 'RECEIPT', { qty: '50', pricePending: true, occurredAt: day(2), voided: true }),
    ]);

    // A balance is only provisional because of prices someone still owes us.
    expect(result.pricePendingCount).toBe(0);
    expect(result.movements.map((m) => m.id)).toEqual(['r1']);
    expect(result.qty.toFixed(3)).toBe('100.000');
    expect(result.value.toFixed(2)).toBe('80000.00');
  });

  it('enters a TRANSFER_IN at its sourceUnitCost, not the destination average', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      inbound('t1', 'TRANSFER_IN', { qty: '50', sourceUnitCost: '600', occurredAt: day(2) }),
    ]);

    const transferIn = result.movements[1]!;
    expect(transferIn.unitCost.toFixed(4)).toBe('600.0000');
    expect(transferIn.totalValue.toFixed(2)).toBe('30000.00');
    expect(result.avgCost.toFixed(4)).toBe('733.3333');
    expect(result.value.toFixed(2)).toBe('110000.00');
  });

  it('enters a RETURN_FROM_SITE at its sourceUnitCost when it has one', () => {
    // No write path stores a cost on a return any more (D-019: it names its issue instead), but
    // the engine is total over well-formed rows, so a stored cost on a return that names no issue
    // is still honoured ahead of the average rather than ignored.
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      outbound('i1', 'ISSUE', { qty: '60', occurredAt: day(2) }),
      inbound('r2', 'RECEIPT', { qty: '60', unitPrice: '900', occurredAt: day(3) }),
      inbound('ret', 'RETURN_FROM_SITE', { qty: '10', sourceUnitCost: '800', occurredAt: day(4) }),
    ]);

    const r2 = result.movements[2]!;
    const ret = result.movements[3]!;
    // The issue cost 800; the average has since moved to 860.
    expect(r2.balanceAvgCost.toFixed(4)).toBe('860.0000');
    expect(ret.unitCost.toFixed(4)).toBe('800.0000');
    expect(ret.totalValue.toFixed(2)).toBe('8000.00');
    expect(result.qty.toFixed(3)).toBe('110.000');
    expect(result.avgCost.toFixed(4)).toBe('854.5455');
    // The balance multiplies out by hand: 110 x the stored 854.5455 = 94,000.005, which
    // rounds to 94,000.01. Deriving it from the unrounded average would store 94,000.00
    // beside an average that cannot produce it, and accumulating the rows' values
    // (80,000 - 48,000 + 54,000 + 8,000) would also give 94,000.00 -- so this pins
    // "derived from the stored average" against both of the alternatives.
    // It discriminates only because money.ts sets ROUND_HALF_UP globally: under
    // half-even, 94,000.005 would round to 94,000.00 and all three would agree.
    expect(ret.balanceValue.toFixed(2)).toBe('94000.01');
    expect(result.value.toFixed(2)).toBe('94000.01');
  });

  it('enters a RETURN_FROM_SITE at the current average when it has none', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      outbound('i1', 'ISSUE', { qty: '60', occurredAt: day(2) }),
      inbound('r2', 'RECEIPT', { qty: '60', unitPrice: '900', occurredAt: day(3) }),
      inbound('ret', 'RETURN_FROM_SITE', { qty: '10', occurredAt: day(4) }),
    ]);

    const ret = result.movements[3]!;
    expect(ret.unitCost.toFixed(4)).toBe('860.0000');
    expect(ret.totalValue.toFixed(2)).toBe('8600.00');
    // Entering at the average leaves the average where it was.
    expect(result.avgCost.toFixed(4)).toBe('860.0000');
    expect(result.qty.toFixed(3)).toBe('110.000');
    expect(result.value.toFixed(2)).toBe('94600.00');
  });

  it('enters an untraceable RETURN_FROM_SITE at zero when the balance is empty', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      outbound('i1', 'ISSUE', { qty: '100', occurredAt: day(2) }),
      inbound('ret', 'RETURN_FROM_SITE', { qty: '10', occurredAt: day(3) }),
    ]);

    // The fallback is the current average, and an empty balance has no average, so an
    // untraceable return onto nothing enters free. Spec-compliant and deliberate: the
    // alternative would be inventing a cost for stock whose cost nothing records.
    const ret = result.movements[2]!;
    expect(ret.unitCost.toFixed(4)).toBe('0.0000');
    expect(ret.totalValue.toFixed(2)).toBe('0.00');
    expect(result.qty.toFixed(3)).toBe('10.000');
    expect(result.avgCost.toFixed(4)).toBe('0.0000');
    expect(result.value.toFixed(2)).toBe('0.00');
  });

  describe('a RETURN_FROM_SITE that names its issue (D-019)', () => {
    /** Receipt 100 @ 800, issue 60 (at 800), receipt 50 @ 1000, then 10 back from site. */
    const ledger = (options: { pending?: boolean; firstPrice?: string; issueVoided?: boolean } = {}) => [
      inbound('r1', 'RECEIPT', {
        qty: '100',
        unitPrice: options.firstPrice ?? '800',
        pricePending: options.pending ?? false,
        occurredAt: day(1),
      }),
      outbound('i1', 'ISSUE', { qty: '60', occurredAt: day(2), voided: options.issueVoided ?? false }),
      inbound('r2', 'RECEIPT', { qty: '50', unitPrice: '1000', occurredAt: day(3) }),
      inbound('ret', 'RETURN_FROM_SITE', { qty: '10', sourceMovementId: 'i1', occurredAt: day(4) }),
    ];
    const byId = (result: ReturnType<typeof replay>, id: string) => result.movements.find((m) => m.id === id)!;

    it("return from site re-enters at its issue's cost, not the current average", () => {
      const result = replay(ledger());
      // Before the return the average is (40 x 800 + 50 x 1000) / 90 = 911.1111; the issue left
      // at 800, and the stock coming back is that stock.
      expect(byId(result, 'r2').balanceAvgCost.toFixed(4)).toBe('911.1111');
      expect(byId(result, 'ret').unitCost.toFixed(4)).toBe('800.0000');
      expect(byId(result, 'ret').totalValue.toFixed(2)).toBe('8000.00');
      // (40 x 800 + 50 x 1000 + 10 x 800) / 100
      expect(result.qty.toFixed(3)).toBe('100.000');
      expect(result.avgCost.toFixed(4)).toBe('900.0000');
      expect(result.value.toFixed(2)).toBe('90000.00');
    });

    it('a late price on the earlier receipt revalues the return that names the issue', () => {
      // While the first receipt is pending the issue leaves at an average of nothing, and the
      // return follows it -- the cost is read from the fold, not stored on the return.
      const pending = replay(ledger({ pending: true, firstPrice: '700' }));
      expect(byId(pending, 'i1').unitCost.toFixed(4)).toBe('0.0000');
      expect(byId(pending, 'ret').unitCost.toFixed(4)).toBe('0.0000');

      const priced = replay(ledger({ firstPrice: '700' }));
      expect(byId(priced, 'i1').unitCost.toFixed(4)).toBe('700.0000');
      expect(byId(priced, 'ret').unitCost.toFixed(4)).toBe('700.0000');
    });

    it('a return naming a voided issue falls back to the average', () => {
      const result = replay(ledger({ issueVoided: true }));
      // The voided issue never left, so it has no cost to give back: 150 on hand at
      // (100 x 800 + 50 x 1000) / 150 = 866.6667, and the return enters at that.
      expect(byId(result, 'r2').balanceAvgCost.toFixed(4)).toBe('866.6667');
      expect(byId(result, 'ret').unitCost.toFixed(4)).toBe('866.6667');
    });

    it("a return dated the same instant as its issue but entered later takes the issue's cost", () => {
      // occurredAt ties are broken by createdAt, so the issue is replayed first and its cost is
      // known when the return arrives -- even with a receipt entered between the two.
      const sameDay = day(2);
      const later = (ms: number) => new Date(sameDay.getTime() + ms);
      const result = replay([
        inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
        outbound('i1', 'ISSUE', { qty: '60', occurredAt: sameDay, createdAt: sameDay }),
        inbound('r2', 'RECEIPT', { qty: '50', unitPrice: '1000', occurredAt: sameDay, createdAt: later(500) }),
        inbound('ret', 'RETURN_FROM_SITE', {
          qty: '10',
          sourceMovementId: 'i1',
          occurredAt: sameDay,
          createdAt: later(1000),
        }),
      ]);
      expect(byId(result, 'r2').balanceAvgCost.toFixed(4)).toBe('911.1111');
      expect(byId(result, 'ret').unitCost.toFixed(4)).toBe('800.0000');
    });

    it('a return dated before its issue falls back to the average', () => {
      // The write path refuses this (D-019); the engine stays total and values it at the average
      // of its own position, because the issue it names has not been replayed yet.
      const result = replay([
        inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
        inbound('ret', 'RETURN_FROM_SITE', { qty: '10', sourceMovementId: 'i1', occurredAt: day(2) }),
        inbound('r2', 'RECEIPT', { qty: '100', unitPrice: '1000', occurredAt: day(3) }),
        outbound('i1', 'ISSUE', { qty: '60', occurredAt: day(4) }),
      ]);
      // The issue leaves at (110 x 800 + 100 x 1000) / 210; the return did not wait for it.
      expect(byId(result, 'i1').unitCost.toFixed(4)).toBe('895.2381');
      expect(byId(result, 'ret').unitCost.toFixed(4)).toBe('800.0000');
    });

    it("a voided return with its VOID row leaves the issue's cost and the average unchanged", () => {
      const result = replay([
        ...ledger().map((m) => (m.id === 'ret' ? { ...m, voided: true } : m)),
        outbound('v', 'VOID', { qty: '10', voidsMovementId: 'ret', occurredAt: day(5) }),
      ]);
      // Exactly the ledger without the return: the pair cancels and neither row is valued.
      expect(result.movements.map((m) => m.id)).toEqual(['r1', 'i1', 'r2']);
      expect(byId(result, 'i1').unitCost.toFixed(4)).toBe('800.0000');
      expect(result.qty.toFixed(3)).toBe('90.000');
      expect(result.avgCost.toFixed(4)).toBe('911.1111');
    });

    it('a return with no source enters at the running average', () => {
      const rows = ledger().map((m) => (m.id === 'ret' ? { ...m, sourceMovementId: null } : m));
      const result = replay(rows);
      // Q6 as ruled: untraceable stock enters at the average, which it therefore leaves alone.
      expect(byId(result, 'ret').unitCost.toFixed(4)).toBe('911.1111');
      expect(result.avgCost.toFixed(4)).toBe('911.1111');
    });
  });

  it('excludes a voided movement and the VOID row that reverses it', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      inbound('r2', 'RECEIPT', { qty: '50', unitPrice: '860', occurredAt: day(2), voided: true }),
      outbound('v1', 'VOID', { qty: '50', occurredAt: day(3), voidsMovementId: 'r2' }),
    ]);

    expect(result.movements.map((m) => m.id)).toEqual(['r1']);
    expect(result.qty.toFixed(3)).toBe('100.000');
    expect(result.avgCost.toFixed(4)).toBe('800.0000');
    expect(result.value.toFixed(2)).toBe('80000.00');
  });

  it('excludes a row a VOID in the window targets even when its voided flag was never set', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      // The write path inserted the VOID without flipping this row's flag. Trusting the
      // flag alone would skip the VOID as a cancelled pair and still count this in full.
      inbound('r2', 'RECEIPT', { qty: '50', unitPrice: '860', occurredAt: day(2) }),
      outbound('v1', 'VOID', { qty: '50', occurredAt: day(3), voidsMovementId: 'r2' }),
    ]);

    expect(result.movements.map((m) => m.id)).toEqual(['r1']);
    expect(result.qty.toFixed(3)).toBe('100.000');
    expect(result.avgCost.toFixed(4)).toBe('800.0000');
    expect(result.value.toFixed(2)).toBe('80000.00');
  });

  it('excludes a voided row whose VOID lies outside the window', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      // Voided by a row the replay window does not contain: the flag is all there is.
      inbound('r2', 'RECEIPT', { qty: '50', unitPrice: '860', occurredAt: day(2), voided: true }),
    ]);

    expect(result.movements.map((m) => m.id)).toEqual(['r1']);
    expect(result.qty.toFixed(3)).toBe('100.000');
    expect(result.avgCost.toFixed(4)).toBe('800.0000');
    expect(result.value.toFixed(2)).toBe('80000.00');
  });

  it('leaves a movement standing when the VOID that reversed it was itself voided', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      inbound('r2', 'RECEIPT', { qty: '50', unitPrice: '860', occurredAt: day(2) }),
      // A voided VOID has been undone, so it reverses nothing and r2 counts again.
      outbound('v1', 'VOID', {
        qty: '50',
        occurredAt: day(3),
        voidsMovementId: 'r2',
        voided: true,
      }),
    ]);

    expect(result.movements.map((m) => m.id)).toEqual(['r1', 'r2']);
    expect(result.qty.toFixed(3)).toBe('150.000');
    expect(result.avgCost.toFixed(4)).toBe('820.0000');
    expect(result.value.toFixed(2)).toBe('123000.00');
  });

  it('reverses in the opposite direction when a VOID has no matching row in the window', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      // Voids a receipt entered before the window: stock goes out.
      outbound('v1', 'VOID', { qty: '20', occurredAt: day(2), voidsMovementId: 'earlier-receipt' }),
      // Voids an issue entered before the window: stock comes back in, at its cost.
      inbound('v2', 'VOID', {
        qty: '10',
        sourceUnitCost: '500',
        occurredAt: day(3),
        voidsMovementId: 'earlier-issue',
      }),
    ]);

    const v1 = result.movements[1]!;
    const v2 = result.movements[2]!;
    expect(result.movements.map((m) => m.id)).toEqual(['r1', 'v1', 'v2']);
    expect(v1.unitCost.toFixed(4)).toBe('800.0000');
    expect(v1.totalValue.toFixed(2)).toBe('16000.00');
    expect(v1.balanceQty.toFixed(3)).toBe('80.000');
    expect(v2.unitCost.toFixed(4)).toBe('500.0000');
    expect(v2.totalValue.toFixed(2)).toBe('5000.00');
    expect(result.qty.toFixed(3)).toBe('90.000');
    expect(result.avgCost.toFixed(4)).toBe('766.6667');
    expect(result.value.toFixed(2)).toBe('69000.00');
  });

  it('values a back-dated outbound without throwing, and reports the balance it drove negative', () => {
    // A receipt dated the 5th, then an issue back-dated to the 3rd: ordering puts the
    // issue first, against nothing on hand. HANDOVER 7.3 makes back-dating a replay
    // trigger, and a write-time check against the final balance (40) passes this, so
    // the engine must not throw on it.
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(5), createdAt: at(1) }),
      outbound('i1', 'ISSUE', { qty: '60', occurredAt: day(3), createdAt: at(2) }),
    ]);

    const [issue, receipt] = [result.movements[0]!, result.movements[1]!];
    expect(result.movements.map((m) => m.id)).toEqual(['i1', 'r1']);
    expect(result.negativeAt).toEqual(['i1']);

    // The issue left at a cost nobody knows, and said how far below zero it went.
    expect(issue.unitCost.toFixed(4)).toBe('0.0000');
    expect(issue.totalValue.toFixed(2)).toBe('0.00');
    expect(issue.balanceQty.toFixed(3)).toBe('-60.000');

    // The receipt is averaged against a zero basis, not a negative one: 100 bags at 800
    // set the average at 800. Averaging against -60 would give 2,000.
    expect(receipt.balanceAvgCost.toFixed(4)).toBe('800.0000');
    expect(result.qty.toFixed(3)).toBe('40.000');
    expect(result.avgCost.toFixed(4)).toBe('800.0000');
    expect(result.value.toFixed(2)).toBe('32000.00');
  });

  it('reports every movement whose running balance was negative, and no others', () => {
    const result = replay([
      outbound('i1', 'ISSUE', { qty: '30', occurredAt: day(1) }),
      outbound('i2', 'ISSUE', { qty: '20', occurredAt: day(2) }),
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(3) }),
    ]);

    // Both issues ran the balance below zero; the receipt brought it back above.
    expect(result.negativeAt).toEqual(['i1', 'i2']);
    expect(result.movements[1]!.balanceQty.toFixed(3)).toBe('-50.000');
    expect(result.qty.toFixed(3)).toBe('50.000');
    expect(result.avgCost.toFixed(4)).toBe('800.0000');
    expect(result.value.toFixed(2)).toBe('40000.00');
  });

  it('derives totalValue from the stored unitCost, so the two agree on inspection', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '300', unitPrice: '1000', occurredAt: day(1) }),
      inbound('r2', 'RECEIPT', { qty: '600', unitPrice: '200', occurredAt: day(2) }),
      outbound('i1', 'ISSUE', { qty: '900', occurredAt: day(3) }),
    ]);

    // The average is 420,000 / 900 = 466.66666..., stored at 4dp as 466.6667. An
    // accountant checking the row multiplies the two numbers in front of them:
    // 900 x 466.6667 = 420,000.03. Deriving the total from the unrounded cost instead
    // would store 420,000.00 beside a unit cost that cannot produce it.
    const issue = result.movements[2]!;
    expect(issue.unitCost.toFixed(4)).toBe('466.6667');
    expect(issue.totalValue.toFixed(2)).toBe('420000.03');
  });

  it('carries the average at full precision, so a rounded step does not feed the next one', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '2', unitPrice: '1000', occurredAt: day(1) }),
      // Two free deliveries, each landing the average on a non-terminating decimal, so
      // the error of rounding one step would be carried into the next and amplified.
      inbound('r2', 'RECEIPT', { qty: '1', unitPrice: '0', occurredAt: day(2) }),
      inbound('r3', 'RECEIPT', { qty: '3', unitPrice: '0', occurredAt: day(3) }),
    ]);

    // Rounded on the way out at every step: 2000/3 stores as 666.6667.
    expect(result.movements[1]!.balanceAvgCost.toFixed(4)).toBe('666.6667');
    // But carried unrounded, so the next step divides 2000/6 and not 2000.0001/6.
    // Rounding the carried average would store 333.3334 here.
    expect(result.avgCost.toFixed(4)).toBe('333.3333');
    expect(result.qty.toFixed(3)).toBe('6.000');
    expect(result.value.toFixed(2)).toBe('2000.00');
  });

  it('returns a zero balance and a zero average for an empty ledger', () => {
    const result = replay([]);

    expect(result.movements).toEqual([]);
    expect(result.qty.toFixed(3)).toBe('0.000');
    expect(result.avgCost.toFixed(4)).toBe('0.0000');
    expect(result.value.toFixed(2)).toBe('0.00');
    expect(result.pricePendingCount).toBe(0);
    expect(result.negativeAt).toEqual([]);
  });

  it('returns a zero average when the balance reaches exactly zero', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      outbound('i1', 'ISSUE', { qty: '100', occurredAt: day(2) }),
    ]);

    const i1 = result.movements[1]!;
    // The issue itself still leaves at the average it was valued at.
    expect(i1.unitCost.toFixed(4)).toBe('800.0000');
    expect(i1.totalValue.toFixed(2)).toBe('80000.00');
    expect(i1.balanceAvgCost.toFixed(4)).toBe('0.0000');
    expect(i1.balanceValue.toFixed(2)).toBe('0.00');
    expect(result.qty.toFixed(3)).toBe('0.000');
    expect(result.avgCost.toFixed(4)).toBe('0.0000');
    expect(result.value.toFixed(2)).toBe('0.00');
  });

  // M15 Task 14 (C3): the fixed example of replay.property.test.ts's zero-then-receipt property.
  it("returns to the new receipt's price after the balance reaches zero", () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      outbound('i1', 'ISSUE', { qty: '100', occurredAt: day(2) }),
      inbound('r2', 'RECEIPT', { qty: '10', unitPrice: '900', occurredAt: day(3) }),
    ]);

    const r2 = result.movements[2]!;
    // 900, not a blend with the 800 the balance held before it reached zero.
    expect(r2.unitCost.toFixed(4)).toBe('900.0000');
    expect(r2.balanceAvgCost.toFixed(4)).toBe('900.0000');
    expect(r2.balanceValue.toFixed(2)).toBe('9000.00');
    expect(result.qty.toFixed(3)).toBe('10.000');
    expect(result.avgCost.toFixed(4)).toBe('900.0000');
    expect(result.value.toFixed(2)).toBe('9000.00');
    expect(result.negativeAt).toEqual([]);
  });

  it('keeps the average when a zero-quantity movement is replayed', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      inbound('r2', 'RECEIPT', { qty: '0', unitPrice: '9999', occurredAt: day(2) }),
      outbound('i1', 'ISSUE', { qty: '0', occurredAt: day(3) }),
      outbound('i2', 'ISSUE', { qty: '10', occurredAt: day(4) }),
    ]);

    const r2 = result.movements[1]!;
    const i1 = result.movements[2]!;
    const i2 = result.movements[3]!;
    expect(r2.balanceAvgCost.toFixed(4)).toBe('800.0000');
    expect(r2.balanceQty.toFixed(3)).toBe('100.000');
    expect(r2.totalValue.toFixed(2)).toBe('0.00');
    expect(i1.balanceAvgCost.toFixed(4)).toBe('800.0000');
    expect(i1.balanceQty.toFixed(3)).toBe('100.000');
    // The average survived both, so the next real issue is still valued at 800.
    expect(i2.unitCost.toFixed(4)).toBe('800.0000');
    expect(result.value.toFixed(2)).toBe('72000.00');
  });

  it('values a zero-cost receipt at zero without treating it as price-pending', () => {
    const result = replay([
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      inbound('free', 'RECEIPT', { qty: '50', unitPrice: '0', occurredAt: day(2) }),
    ]);

    const free = result.movements[1]!;
    expect(free.unitCost.toFixed(4)).toBe('0.0000');
    expect(free.totalValue.toFixed(2)).toBe('0.00');
    expect(result.avgCost.toFixed(4)).toBe('533.3333');
    expect(result.value.toFixed(2)).toBe('80000.00');
    // A free delivery is priced, not awaiting a price.
    expect(result.pricePendingCount).toBe(0);
  });

  it('does not mutate its input array', () => {
    const first = inbound('a', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) });
    const second = inbound('b', 'RECEIPT', { qty: '50', unitPrice: '860', occurredAt: day(2) });
    const third = outbound('c', 'ISSUE', { qty: '60', occurredAt: day(3) });
    const ledger = [third, first, second];

    const result = replay(ledger);

    expect(ledger).toEqual([third, first, second]);
    expect(ledger[0]).toBe(third);
    // ...and the engine really did order the rows it valued.
    expect(result.movements.map((m) => m.id)).toEqual(['a', 'b', 'c']);
  });
});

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

/** A fold state as text: the average with every digit, as a checkpoint stores it (D-013). */
const stateText = (s: LedgerState) => `${s.qty.toFixed()} ${s.avgCost.toFixed()} ${s.pricePendingCount} ${s.rowsFolded}`;

describe('replayFrom (M24)', () => {
  /** Ten on hand at 10, after one contributing row. */
  const tenAtTen: LedgerState = { qty: dec(10), avgCost: dec(10), pricePendingCount: 0, rowsFolded: 1 };

  it('replay equals replayFrom from ZERO_STATE over the whole ledger', () => {
    const rows = [
      inbound('r1', 'RECEIPT', { qty: '100', unitPrice: '800', occurredAt: day(1) }),
      inbound('r2', 'RECEIPT', { qty: '50', unitPrice: '860', occurredAt: day(2), pricePending: true }),
      outbound('i1', 'ISSUE', { qty: '60', occurredAt: day(3) }),
      inbound('r3', 'RECEIPT', { qty: '7', unitPrice: '3', occurredAt: day(4), voided: true }),
      outbound('v1', 'VOID', { qty: '7', occurredAt: day(5), voidsMovementId: 'r3' }),
    ];

    const from = replayFrom(ZERO_STATE, rows, WHOLE_LEDGER);
    expect(snapshot(from)).toEqual(snapshot(replay(rows)));
    expect(from.checkpoints).toEqual([]);
    expect(stateText(from.final)).toBe('90 533.3333333333333333333333333 1 3');
  });

  it('replayFrom continues from a state: a receipt of 10 at 20 after a state of 10 at 10 averages to 15', () => {
    const result = replayFrom(
      tenAtTen,
      [inbound('r2', 'RECEIPT', { qty: '10', unitPrice: '20', occurredAt: day(2) })],
      WHOLE_LEDGER,
    );

    expect(stateText(result.final)).toBe('20 15 0 2');
    expect(snapshot(result).movements).toEqual(['r2 20.0000 200.00 20.000 15.0000 300.00']);
    expect([result.qty.toFixed(3), result.avgCost.toFixed(4), result.value.toFixed(2)]).toEqual(['20.000', '15.0000', '300.00']);
  });

  it('a VOID whose target is a ledger row outside the window never contributes', () => {
    const voidRow = outbound('v1', 'VOID', { qty: '5', occurredAt: day(3), voidsMovementId: 'r1' });

    const result = replayFrom(tenAtTen, [voidRow], { ...WHOLE_LEDGER, voidsOfLedgerRows: new Set(['v1']) });

    expect(stateText(result.final)).toBe(stateText(tenAtTen));
    expect(result.movements).toEqual([]);
  });

  it('a window row reversed by a VOID elsewhere in the ledger does not contribute', () => {
    const rows = [
      inbound('r2', 'RECEIPT', { qty: '10', unitPrice: '20', occurredAt: day(2) }),
      outbound('i1', 'ISSUE', { qty: '4', occurredAt: day(3) }),
    ];

    const result = replayFrom(tenAtTen, rows, { ...WHOLE_LEDGER, reversed: new Set(['r2']) });

    // Only the issue counts, at the carried average of 10.
    expect(snapshot(result).movements).toEqual(['i1 10.0000 40.00 6.000 10.0000 60.00']);
    expect(stateText(result.final)).toBe('6 10 0 2');
  });

  it('resuming from the state after a row that empties the stock equals the whole replay (the average reset is in the state)', () => {
    const rows = [
      inbound('r1', 'RECEIPT', { qty: '10', unitPrice: '10', occurredAt: day(1) }),
      // Issues exactly what is on hand: balance zero, so the average resets to zero.
      outbound('i1', 'ISSUE', { qty: '10', occurredAt: day(2) }),
      outbound('i2', 'ISSUE', { qty: '3', occurredAt: day(3) }),
      inbound('r2', 'RECEIPT', { qty: '5', unitPrice: '20', occurredAt: day(4) }),
    ];
    const whole = replayFrom(ZERO_STATE, rows, { ...WHOLE_LEDGER, checkpointEvery: 1 });
    const atZero = whole.checkpoints.find((c) => c.id === 'i1')!;
    expect(stateText(atZero.state)).toBe('0 0 0 2');

    const tail = rows.slice(2);
    const resumed = replayFrom(atZero.state, tail, { ...WHOLE_LEDGER, checkpointEvery: 1 });
    const tailIds = new Set(tail.map((m) => m.id));
    expect(snapshot(resumed).movements).toEqual(snapshot(whole).movements.filter((m) => tailIds.has(m.split(' ')[0]!)));
    expect(stateText(resumed.final)).toBe(stateText(whole.final));
    expect(resumed.negativeAt).toEqual(['i2']);
    expect(resumed.checkpoints.map((c) => `${c.id} ${stateText(c.state)}`)).toEqual(
      whole.checkpoints.filter((c) => tailIds.has(c.id)).map((c) => `${c.id} ${stateText(c.state)}`),
    );
  });

  it('emits a checkpoint after every Kth contributing row, counting from initial.rowsFolded', () => {
    const initial: LedgerState = { qty: dec(10), avgCost: dec(10), pricePendingCount: 0, rowsFolded: 2 };
    const rows = [
      inbound('a', 'RECEIPT', { qty: '10', unitPrice: '20', occurredAt: day(2) }),
      // Voided: folded past, not counted.
      inbound('x', 'RECEIPT', { qty: '1', unitPrice: '1', occurredAt: day(3), voided: true }),
      outbound('b', 'ISSUE', { qty: '5', occurredAt: day(4) }),
      outbound('c', 'ISSUE', { qty: '5', occurredAt: day(5) }),
      inbound('d', 'RECEIPT', { qty: '10', unitPrice: '30', occurredAt: day(6) }),
    ];

    const result = replayFrom(initial, rows, { ...WHOLE_LEDGER, checkpointEvery: 3 });

    // Four contributing rows take rowsFolded from 2 to 3, 4, 5 and 6: checkpoints at 3 and 6.
    expect(result.checkpoints.map((c) => `${c.id} ${stateText(c.state)}`)).toEqual(['a 20 15 0 3', 'd 20 22.5 0 6']);
    expect(result.checkpoints[0]!.occurredAt).toEqual(day(2));
    expect(result.checkpoints[0]!.createdAt).toEqual(day(2));
    expect(stateText(result.final)).toBe('20 22.5 0 6');
  });
});

describe('replay ignores custom fields (D-035)', () => {
  // A ledger row as the database returns it, custom fields included; toEngine maps it onto LedgerMovement.
  const withFields = (customFields: Record<string, string> | null) => [
    { ...inbound('m1', 'RECEIPT', { qty: '10', unitPrice: '5', occurredAt: day(1) }), customFields },
    { ...outbound('m2', 'ISSUE', { qty: '4', occurredAt: day(2) }), customFields },
  ];

  it('gives the same result for two ledgers that differ only in customFields', () => {
    expect(replay(withFields({ gate: 'A', size: '12.5' }))).toEqual(replay(withFields(null)));
  });

  it('the engine row type has no customFields key, so the engine cannot read one', () => {
    const rowType = inbound('m1', 'RECEIPT', { qty: '1', unitPrice: '1' });
    // @ts-expect-error LedgerMovement carries no customFields
    void rowType.customFields;
    expect('customFields' in rowType).toBe(false);
  });
});
