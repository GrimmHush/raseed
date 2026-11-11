import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { ValuationService } from './valuation.service';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const ITEM = '22222222-2222-4222-8222-222222222222';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** A receipt of 100 @ 800 followed by one of 50 @ 860: the average is 820 (HANDOVER 7.3). */
function ledger(stored: { unitCost: string | null; totalValue: string | null }[]) {
  return [
    { id: A, qty: '100', unitPrice: '800', occurredAt: new Date(1), createdAt: new Date(1) },
    { id: B, qty: '50', unitPrice: '860', occurredAt: new Date(2), createdAt: new Date(2) },
  ].map((row, i) => ({
    ...row,
    type: 'RECEIPT',
    direction: 'IN',
    qty: new Prisma.Decimal(row.qty),
    unitPrice: new Prisma.Decimal(row.unitPrice),
    pricePending: false,
    sourceUnitCost: null,
    voided: false,
    voidsMovementId: null,
    unitCost: stored[i]!.unitCost === null ? null : new Prisma.Decimal(stored[i]!.unitCost!),
    totalValue: stored[i]!.totalValue === null ? null : new Prisma.Decimal(stored[i]!.totalValue!),
  }));
}

function setup(stored: { unitCost: string | null; totalValue: string | null }[]) {
  const db = {
    movement: {
      findMany: jest.fn(async () => ledger(stored)),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    itemBalance: { upsert: jest.fn(async () => undefined) },
  };
  return { db, service: new ValuationService({ db } as unknown as PrismaService) };
}

const PRICED = [
  { unitCost: '800', totalValue: '80000' },
  { unitCost: '860', totalValue: '43000' },
];

describe('ValuationService.project', () => {
  /**
   * The read path the item card uses. It must not write: after Task 3's
   * REVOKE UPDATE ON movements a GET that wrote would fail at the database, which is a
   * 500 under load rather than a finding in review.
   */
  it('replays the ledger and writes nothing', async () => {
    const { service, db } = setup(PRICED);
    const result = await service.project(PROJECT, ITEM);
    expect(result.qty.toFixed(0)).toBe('150');
    expect(result.avgCost.toFixed(0)).toBe('820');
    expect(result.value.toFixed(2)).toBe('123000.00');
    expect(db.movement.updateMany).not.toHaveBeenCalled();
    expect(db.itemBalance.upsert).not.toHaveBeenCalled();
  });
});

describe('ValuationService.recompute', () => {
  it('writes the balance and only the movements whose stored valuation differs', async () => {
    // The first row already holds what the replay computes; the second has never been
    // valued. Appending a movement must not rewrite the rows before it, or an item with
    // thousands of movements cannot meet section 13's 500ms save.
    const { service, db } = setup([PRICED[0]!, { unitCost: null, totalValue: null }]);
    await service.recompute(PROJECT, ITEM);

    expect(db.movement.updateMany).toHaveBeenCalledTimes(1);
    expect(db.movement.updateMany).toHaveBeenCalledWith({
      where: { id: B },
      data: { unitCost: '860', totalValue: '43000' },
    });
    expect(db.itemBalance.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { projectId_itemId: { projectId: PROJECT, itemId: ITEM } },
        update: { qty: '150', avgCost: '820', value: '123000' },
      }),
    );
  });

  it('rewrites a stored valuation that no longer matches the replay', async () => {
    // What a late price entry or a back-dated movement leaves behind: the stored pair is
    // stale, and every row from that point onward has to be written.
    const { service, db } = setup([
      { unitCost: '0', totalValue: '0' },
      { unitCost: '860', totalValue: '43000' },
    ]);
    await service.recompute(PROJECT, ITEM);
    expect(db.movement.updateMany).toHaveBeenCalledTimes(1);
    expect(db.movement.updateMany).toHaveBeenCalledWith({
      where: { id: A },
      data: { unitCost: '800', totalValue: '80000' },
    });
  });

  it('writes every movement when none has been valued yet', async () => {
    const { service, db } = setup([
      { unitCost: null, totalValue: null },
      { unitCost: null, totalValue: null },
    ]);
    await service.recompute(PROJECT, ITEM);
    expect(db.movement.updateMany).toHaveBeenCalledTimes(2);
  });
});
