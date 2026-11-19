import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '@raseed/shared';
import type { PrismaService } from '../prisma/prisma.service';
import { tenantStorage, type TenantContext } from '../tenancy/tenant-context';
import { ValuationService } from './valuation.service';

const COMPANY = '00000000-0000-4000-8000-000000000000';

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
    sourceMovementId: null,
    unitCost: stored[i]!.unitCost === null ? null : new Prisma.Decimal(stored[i]!.unitCost!),
    totalValue: stored[i]!.totalValue === null ? null : new Prisma.Decimal(stored[i]!.totalValue!),
  }));
}

function setup(stored: { unitCost: string | null; totalValue: string | null }[]) {
  /** Each $queryRaw call as its tagged-template text, so a test can see what was locked. */
  const raw: string[] = [];
  const db = {
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
      raw.push([...strings.raw].join('?'));
      return [{ id: ITEM, qty: '0' }];
    }),
    movement: {
      findMany: jest.fn(async () => ledger(stored)),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    itemBalance: { upsert: jest.fn(async () => undefined) },
  };
  return { db, raw, service: new ValuationService({ db } as unknown as PrismaService) };
}

/** Every method reads the company from the request context. */
function run<T>(fn: () => Promise<T>): Promise<T> {
  return tenantStorage.run(
    { companyId: COMPANY, userId: COMPANY, role: null, homeProjectId: null, db: {} as TenantContext['db'] },
    fn,
  );
}

const locks = (raw: string[]) => raw.filter((sql) => sql.includes('FOR NO KEY UPDATE'));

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
    const { service, db, raw } = setup(PRICED);
    const result = await run(() => service.project(PROJECT, ITEM));
    expect(result.qty.toFixed(0)).toBe('150');
    expect(result.avgCost.toFixed(0)).toBe('820');
    expect(result.value.toFixed(2)).toBe('123000.00');
    expect(db.movement.updateMany).not.toHaveBeenCalled();
    expect(db.itemBalance.upsert).not.toHaveBeenCalled();
    // Nor does it lock: a GET must not serialise against the write path.
    expect(locks(raw)).toHaveLength(0);
  });

  it('returns the rows it replayed, so a reader needing the ones the engine omits does not read twice', async () => {
    const { service } = setup(PRICED);
    const result = await run(() => service.project(PROJECT, ITEM));
    expect(result.rows.map((r) => r.id)).toEqual(result.movements.map((m) => m.id));
  });
});

describe('ValuationService.recompute', () => {
  /**
   * The precondition is code, not a comment: recompute is a read-replay-write of shared
   * state, and a caller that skipped the lock would lose a concurrent writer's numbers.
   * Re-taking a row lock the transaction already holds is a no-op in Postgres, so the write
   * path holds it twice rather than trusting every future caller to hold it once.
   */
  it('takes the ledger lock itself, before reading the ledger', async () => {
    const { service, db, raw } = setup(PRICED);
    await run(() => service.recompute(PROJECT, ITEM));
    expect(locks(raw)).toHaveLength(1);
    expect(locks(raw)[0]).toContain('FROM "items"');
    expect(db.$queryRaw.mock.invocationCallOrder[0]!).toBeLessThan(
      db.movement.findMany.mock.invocationCallOrder[0]!,
    );
  });

  it('writes the balance and only the movements whose stored valuation differs', async () => {
    // The first row already holds what the replay computes; the second has never been
    // valued. Appending a movement must not rewrite the rows before it, or an item with
    // thousands of movements cannot meet section 13's 500ms save.
    const { service, db } = setup([PRICED[0]!, { unitCost: null, totalValue: null }]);
    await run(() => service.recompute(PROJECT, ITEM));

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
    // What a late price entry leaves behind: the first row's stored pair is stale and is
    // rewritten, while the second already matches the replay and is left alone.
    const { service, db } = setup([
      { unitCost: '0', totalValue: '0' },
      { unitCost: '860', totalValue: '43000' },
    ]);
    await run(() => service.recompute(PROJECT, ITEM));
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
    await run(() => service.recompute(PROJECT, ITEM));
    expect(db.movement.updateMany).toHaveBeenCalledTimes(2);
  });
});

/** A movement row as `readLedger` returns it, for ledgers the fixtures above do not cover. */
function ledgerRow(id: string, direction: 'IN' | 'OUT', qty: string, day: number) {
  return {
    id,
    type: direction === 'IN' ? 'RECEIPT' : 'ISSUE',
    direction,
    qty: new Prisma.Decimal(qty),
    unitPrice: direction === 'IN' ? new Prisma.Decimal('10') : null,
    pricePending: false,
    sourceUnitCost: null,
    voided: false,
    voidsMovementId: null,
    sourceMovementId: null,
    occurredAt: new Date(day),
    createdAt: new Date(day),
    unitCost: null,
    totalValue: null,
  };
}

