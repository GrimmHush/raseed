import { MovementDirection, type Decimal } from '@raseed/shared';
import { compareMovements } from './movement-order';
import { replay, type LedgerMovement } from './replay';

/** Business date (what the user chose). */
const day = (n: number) => new Date(Date.UTC(2026, 0, n));
/** Server insert time, seconds apart on the same business date. */
const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n));

interface RowOptions {
  occurredAt: Date;
  createdAt: Date;
  direction?: LedgerMovement['direction'];
  qty?: Decimal.Value;
  unitPrice?: Decimal.Value;
}

function mk(id: string, options: RowOptions): LedgerMovement {
  const direction = options.direction ?? MovementDirection.IN;
  return {
    id,
    type: direction === MovementDirection.IN ? 'RECEIPT' : 'ISSUE',
    direction,
    qty: options.qty ?? '1',
    unitPrice: options.unitPrice ?? null,
    pricePending: false,
    sourceUnitCost: null,
    occurredAt: options.occurredAt,
    createdAt: options.createdAt,
    voided: false,
    voidsMovementId: null,
    sourceMovementId: null,
  };
}

const { IN, OUT } = MovementDirection;

describe('compareMovements', () => {
  it('orders by occurredAt, then createdAt, then id', () => {
    // occurredAt decides even when createdAt and id both point the other way.
    expect(
      compareMovements(
        mk('zzz', { occurredAt: day(1), createdAt: at(9) }),
        mk('aaa', { occurredAt: day(2), createdAt: at(1) }),
      ),
    ).toBeLessThan(0);

    // createdAt breaks a tie on occurredAt, even when id points the other way.
    expect(
      compareMovements(
        mk('zzz', { occurredAt: day(1), createdAt: at(1) }),
        mk('aaa', { occurredAt: day(1), createdAt: at(2) }),
      ),
    ).toBeLessThan(0);

    // id breaks a tie on both.
    const same = { occurredAt: day(1), createdAt: at(1) };
    const a = mk('aaa', same);
    const b = mk('bbb', same);
    expect(compareMovements(a, b)).toBeLessThan(0);
    expect(compareMovements(b, a)).toBeGreaterThan(0);
    expect(compareMovements(a, mk('aaa', same))).toBe(0);
  });

  it('values a ledger identically however its rows arrive', () => {
    // m3r3 and m4i1 share occurredAt AND createdAt, so only the id tie-break
    // separates them -- and their order changes the answer: valuing the issue
    // first would leave 81,700.00 rather than 78,550.00.
    const tied = { occurredAt: day(3), createdAt: at(3) };
    const ledger = [
      mk('m1r1', { occurredAt: day(1), createdAt: at(1), qty: '100', unitPrice: '800' }),
      mk('m2r2', { occurredAt: day(2), createdAt: at(2), qty: '50', unitPrice: '860' }),
      mk('m3r3', { ...tied, qty: '50', unitPrice: '1000' }),
      mk('m4i1', { ...tied, direction: OUT, qty: '100' }),
      mk('m5i2', { occurredAt: day(4), createdAt: at(4), direction: OUT, qty: '30' }),
      mk('m6r4', { occurredAt: day(5), createdAt: at(5), direction: IN, qty: '20', unitPrice: '900' }),
    ];

    const forward = replay(ledger);
    const reversed = replay([...ledger].reverse());

    expect(forward.value.toFixed(2)).toBe('78550.00');
    expect(forward.avgCost.toFixed(4)).toBe('872.7778');
    expect(forward.movements.map((m) => m.id)).toEqual([
      'm1r1',
      'm2r2',
      'm3r3',
      'm4i1',
      'm5i2',
      'm6r4',
    ]);

    expect(reversed.value.toFixed(2)).toBe(forward.value.toFixed(2));
    expect(reversed.qty.toFixed(3)).toBe(forward.qty.toFixed(3));
    expect(reversed.avgCost.toFixed(4)).toBe(forward.avgCost.toFixed(4));
    expect(reversed.movements.map((m) => m.id)).toEqual(forward.movements.map((m) => m.id));
    expect(reversed.movements.map((m) => m.totalValue.toFixed(2))).toEqual(
      forward.movements.map((m) => m.totalValue.toFixed(2)),
    );
  });
});
