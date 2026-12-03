import { Prisma } from '@prisma/client';
import { addedNegatives, PREVIEW_CREATED_AT, type PreviewFileRow } from './ledger-preview';
import type { LedgerRow } from '../../valuation/valuation.service';

/**
 * A3: the ADDED negative positions of a ledger, before (existing rows) against after (existing plus
 * the file's rows), by movement id as D-016 defines a position. Two ledgers' worth of rows, each with
 * at least two rows, on both sides.
 */

const D = (iso: string) => new Date(iso);
const day = (d: string, ms = 0) => new Date(new Date(`${d}T00:00:00.000Z`).getTime() + ms);

function existing(id: string, type: 'RECEIPT' | 'ISSUE', qty: string, occurredAt: Date, extra: Partial<LedgerRow> = {}): LedgerRow {
  return {
    id,
    type,
    direction: type === 'RECEIPT' ? 'IN' : 'OUT',
    qty: new Prisma.Decimal(qty),
    unitPrice: type === 'RECEIPT' ? new Prisma.Decimal('5') : null,
    pricePending: false,
    sourceUnitCost: null,
    voided: false,
    voidsMovementId: null,
    sourceMovementId: null,
    occurredAt,
    createdAt: D('2026-08-01T00:00:00.000Z'),
    unitCost: null,
    totalValue: null,
    ...extra,
  };
}

function file(row: number, id: string, type: 'RECEIPT' | 'ISSUE', qty: string, occurredAt: Date): PreviewFileRow {
  return {
    row,
    id,
    type,
    direction: type === 'RECEIPT' ? 'IN' : 'OUT',
    qty,
    unitPrice: type === 'RECEIPT' ? '5' : null,
    pricePending: false,
    sourceUnitCost: null,
    voided: false,
    voidsMovementId: null,
    sourceMovementId: null,
    occurredAt,
    createdAt: PREVIEW_CREATED_AT,
  };
}

describe('addedNegatives (A3, D-016 positions)', () => {
  it('reports a file row that goes below zero on its own row, and nothing on a healthy ledger', () => {
    // Ledger 1: issue 5 then receipt 10, both from the file.
    const one = addedNegatives([], [file(3, 'f1', 'ISSUE', '5', day('2026-08-20', 1)), file(4, 'f2', 'RECEIPT', '10', day('2026-08-21', 2))]);
    expect(one).toEqual([{ row: 3, movementId: null, balance: '-5', occurredAt: day('2026-08-20', 1) }]);

    // Ledger 2: receipt 10, issue 4, issue 3 from the file: never below zero.
    const two = addedNegatives(
      [existing('e1', 'RECEIPT', '2', day('2026-08-01', 9 * 3_600_000))],
      [file(5, 'f3', 'RECEIPT', '10', day('2026-08-21', 3)), file(6, 'f4', 'ISSUE', '4', day('2026-08-21', 4)), file(7, 'f5', 'ISSUE', '3', day('2026-08-21', 5))],
    );
    expect(two).toEqual([]);
  });

  it('reports an EXISTING row a back-dated file row pushes below zero on row 0 with its movement id', () => {
    const rows = [
      existing('e1', 'RECEIPT', '10', day('2026-11-20', 9 * 3_600_000)),
      existing('e2', 'ISSUE', '8', day('2026-11-25', 9 * 3_600_000)),
    ];
    const out = addedNegatives(rows, [file(3, 'f1', 'ISSUE', '5', day('2026-11-23', 1)), file(4, 'f2', 'ISSUE', '1', day('2026-11-26', 2))]);
    expect(out).toEqual([
      { row: 0, movementId: 'e2', balance: '-3', occurredAt: day('2026-11-25', 9 * 3_600_000) },
      { row: 4, movementId: null, balance: '-4', occurredAt: day('2026-11-26', 2) },
    ]);
  });

  it('does not warn again for positions already negative before the import', () => {
    const rows = [existing('e1', 'ISSUE', '5', day('2026-08-01', 9 * 3_600_000)), existing('e2', 'ISSUE', '1', day('2026-08-02', 9 * 3_600_000))];
    // A later receipt repairs it: its own balance is positive, the old positions stay negative and known.
    expect(addedNegatives(rows, [file(3, 'f1', 'RECEIPT', '10', day('2026-08-10', 1)), file(4, 'f2', 'ISSUE', '2', day('2026-08-11', 2))])).toEqual([]);
    // A receipt that lands while the ledger is still negative is a new position below zero (by id).
    expect(addedNegatives(rows, [file(3, 'f1', 'RECEIPT', '2', day('2026-08-10', 1)), file(4, 'f2', 'RECEIPT', '9', day('2026-08-11', 2))])).toEqual([
      { row: 3, movementId: null, balance: '-4', occurredAt: day('2026-08-10', 1) },
    ]);
  });

  it('honours voids among the existing rows, and puts file rows after an existing row at the same instant', () => {
    const at = day('2026-08-05', 1);
    const rows = [
      existing('e1', 'RECEIPT', '3', day('2026-08-01', 9 * 3_600_000)),
      // A voided receipt contributes nothing: the file issue of 2 after the live 3 leaves 1.
      existing('e2', 'RECEIPT', '100', day('2026-08-02', 9 * 3_600_000), { voided: true }),
      // Same occurredAt as the file row; the file row sorts after it (createdAt), so 3 - 3 = 0, then -2.
      existing('e3', 'ISSUE', '3', at),
    ];
    expect(addedNegatives(rows, [file(3, 'f1', 'ISSUE', '2', at), file(4, 'f2', 'RECEIPT', '5', day('2026-08-06', 2))])).toEqual([
      { row: 3, movementId: null, balance: '-2', occurredAt: at },
    ]);
  });
});