describe('ValuationService.lockLedgers', () => {
  const ITEM_LOW = '11111111-0000-4000-8000-000000000000';
  const ITEM_HIGH = 'ffffffff-0000-4000-8000-000000000000';

  /**
   * Two requests that lock the same items in different orders can deadlock; ascending itemId
   * is the one order every multi-ledger caller shares, so the method imposes it rather than
   * trusting each caller to sort.
   */
  it('lockLedgers takes item locks in ascending itemId order regardless of input order', async () => {
    const { db, service } = setup(PRICED);
    const sequence: string[] = [];
    db.$queryRaw.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = [...strings.raw].join('?');
      if (sql.includes('FOR NO KEY UPDATE')) sequence.push(`lock ${String(values[1])}`);
      else sequence.push(`read ${String(values[1])}:${String(values[2])}`);
      return [{ id: 'x', qty: '5' }];
    });
    const result = await run(() =>
      service.lockLedgers([
        { projectId: PROJECT, itemId: ITEM_HIGH },
        { projectId: PROJECT, itemId: ITEM_LOW },
        // The same item in a second project is one lock: the item row covers every ledger of it.
        { projectId: COMPANY, itemId: ITEM_HIGH },
      ]),
    );
    // Every lock before any balance is read: a quantity read before the last lock is a number a
    // concurrent writer on that later item could still be changing.
    expect(sequence).toEqual([
      `lock ${ITEM_LOW}`,
      `lock ${ITEM_HIGH}`,
      `read ${PROJECT}:${ITEM_HIGH}`,
      `read ${PROJECT}:${ITEM_LOW}`,
      `read ${COMPANY}:${ITEM_HIGH}`,
    ]);
    expect([...result.keys()]).toEqual([`${PROJECT}:${ITEM_HIGH}`, `${PROJECT}:${ITEM_LOW}`, `${COMPANY}:${ITEM_HIGH}`]);
    expect(result.get(`${PROJECT}:${ITEM_LOW}`)!.toString()).toBe('5');
  });

  it("lockLedger is the one-key call, returning that ledger's available quantity", async () => {
    const { db, service, raw } = setup(PRICED);
    db.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
      raw.push([...strings.raw].join('?'));
      return [{ id: ITEM, qty: '7.5' }];
    });
    const available = await run(() => service.lockLedger(PROJECT, ITEM));
    expect(available.toString()).toBe('7.5');
    expect(locks(raw)).toHaveLength(1);
  });
});

describe('ValuationService.assertNoNewNegatives', () => {
  /** Receipt 10 on day 1, issue 15 on day 2: negative at the issue, and only there. */
  const negativeLedger = () => [ledgerRow(A, 'IN', '10', 1), ledgerRow(B, 'OUT', '15', 2)];

  it('assertNoNewNegatives passes a ledger already negative at the same positions', async () => {
    const { db, service } = setup(PRICED);
    db.movement.findMany.mockImplementation((async () => negativeLedger()) as never);
    const before = await run(() => service.snapshotNegatives([{ projectId: PROJECT, itemId: ITEM }]));
    expect(before.get(`${PROJECT}:${ITEM}`)).toEqual([B]);
    // D-016: a position the ledger already had is history to report, not this request's doing.
    await expect(run(() => service.assertNoNewNegatives(before))).resolves.toBeUndefined();
    // It is the write path's recompute, not a read-only check: the balance is written.
    expect(db.itemBalance.upsert).toHaveBeenCalledTimes(1);
  });

  it('assertNoNewNegatives throws with addedAt for a new position', async () => {
    const { db, service } = setup(PRICED);
    const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    db.movement.findMany.mockImplementationOnce((async () => negativeLedger()) as never);
    const before = await run(() => service.snapshotNegatives([{ projectId: PROJECT, itemId: ITEM }]));
    // What the request then inserted: a back-dated issue of 1 on day 0, before any receipt.
    db.movement.findMany.mockImplementation((async () => [ledgerRow(C, 'OUT', '1', 0), ...negativeLedger()]) as never);
    await expect(run(() => service.assertNoNewNegatives(before))).rejects.toMatchObject({
      code: ERROR_CODES.INSUFFICIENT_STOCK,
      details: { projectId: PROJECT, itemId: ITEM, negativeAt: [C, B], addedAt: [C] },
    });
  });

  it('snapshotNegatives reads without locking or writing', async () => {
    const { db, service, raw } = setup(PRICED);
    const before = await run(() => service.snapshotNegatives([{ projectId: PROJECT, itemId: ITEM }]));
    expect(before.get(`${PROJECT}:${ITEM}`)).toEqual([]);
    expect(locks(raw)).toHaveLength(0);
    expect(db.movement.updateMany).not.toHaveBeenCalled();
    expect(db.itemBalance.upsert).not.toHaveBeenCalled();
  });
});
