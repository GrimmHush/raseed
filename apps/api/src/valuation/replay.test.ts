import { MovementDirection, type Decimal } from '@raseed/shared';
import { replay, type LedgerMovement } from './replay';

/** A business date: movement ordering only ever compares these. */
const day = (n: number) => new Date(Date.UTC(2026, 0, n));

interface RowOptions {
  qty: Decimal.Value;
  unitPrice?: Decimal.Value;
  sourceUnitCost?: Decimal.Value;
  pricePending?: boolean;
  occurredAt?: Date;
  createdAt?: Date;
  voided?: boolean;
  voidsMovementId?: string;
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
    // The average is carried unrounded: 110 x the rounded 854.5455 would be 94,000.01.
    expect(ret.balanceValue.toFixed(2)).toBe('94000.00');
    expect(result.value.toFixed(2)).toBe('94000.00');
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

  it('returns a zero balance and a zero average for an empty ledger', () => {
    const result = replay([]);

    expect(result.movements).toEqual([]);
    expect(result.qty.toFixed(3)).toBe('0.000');
    expect(result.avgCost.toFixed(4)).toBe('0.0000');
    expect(result.value.toFixed(2)).toBe('0.00');
    expect(result.pricePendingCount).toBe(0);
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
