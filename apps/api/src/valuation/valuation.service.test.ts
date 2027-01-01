import { Prisma } from '@prisma/client';
import { ERROR_CODES } from '@raseed/shared';
import type { PrismaService } from '../prisma/prisma.service';
import { tenantStorage, type TenantContext } from '../tenancy/tenant-context';
import { WHOLE_LEDGER, ZERO_STATE, replay, replayFrom } from './replay';
import {
  ValuationService,
  diffValuations,
  ledgerKey,
  parseLedgerKey,
  segmentContext,
  toEngine,
  type LedgerRow,
  type LedgerSegment,
} from './valuation.service';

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

/** A tagged-template call's SQL text, with `?` where each value goes. */
const sqlOf = (strings: TemplateStringsArray) => [...strings.raw].join('?');

/**
 * What `$executeRaw` answers: the batched movement write touches one row per id it was given (its first value), every
 * other statement one row.
 */
async function executeRaw(strings: TemplateStringsArray, ...values: unknown[]): Promise<number> {
  return sqlOf(strings).includes('UPDATE "movements"') ? (values[0] as unknown[]).length : 1;
}

/**
 * What `$queryRaw` answers by default: the earliest-affected-row query finds none of the ids in the ledger (so a recompute
 * with movement ids takes the whole-ledger path, as every test written before M24 expects), and every other query (the
 * item lock, a balance read) gets the item row.
 */
async function queryRaw(strings: TemplateStringsArray): Promise<unknown[]> {
  return sqlOf(strings).includes('"id" = ANY(') ? [] : [{ id: ITEM, qty: '0' }];
}

/** A recompute's `from` naming a row the fixture ledgers hold, which the default `$queryRaw` reports as absent. */
const SOME_ROWS = { movementIds: [B] };

function setup(stored: { unitCost: string | null; totalValue: string | null }[]) {
  /** Each $queryRaw call as its tagged-template text, so a test can see what was locked. */
  const raw: string[] = [];
  const db = {
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
      raw.push(sqlOf(strings));
      return queryRaw(strings);
    }),
    $executeRaw: jest.fn(executeRaw),
    movement: {
      findMany: jest.fn(async () => ledger(stored)),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    itemBalance: { upsert: jest.fn(async () => undefined) },
  };
  return { db, raw, service: new ValuationService({ db } as unknown as PrismaService) };
}

/** The `$executeRaw` calls whose SQL contains `fragment`, each as its SQL and values. */
function executed(db: { $executeRaw: jest.Mock }, fragment: string): { sql: string; values: unknown[] }[] {
  return (db.$executeRaw.mock.calls as [TemplateStringsArray, ...unknown[]][])
    .map(([strings, ...values]) => ({ sql: sqlOf(strings), values }))
    .filter((call) => call.sql.includes(fragment));
}

/** `diffValuations` over a fixture ledger and its own replay, as `recomputeOne` calls it. */
function diffOf(rows: ReturnType<typeof ledger>) {
  const stored = rows as unknown as LedgerRow[];
  return diffValuations(stored, replay(toEngine(stored)).movements);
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
    expect(db.$executeRaw).not.toHaveBeenCalled();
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
    await run(() => service.recompute(PROJECT, ITEM, SOME_ROWS));
    expect(locks(raw)).toHaveLength(1);
    expect(locks(raw)[0]).toContain('FROM "items"');
    expect(db.$queryRaw.mock.invocationCallOrder[0]!).toBeLessThan(
      db.movement.findMany.mock.invocationCallOrder[0]!,
    );
  });

  it('writes the balance and only the movements whose stored valuation differs', () => {
    // The first row already holds what the replay computes; the second has never been
    // valued. Appending a movement must not rewrite the rows before it, or an item with
    // thousands of movements cannot meet section 13's 500ms save.
    const { writes } = diffOf(ledger([PRICED[0]!, { unitCost: null, totalValue: null }]));
    expect(writes).toEqual([{ id: B, unitCost: '860', totalValue: '43000' }]);
  });

  it('rewrites a stored valuation that no longer matches the replay', () => {
    // What a late price entry leaves behind: the first row's stored pair is stale and is
    // rewritten, while the second already matches the replay and is left alone.
    const { writes } = diffOf(
      ledger([
        { unitCost: '0', totalValue: '0' },
        { unitCost: '860', totalValue: '43000' },
      ]),
    );
    expect(writes).toEqual([{ id: A, unitCost: '800', totalValue: '80000' }]);
  });

  it('writes every movement when none has been valued yet', () => {
    const { writes } = diffOf(
      ledger([
        { unitCost: null, totalValue: null },
        { unitCost: null, totalValue: null },
      ]),
    );
    expect(writes.map((w) => w.id)).toEqual([A, B]);
  });

  it('diffValuations reports a TRANSFER_OUT whose unit cost moved, and not one whose total alone moved', () => {
    const OUT1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const OUT2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    const OUT3 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    const out = (id: string, qty: string, day: number, unitCost: string | null, totalValue: string | null) => ({
      ...ledger([PRICED[0]!, PRICED[1]!])[0]!,
      id,
      type: 'TRANSFER_OUT',
      direction: 'OUT',
      qty: new Prisma.Decimal(qty),
      unitPrice: null,
      occurredAt: new Date(day),
      createdAt: new Date(day),
      unitCost: unitCost === null ? null : new Prisma.Decimal(unitCost),
      totalValue: totalValue === null ? null : new Prisma.Decimal(totalValue),
    });
    // Receipt 100 @ 800 (stored right). OUT1 stored at a stale 790: its unit cost moved. OUT2 has the right unit cost
    // but a stale total: rewritten, not carried. OUT3 was never valued: its unit cost moved from nothing.
    const rows = [
      ledger([PRICED[0]!, PRICED[1]!])[0]!,
      out(OUT1, '10', 3, '790', '7900'),
      out(OUT2, '5', 4, '800', '3999'),
      out(OUT3, '1', 5, null, null),
    ];
    const { writes, changedTransferOuts } = diffOf(rows as ReturnType<typeof ledger>);
    expect(writes).toEqual([
      { id: OUT1, unitCost: '800', totalValue: '8000' },
      { id: OUT2, unitCost: '800', totalValue: '4000' },
      { id: OUT3, unitCost: '800', totalValue: '800' },
    ]);
    expect(changedTransferOuts.map((c) => `${c.id} ${c.unitCost.toString()}`)).toEqual([`${OUT1} 800`, `${OUT3} 800`]);
  });

  it('recompute writes changed rows in one statement', async () => {
    const { service, db } = setup([
      { unitCost: null, totalValue: null },
      { unitCost: null, totalValue: null },
    ]);
    await run(() => service.recompute(PROJECT, ITEM, SOME_ROWS));
    const updates = executed(db, 'UPDATE "movements"');
    expect(updates).toHaveLength(1);
    expect(updates[0]!.sql).toContain('unnest');
    expect(updates[0]!.sql).toContain('"companyId" = ?');
    expect(updates[0]!.values.slice(0, 3)).toEqual([[A, B], ['800', '860'], ['80000', '43000']]);
    expect(updates[0]!.values).toContain(COMPANY);
    expect(db.movement.updateMany).not.toHaveBeenCalled();
  });

  it('recompute issues no movement write when nothing changed', async () => {
    const { service, db } = setup(PRICED);
    await run(() => service.recompute(PROJECT, ITEM, SOME_ROWS));
    expect(executed(db, 'UPDATE "movements"')).toHaveLength(0);
  });

  it('recompute throws when the batched write touches a different number of rows', async () => {
    const { service, db } = setup([
      { unitCost: null, totalValue: null },
      { unitCost: null, totalValue: null },
    ]);
    db.$executeRaw.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) =>
      sqlOf(strings).includes('UPDATE "movements"') ? 1 : executeRaw(strings, ...values),
    );
    await expect(run(() => service.recompute(PROJECT, ITEM, SOME_ROWS))).rejects.toThrow(
      'batched valuation write touched 1 of 2 rows',
    );
  });

  it('recompute stamps updatedAt and checkpointStamp with the same instant', async () => {
    const { service, db } = setup(PRICED);
    await run(() => service.recompute(PROJECT, ITEM, SOME_ROWS));
    const balances = executed(db, 'item_balances');
    expect(balances).toHaveLength(1);
    const { sql, values } = balances[0]!;
    expect(sql).toContain('ON CONFLICT ("projectId", "itemId") DO UPDATE');
    expect(sql).toContain('"checkpointStamp"');
    expect(values).toEqual(expect.arrayContaining([COMPANY, PROJECT, ITEM, '150', '820', '123000']));
    const stamps = values.filter((v): v is Date => v instanceof Date);
    expect(stamps).toHaveLength(2);
    expect(stamps[0]).toBe(stamps[1]);
    expect(db.itemBalance.upsert).not.toHaveBeenCalled();
  });

  it('recompute replaces the whole ledger checkpoints, stating the company', async () => {
    const { service, db } = setup(PRICED);
    await run(() => service.recompute(PROJECT, ITEM, SOME_ROWS));
    const deletes = executed(db, 'DELETE FROM "ledger_checkpoints"');
    expect(deletes).toHaveLength(1);
    expect(deletes[0]!.sql).toContain('"companyId" = ?');
    expect(deletes[0]!.values).toEqual([COMPANY, PROJECT, ITEM]);
    // Two contributing rows under the default of 256: no checkpoint to insert.
    expect(executed(db, 'INSERT INTO "ledger_checkpoints"')).toHaveLength(0);
  });

  it('recompute inserts a checkpoint every checkpointEvery contributing rows, in one statement', async () => {
    const { db } = setup(PRICED);
    const service = new ValuationService({ db } as unknown as PrismaService, 1);
    await run(() => service.recompute(PROJECT, ITEM, SOME_ROWS));
    const inserts = executed(db, 'INSERT INTO "ledger_checkpoints"');
    expect(inserts).toHaveLength(1);
    expect(inserts[0]!.sql).toContain('unnest');
    // companyId, projectId, itemId, then one array per column in ledger order.
    expect(inserts[0]!.values.slice(0, 3)).toEqual([COMPANY, PROJECT, ITEM]);
    expect(inserts[0]!.values.slice(3)).toEqual([
      [A, B],
      [new Date(1).toISOString(), new Date(2).toISOString()],
      [new Date(1).toISOString(), new Date(2).toISOString()],
      ['1', '2'],
      ['100', '150'],
      ['800', '820'],
      ['0', '0'],
    ]);
  });

  it('refuses a checkpointEvery that is not a positive integer', () => {
    const { db } = setup(PRICED);
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      expect(() => new ValuationService({ db } as unknown as PrismaService, bad)).toThrow('checkpointEvery');
    }
  });
});

/** A movement row as `readLedger` returns it, for ledgers the fixtures above do not cover. */
function ledgerRow(id: string, direction: 'IN' | 'OUT', qty: string, day: number) {
  return {
    id,
    type: (direction === 'IN' ? 'RECEIPT' : 'ISSUE') as string,
    direction,
    qty: new Prisma.Decimal(qty),
    unitPrice: direction === 'IN' ? new Prisma.Decimal('10') : null,
    pricePending: false,
    sourceUnitCost: null,
    voided: false,
    voidsMovementId: null as string | null,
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

  it('an id in capitals is the same item: one lock, in the same order, and its quantity is found in either case', async () => {
    const { db, service } = setup(PRICED);
    const locked: string[] = [];
    db.$queryRaw.mockImplementation(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      if ([...strings.raw].join('?').includes('FOR NO KEY UPDATE')) locked.push(String(values[1]));
      return [{ id: 'x', qty: '5' }];
    });
    const A = 'aaaaaaaa-0000-4000-8000-000000000000';
    const upper = ITEM_HIGH.toUpperCase();
    // As text, 'F' sorts before 'a': sorted as sent, this request would take the two locks the other way round.
    const result = await run(() => service.lockLedgers([{ projectId: PROJECT, itemId: upper }, { projectId: PROJECT, itemId: A }, { projectId: PROJECT, itemId: ITEM_HIGH }]));
    expect(locked).toEqual([A, ITEM_HIGH]);
    expect(result.size).toBe(2);
    for (const itemId of [upper, ITEM_HIGH]) expect(result.get(ledgerKey({ projectId: PROJECT, itemId }))!.toString()).toBe('5');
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
  const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const V = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const ledgerOf = [{ projectId: PROJECT, itemId: ITEM }];

  /** The ledger as it reads AFTER the request's writes, which is all the guard ever reads. */
  function guardOver(rows: ReturnType<typeof ledgerRow>[]) {
    const ctx = setup(PRICED);
    ctx.db.movement.findMany.mockImplementation((async () => rows) as never);
    return ctx;
  }

  /**
   * The healthy save, outbound included: a ledger with no negative position after the write
   * cannot have gained one, so the recompute's own read and replay are the whole cost.
   */
  it('passes a healthy ledger on the recompute alone, with exactly one ledger read', async () => {
    const { db, service } = guardOver([ledgerRow(A, 'IN', '10', 1), ledgerRow(B, 'OUT', '4', 2)]);
    await run(() => service.assertNoNewNegatives({ keys: ledgerOf, insertedIds: [B], voidedIds: [], replaces: [] }));
    expect(db.movement.findMany).toHaveBeenCalledTimes(1);
    expect(executed(db, 'item_balances')).toHaveLength(1);
  });

  it('passes a ledger already negative at the same positions (D-016), still with one read', async () => {
    // Receipt 10, issue 15 (historically negative), receipt 20, then the request's issue of 1.
    const { db, service } = guardOver([
      ledgerRow(A, 'IN', '10', 1),
      ledgerRow(B, 'OUT', '15', 2),
      ledgerRow(D, 'IN', '20', 3),
      ledgerRow(C, 'OUT', '1', 4),
    ]);
    await expect(
      run(() => service.assertNoNewNegatives({ keys: ledgerOf, insertedIds: [C], voidedIds: [], replaces: [] })),
    ).resolves.toBeUndefined();
    // The "before" ledger is rebuilt from the rows the recompute read, not read again.
    expect(db.movement.findMany).toHaveBeenCalledTimes(1);
  });

  it('throws with addedAt for a new position', async () => {
    // The request's issue of 1 is back-dated before any receipt.
    const { service } = guardOver([
      ledgerRow(C, 'OUT', '1', 0),
      ledgerRow(A, 'IN', '10', 1),
      ledgerRow(B, 'OUT', '15', 2),
    ]);
    await expect(
      run(() => service.assertNoNewNegatives({ keys: ledgerOf, insertedIds: [C], voidedIds: [], replaces: [] })),
    ).rejects.toMatchObject({
      code: ERROR_CODES.INSUFFICIENT_STOCK,
      details: { projectId: PROJECT, itemId: ITEM, negativeAt: [C, B], addedAt: [C] },
    });
  });

  /**
   * Voiding a receipt the later issue relied on. The VOID row is inserted and the receipt's flag
   * flipped; without `voidedIds` the rebuilt "before" would still read the receipt as voided,
   * already be negative at the issue, and wave the request through.
   */
  it('throws when a void (inserted VOID plus flipped flag) creates a negative position', async () => {
    const { service } = guardOver([
      ledgerRow(A, 'IN', '10', 1),
      { ...ledgerRow(B, 'IN', '5', 2), voided: true },
      ledgerRow(C, 'OUT', '12', 3),
      { ...ledgerRow(V, 'OUT', '5', 4), type: 'VOID', unitPrice: null, voidsMovementId: B },
    ]);
    await expect(
      run(() => service.assertNoNewNegatives({ keys: ledgerOf, insertedIds: [V], voidedIds: [B], replaces: [] })),
    ).rejects.toMatchObject({
      code: ERROR_CODES.INSUFFICIENT_STOCK,
      details: { negativeAt: [C], addedAt: [C] },
    });
  });

  /**
   * Task 5's correction shape: the void alone would leave the issue short, but the replacement
   * inserted in the same request covers it. The final state is what is judged, so it passes.
   */
  it('passes a void whose transient negative a replacement in the same delta resolves', async () => {
    const R = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const { service } = guardOver([
      ledgerRow(A, 'IN', '10', 1),
      { ...ledgerRow(B, 'IN', '5', 2), voided: true },
      ledgerRow(R, 'IN', '4', 2),
      ledgerRow(C, 'OUT', '12', 3),
      { ...ledgerRow(V, 'OUT', '5', 4), type: 'VOID', unitPrice: null, voidsMovementId: B },
    ]);
    await expect(
      run(() => service.assertNoNewNegatives({ keys: ledgerOf, insertedIds: [V, R], voidedIds: [B], replaces: [] })),
    ).resolves.toBeUndefined();
  });

  /**
   * D-037: a correction voids target T and inserts replacement R at T's date. Inside a stretch
   * that was already negative, R's position reads "added" by id; it is forgiven when T was
   * negative before and R's balance after is no lower than T's before.
   */
  describe('a replacement taking over its target (D-037)', () => {
    const T = 'abababab-abab-4bab-8bab-abababababab';
    const R = 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';
    const replaces = [{ replacementId: R, targetId: T }];

    /** Receipt 10, issue 15 (-5), T: issue 2 (-7) voided, R at T's date, VOID of T, receipt 20. */
    function corrected(rQty: string, later: ReturnType<typeof ledgerRow>[] = []) {
      return guardOver([
        ledgerRow(A, 'IN', '10', 1),
        ledgerRow(B, 'OUT', '15', 2),
        { ...ledgerRow(T, 'OUT', '2', 3), voided: true },
        { ...ledgerRow(R, 'OUT', rQty, 3), createdAt: new Date(10) },
        { ...ledgerRow(V, 'IN', '2', 3), type: 'VOID', unitPrice: null, voidsMovementId: T, createdAt: new Date(11) },
        ...later,
        ledgerRow(D, 'IN', '20', 5),
      ]);
    }
    const judge = (service: ValuationService, extra: Partial<{ replaces: typeof replaces }> = {}) =>
      run(() => service.assertNoNewNegatives({ keys: ledgerOf, insertedIds: [V, R], voidedIds: [T], replaces, ...extra }));

    it('passes a replacement that leaves its position higher than the target did (-6 over -7)', async () => {
      await expect(judge(corrected('1').service)).resolves.toBeUndefined();
    });

    it('passes a replacement that leaves its position exactly where the target did (a tag-only correction)', async () => {
      await expect(judge(corrected('2').service)).resolves.toBeUndefined();
    });

    it('refuses a replacement that deepens its position (-8 under -7), with addedAt naming it', async () => {
      await expect(judge(corrected('3').service)).rejects.toMatchObject({
        code: ERROR_CODES.INSUFFICIENT_STOCK,
        details: { negativeAt: [B, R], addedAt: [R] },
      });
    });

    it('forgives nothing without the replaces entry (every other caller passes [])', async () => {
      await expect(judge(corrected('1').service, { replaces: [] })).rejects.toMatchObject({
        details: { addedAt: [R] },
      });
    });

    it('still refuses a later row it newly drives negative; the forgiven replacement is not in addedAt', async () => {
      // R (-7) takes over T's -7; after it a receipt of 8 (1) and a new issue F of 2 (-1), a position no row held.
      const E = '12121212-1212-4212-8212-121212121212';
      const F = '34343434-3434-4434-8434-343434343434';
      const { service } = corrected('2', [
        { ...ledgerRow(E, 'IN', '8', 4) },
        { ...ledgerRow(F, 'OUT', '2', 4), createdAt: new Date(12) },
      ]);
      await expect(
        run(() =>
          service.assertNoNewNegatives({ keys: ledgerOf, insertedIds: [V, R, F], voidedIds: [T], replaces }),
        ),
      ).rejects.toMatchObject({ details: { negativeAt: [B, R, F], addedAt: [F] } });
    });

    /**
     * Ruling T5-c: R is judged where it lands. Moved earlier, to a spot where the ledger held stock,
     * it creates a negative D-016 forbids, however deep T's old position was.
     */
    it('refuses a replacement moved earlier to a spot that was not negative before', async () => {
      // Receipt 10 (d1), issue 15 (d2, -5), receipt 20 (d2.5, 15), T: issue 22 (d3, -7), receipt 20 (d5, 13).
      // T corrected to an issue of 12 dated d1.5: after, 10, R -2, -17, 3, 23 -- but before, d1.5 held 10.
      const E = '12121212-1212-4212-8212-121212121212';
      const { service } = guardOver([
        ledgerRow(A, 'IN', '10', 10),
        { ...ledgerRow(R, 'OUT', '12', 15), createdAt: new Date(100) },
        ledgerRow(B, 'OUT', '15', 20),
        ledgerRow(E, 'IN', '20', 25),
        { ...ledgerRow(T, 'OUT', '22', 30), voided: true },
        { ...ledgerRow(V, 'IN', '22', 30), type: 'VOID', unitPrice: null, voidsMovementId: T, createdAt: new Date(101) },
        ledgerRow(D, 'IN', '20', 50),
      ]);
      await expect(judge(service)).rejects.toMatchObject({
        code: ERROR_CODES.INSUFFICIENT_STOCK,
        details: { negativeAt: [R, B], addedAt: [R] },
      });
    });

    it('passes a tag-only correction that sorts after a same-instant row entered later (-8 at its own spot)', async () => {
      // T: issue 2 at instant 3 (-7); Y: issue 1 at the same instant, entered later (-8). R keeps T's
      // occurredAt but is entered now, so it sorts after Y, where the ledger already read -8.
      const Y = '56565656-5656-4656-8656-565656565656';
      const { service } = guardOver([
        ledgerRow(A, 'IN', '10', 1),
        ledgerRow(B, 'OUT', '15', 2),
        { ...ledgerRow(T, 'OUT', '2', 3), voided: true },
        { ...ledgerRow(Y, 'OUT', '1', 3), createdAt: new Date(4) },
        { ...ledgerRow(R, 'OUT', '2', 3), createdAt: new Date(10) },
        { ...ledgerRow(V, 'IN', '2', 3), type: 'VOID', unitPrice: null, voidsMovementId: T, createdAt: new Date(11) },
        ledgerRow(D, 'IN', '20', 5),
      ]);
      await expect(judge(service)).resolves.toBeUndefined();
    });

    it('forgives nothing when the target sits in another ledger (a correction onto a different item)', async () => {
      // R's ledger alone: the target T is not among its rows, so nothing was there to take over.
      const { service } = guardOver([ledgerRow(A, 'IN', '1', 1), { ...ledgerRow(R, 'OUT', '2', 3), createdAt: new Date(10) }]);
      await expect(
        run(() => service.assertNoNewNegatives({ keys: ledgerOf, insertedIds: [R], voidedIds: [], replaces })),
      ).rejects.toMatchObject({ details: { addedAt: [R] } });
    });
  });

  it('judges each named ledger once, however many times the request names it', async () => {
    const { db, service } = guardOver([ledgerRow(A, 'IN', '10', 1)]);
    await run(() =>
      service.assertNoNewNegatives({ keys: [...ledgerOf, ...ledgerOf], insertedIds: [A], voidedIds: [], replaces: [] }),
    );
    expect(db.movement.findMany).toHaveBeenCalledTimes(1);
  });
});

describe('ValuationService cross-ledger propagation (D-018)', () => {
  const P_A = 'a0000000-0000-4000-8000-000000000000';
  const P_B = 'b0000000-0000-4000-8000-000000000000';
  const LINE_AB = 'a1000000-0000-4000-8000-000000000000';
  const LINE_BA = 'b1000000-0000-4000-8000-000000000000';

  type Row = Omit<ReturnType<typeof ledgerRow>, 'unitPrice' | 'sourceUnitCost' | 'unitCost' | 'totalValue'> & {
    projectId: string;
    transferLineId: string | null;
    unitPrice: Prisma.Decimal | null;
    sourceUnitCost: Prisma.Decimal | null;
    unitCost: Prisma.Decimal | null;
    totalValue: Prisma.Decimal | null;
  };

  function row(projectId: string, id: string, fields: Partial<Row>, day: number): Row {
    return {
      ...ledgerRow(id, 'IN', '1', day),
      projectId,
      transferLineId: null,
      unitPrice: null,
      // Every stored figure is the stale zero a pending receipt left behind.
      unitCost: new Prisma.Decimal(0),
      totalValue: new Prisma.Decimal(0),
      ...fields,
    } as Row;
  }

  /**
   * A: a receipt of 100 just priced at 10 (its stored cost still the provisional 0), then 40 sent
   * to B on day 2, and on day 5 the 10 that B sent back. B: the 40 received on day 3, 10 of it
   * sent back to A on day 4. Cost flows A -> B -> A, and every receipt is dated after its dispatch.
   */
  function world() {
    return stub([
      row(P_A, 'a-receipt', { type: 'RECEIPT', qty: new Prisma.Decimal(100), unitPrice: new Prisma.Decimal(10) }, 1),
      row(P_A, 'a-out', { type: 'TRANSFER_OUT', direction: 'OUT', qty: new Prisma.Decimal(40), transferLineId: LINE_AB }, 2),
      row(P_B, 'b-in', { type: 'TRANSFER_IN', qty: new Prisma.Decimal(40), sourceUnitCost: new Prisma.Decimal(0), transferLineId: LINE_AB }, 3),
      row(P_B, 'b-out', { type: 'TRANSFER_OUT', direction: 'OUT', qty: new Prisma.Decimal(10), transferLineId: LINE_BA }, 4),
      row(P_A, 'a-in', { type: 'TRANSFER_IN', qty: new Prisma.Decimal(10), sourceUnitCost: new Prisma.Decimal(0), transferLineId: LINE_BA }, 5),
    ]);
  }

  /** An in-memory database over `rows`: just the queries the recompute and propagation make. */
  function stub(rows: Row[]) {
    const lines = new Map<string, string | null>(
      [...new Set(rows.map((r) => r.transferLineId).filter((id): id is string => id !== null))].map((id) => [id, '0']),
    );
    const reads: string[] = [];
    type Where = Record<string, unknown>;
    /** Each earliest-affected-row query as `projectId:ids`, in order: where each replay was asked to resume from. */
    const resumes: string[] = [];
    const db = {
      $queryRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        if (!sqlOf(strings).includes('"id" = ANY(')) return [{ id: ITEM, qty: '0' }];
        resumes.push(`${String(values[1])}:${(values[3] as string[]).join(',')}`);
        // None found: every replay here is a whole one, so the tests below keep their pre-M24 meaning.
        return [];
      }),
      // The batched movement write (`writeValuations`): ids, unit costs and totals as three arrays. It answers every id
      // as touched, because one test below replays rows that are not in `rows`. The balance and checkpoint statements
      // change nothing these tests read.
      $executeRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        if (!sqlOf(strings).includes('UPDATE "movements"')) return 1;
        const [ids, costs, totals] = values as [string[], string[], string[]];
        ids.forEach((id, i) => {
          const target = rows.find((r) => r.id === id);
          if (!target) return;
          target.unitCost = new Prisma.Decimal(costs[i]!);
          target.totalValue = new Prisma.Decimal(totals[i]!);
        });
        return ids.length;
      }),
      movement: {
        findMany: jest.fn(async ({ where }: { where: Where }) => {
          if (typeof where.projectId === 'string') {
            reads.push(where.projectId);
            return rows.filter((r) => r.projectId === where.projectId).map((r) => ({ ...r }));
          }
          // The live TRANSFER_INs of one line.
          if (typeof where.transferLineId === 'string') {
            return rows
              .filter((r) => r.transferLineId === where.transferLineId && r.type === where.type && !r.voided)
              .map((r) => ({ id: r.id, projectId: r.projectId, sourceUnitCost: r.sourceUnitCost }));
          }
          const ids = (where.id as { in: string[] }).in;
          return rows.filter((r) => ids.includes(r.id) && r.transferLineId !== null).map((r) => ({ id: r.id, transferLineId: r.transferLineId }));
        }),
        updateMany: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, string> }) => {
          const target = rows.find((r) => r.id === where.id);
          if (!target) return { count: 0 };
          for (const [key, value] of Object.entries(data)) (target as Record<string, unknown>)[key] = new Prisma.Decimal(value);
          return { count: 1 };
        }),
      },
      transferLine: {
        updateMany: jest.fn(async ({ where, data }: { where: { id: string }; data: { unitCost: string } }) => {
          lines.set(where.id, data.unitCost);
          return { count: 1 };
        }),
        count: jest.fn(async () => lines.size),
      },
      itemBalance: { upsert: jest.fn(async () => undefined) },
    };
    return { rows, lines, reads, resumes, db, service: new ValuationService({ db } as unknown as PrismaService) };
  }

  const cost = (rows: Row[], id: string) => rows.find((r) => r.id === id)!.unitCost!.toString();

  it('propagation stops at a fixpoint across A->B then B->A', async () => {
    const { service, rows, lines, reads } = world();
    const result = await run(() => service.recompute(P_A, ITEM, { movementIds: ['a-receipt'] }));

    // A, then B (its TRANSFER_IN re-sourced), then A again (B's dispatch back changed) -- and stop.
    expect(reads).toEqual([P_A, P_B, P_A]);
    for (const p of [P_A, P_B]) expect(reads.filter((r) => r === p).length).toBeLessThanOrEqual(2);

    expect(cost(rows, 'a-out')).toBe('10');
    expect(lines.get(LINE_AB)).toBe('10');
    expect(rows.find((r) => r.id === 'b-in')!.sourceUnitCost!.toString()).toBe('10');
    expect(cost(rows, 'b-in')).toBe('10');
    expect(cost(rows, 'b-out')).toBe('10');
    expect(lines.get(LINE_BA)).toBe('10');
    expect(rows.find((r) => r.id === 'a-in')!.sourceUnitCost!.toString()).toBe('10');
    expect(cost(rows, 'a-in')).toBe('10');
    // The first ledger's result, as before propagation existed: 100 - 40 + 10.
    expect(result.qty.toFixed(0)).toBe('70');
  });

  it('does no propagation work when no TRANSFER_OUT changed', async () => {
    const { service, db, reads } = world();
    await run(() => service.recompute(P_A, ITEM, { movementIds: ['a-receipt'] }));
    db.transferLine.updateMany.mockClear();
    reads.length = 0;
    await run(() => service.recompute(P_A, ITEM, { movementIds: ['a-receipt'] }));
    expect(reads).toEqual([P_A]);
    expect(db.transferLine.updateMany).not.toHaveBeenCalled();
  });

  it('replays each destination from the TRANSFER_IN it re-sourced (D-195)', async () => {
    const { service, resumes } = world();
    await run(() => service.recompute(P_A, ITEM, { movementIds: ['a-receipt'] }));
    // A from the priced receipt, B from its re-sourced TRANSFER_IN, then A again from the one B's dispatch re-sourced.
    expect(resumes).toEqual([`${P_A}:a-receipt`, `${P_B}:b-in`, `${P_A}:a-in`]);
  });

  it('merges the TRANSFER_INs re-sourced in one queued destination into one replay from the earliest', async () => {
    const LINE_2 = 'a2000000-0000-4000-8000-000000000000';
    const { service, resumes, reads } = stub([
      row(P_A, 'a-receipt', { type: 'RECEIPT', qty: new Prisma.Decimal(100), unitPrice: new Prisma.Decimal(10) }, 1),
      row(P_A, 'a-out-1', { type: 'TRANSFER_OUT', direction: 'OUT', qty: new Prisma.Decimal(10), transferLineId: LINE_AB }, 2),
      row(P_A, 'a-out-2', { type: 'TRANSFER_OUT', direction: 'OUT', qty: new Prisma.Decimal(10), transferLineId: LINE_2 }, 3),
      row(P_B, 'b-in-1', { type: 'TRANSFER_IN', qty: new Prisma.Decimal(10), sourceUnitCost: new Prisma.Decimal(0), transferLineId: LINE_AB }, 4),
      row(P_B, 'b-in-2', { type: 'TRANSFER_IN', qty: new Prisma.Decimal(10), sourceUnitCost: new Prisma.Decimal(0), transferLineId: LINE_2 }, 5),
    ]);
    await run(() => service.recompute(P_A, ITEM, { movementIds: ['a-receipt'] }));
    expect(resumes).toEqual([`${P_A}:a-receipt`, `${P_B}:b-in-1,b-in-2`]);
    expect(reads).toEqual([P_A, P_B]);
  });

  /** D-239: a short transfer's rest is a second TRANSFER_IN on the same line. */
  const twoReceipts = (second: Partial<Row> = {}) =>
    stub([
      row(P_A, 'a-receipt', { type: 'RECEIPT', qty: new Prisma.Decimal(100), unitPrice: new Prisma.Decimal(10) }, 1),
      row(P_A, 'a-out', { type: 'TRANSFER_OUT', direction: 'OUT', qty: new Prisma.Decimal(40), transferLineId: LINE_AB }, 2),
      row(P_B, 'b-in-1', { type: 'TRANSFER_IN', qty: new Prisma.Decimal(25), sourceUnitCost: new Prisma.Decimal(0), transferLineId: LINE_AB }, 3),
      row(P_B, 'b-in-2', { type: 'TRANSFER_IN', qty: new Prisma.Decimal(15), sourceUnitCost: new Prisma.Decimal(0), transferLineId: LINE_AB, ...second }, 5),
    ]);

  it('re-sources every live TRANSFER_IN of a line received in parts, in one replay of the destination (D-239)', async () => {
    const { service, rows, resumes, reads } = twoReceipts();
    await run(() => service.recompute(P_A, ITEM, { movementIds: ['a-receipt'] }));
    for (const id of ['b-in-1', 'b-in-2']) {
      expect(rows.find((r) => r.id === id)!.sourceUnitCost!.toString()).toBe('10');
      expect(cost(rows, id)).toBe('10');
    }
    expect(rows.find((r) => r.id === 'b-in-2')!.totalValue!.toString()).toBe('150');
    expect(resumes).toEqual([`${P_A}:a-receipt`, `${P_B}:b-in-1,b-in-2`]);
    expect(reads).toEqual([P_A, P_B]);
  });

  it('a second TRANSFER_IN already at the new cost is left alone and the first is still re-sourced (D-239)', async () => {
    const { service, rows, resumes } = twoReceipts({ sourceUnitCost: new Prisma.Decimal(10) });
    await run(() => service.recompute(P_A, ITEM, { movementIds: ['a-receipt'] }));
    expect(resumes).toEqual([`${P_A}:a-receipt`, `${P_B}:b-in-1`]);
    expect(cost(rows, 'b-in-1')).toBe('10');
  });

  /** The bound counts lines, not receipts: 20 alternations with every line received in two parts stay within lines + 1. */
  it('a late price propagates through alternations whose every line was received in two parts, within the bound (D-239)', async () => {
    const HOPS = 20;
    const rows: Row[] = [row(P_A, 'receipt', { type: 'RECEIPT', qty: new Prisma.Decimal(1000), unitPrice: new Prisma.Decimal(10) }, 1)];
    for (let i = 0; i < HOPS; i += 1) {
      const [from, to] = i % 2 === 0 ? [P_A, P_B] : [P_B, P_A];
      const line = `line-${i}`;
      rows.push(row(from, `out-${i}`, { type: 'TRANSFER_OUT', direction: 'OUT', qty: new Prisma.Decimal(1000), transferLineId: line }, 10 + 3 * i));
      for (const [part, qty] of [[1, 600], [2, 400]] as const) {
        rows.push(row(to, `in-${i}-${part}`, { type: 'TRANSFER_IN', qty: new Prisma.Decimal(qty), sourceUnitCost: new Prisma.Decimal(0), transferLineId: line }, 10 + 3 * i + part));
      }
    }
    const { service, reads } = stub(rows);
    await run(() => service.recompute(P_A, ITEM, { movementIds: ['receipt'] }));
    expect(rows.filter((r) => r.type.startsWith('TRANSFER')).every((r) => r.unitCost!.toString() === '10')).toBe(true);
    for (const p of [P_A, P_B]) expect(reads.filter((r) => r === p).length).toBeLessThanOrEqual(HOPS + 1);
  });

  /**
   * Review ruling R5: two sites shuttling their whole stock 60 times, the worst case. Every
   * dispatch empties its site, so its cost is exactly the previous hop's, and each round of the
   * worklist settles exactly one more hop, so this takes about 60 replays in all -- far past any flat cap -- yet no ledger
   * is replayed more than the item's transfer lines + 1, and the late price reaches the end.
   */
  it('a late price on the first receipt propagates through 60 A<->B alternations', async () => {
    const HOPS = 60;
    const rows: Row[] = [
      row(P_A, 'receipt', { type: 'RECEIPT', qty: new Prisma.Decimal(1000), unitPrice: new Prisma.Decimal(10) }, 1),
    ];
    for (let i = 0; i < HOPS; i += 1) {
      const [from, to] = i % 2 === 0 ? [P_A, P_B] : [P_B, P_A];
      const line = `line-${i}`;
      rows.push(row(from, `out-${i}`, { type: 'TRANSFER_OUT', direction: 'OUT', qty: new Prisma.Decimal(1000), transferLineId: line }, 10 + 2 * i));
      rows.push(
        row(to, `in-${i}`, { type: 'TRANSFER_IN', qty: new Prisma.Decimal(1000), sourceUnitCost: new Prisma.Decimal(0), transferLineId: line }, 11 + 2 * i),
      );
    }
    const { service, lines, reads } = stub(rows);
    await run(() => service.recompute(P_A, ITEM, { movementIds: ['a-receipt'] }));

    const last = rows.find((r) => r.id === `in-${HOPS - 1}`)!;
    expect(last.sourceUnitCost!.toString()).toBe('10');
    expect(last.unitCost!.toString()).toBe('10');
    expect(lines.get(`line-${HOPS - 1}`)).toBe('10');
    expect(rows.filter((r) => r.type.startsWith('TRANSFER')).every((r) => r.unitCost!.toString() === '10')).toBe(true);
    expect(reads.length).toBeGreaterThan(50);
    for (const p of [P_A, P_B]) expect(reads.filter((r) => r === p).length).toBeLessThanOrEqual(HOPS + 1);
  });

  it('throws INTERNAL when one ledger is replayed more often than the per-ledger bound', async () => {
    const { service, db } = world();
    // A ledger whose TRANSFER_OUT reads as changed on every replay never reaches a fixpoint.
    let flip = 0;
    db.movement.findMany.mockImplementation((async ({ where }: { where: Record<string, unknown> }) => {
      if (typeof where.projectId === 'string') {
        flip += 1;
        return [
          row(String(where.projectId), `r${flip}`, { type: 'RECEIPT', qty: new Prisma.Decimal(10), unitPrice: new Prisma.Decimal(flip) }, 1),
          row(String(where.projectId), `o${flip}`, { type: 'TRANSFER_OUT', direction: 'OUT', qty: new Prisma.Decimal(1), transferLineId: LINE_AB }, 2),
        ];
      }
      if (typeof where.transferLineId === 'string') return [{ id: 'in', projectId: P_B, sourceUnitCost: new Prisma.Decimal(-1) }];
      return (where.id as { in: string[] }).in.map((id) => ({ id, transferLineId: LINE_AB }));
    }) as never);
    // Two live lines: no ledger may be replayed more than 3 times.
    await expect(run(() => service.recompute(P_A, ITEM, { movementIds: ['a-receipt'] }))).rejects.toMatchObject({
      code: ERROR_CODES.INTERNAL,
      details: { projectId: P_B, replays: 4, bound: 3 },
    });
    // A, then B three times; the fourth replay of B is refused before it runs.
    expect(flip).toBe(4);
  });
});

describe('ValuationService partial replay (M24, D-195)', () => {
  const R = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
  const priced = (id: string, qty: string, price: string, day: number) => ({ ...ledgerRow(id, 'IN', qty, day), unitPrice: new Prisma.Decimal(price) });
  /** Six rows; at checkpointEvery 2 the whole replay stores states after R(2), R(4) and R(6). */
  const fixture = () => [
    priced(R(1), '10', '10', 1),
    priced(R(2), '10', '20', 2),
    ledgerRow(R(3), 'OUT', '5', 3),
    priced(R(4), '10', '40', 4),
    ledgerRow(R(5), 'OUT', '5', 5),
    priced(R(6), '10', '16', 6),
  ];
  type Row = ReturnType<typeof fixture>[number];
  const keyOf = (row: Row) => ({ id: row.id, occurredAt: row.occurredAt, createdAt: row.createdAt });
  const whole = (rows: Row[], every: number | null = 2) =>
    replayFrom(ZERO_STATE, toEngine(rows as unknown as LedgerRow[]), { ...WHOLE_LEDGER, checkpointEvery: every });

  /** The segment `readSegments` would return for a resume from the whole replay's state after `afterId` (null: from the start). */
  function segmentAfter(rows: Row[], afterId: string | null, returnSourceBefore: Row | null = null): LedgerSegment {
    const states = new Map(whole(rows, 1).checkpoints.map((c) => [c.id, c.state]));
    const at = afterId === null ? -1 : rows.findIndex((r) => r.id === afterId);
    const after = afterId === null ? null : rows[at]!;
    return {
      from: after === null ? null : { ...keyOf(after), state: states.get(after.id)! },
      rows: rows.slice(at + 1).map((r) => ({ ...(r as unknown as LedgerRow), reversed: false, voidOfLedgerRow: false })),
      tailLength: 0,
      returnSourceBefore: returnSourceBefore === null ? null : keyOf(returnSourceBefore),
    };
  }

  /** A service at checkpointEvery 2 over `rows`, whose earliest-affected-row query finds `earliest`. */
  function partial(rows: Row[], earliest: Row | null) {
    const ctx = setup(PRICED);
    ctx.db.movement.findMany.mockImplementation((async () => rows) as never);
    ctx.db.$queryRaw.mockImplementation(async (strings: TemplateStringsArray) => {
      ctx.raw.push(sqlOf(strings));
      if (sqlOf(strings).includes('"id" = ANY(')) return earliest === null ? [] : [keyOf(earliest)];
      return [{ id: ITEM, qty: '0' }];
    });
    const service = new ValuationService({ db: ctx.db } as unknown as PrismaService, 2);
    const readSegments = jest.spyOn(service, 'readSegments');
    return { ...ctx, service, readSegments };
  }

  /** Every row stored exactly as the whole replay values it, except the ids in `stale`, stored unvalued. */
  function valued(rows: Row[], stale: string[] = []) {
    const byId = new Map(whole(rows).movements.map((m) => [m.id, m]));
    return rows.map((r) =>
      stale.includes(r.id)
        ? r
        : { ...r, unitCost: new Prisma.Decimal(byId.get(r.id)!.unitCost.toString()), totalValue: new Prisma.Decimal(byId.get(r.id)!.totalValue.toString()) },
    ) as Row[];
  }

  const ledgerOf = { projectId: PROJECT, itemId: ITEM };
  const request = (row: Row) => [{ stateAt: { kind: 'BEFORE_ROW', key: keyOf(row) }, rowsAfter: null, until: { kind: 'END' } }];

  it('recompute with movement ids that are not in the ledger replays the whole ledger', async () => {
    const rows = valued(fixture());
    const { service, db, readSegments } = partial(rows, null);
    await run(() => service.recompute(PROJECT, ITEM, { movementIds: ['99999999-9999-4999-8999-999999999999'] }));
    expect(readSegments).not.toHaveBeenCalled();
    expect(db.movement.findMany).toHaveBeenCalledTimes(1);
    const deletes = executed(db, 'DELETE FROM "ledger_checkpoints"');
    expect(deletes.map((d) => d.values)).toEqual([[COMPANY, PROJECT, ITEM]]);
    expect(executed(db, 'INSERT INTO "ledger_checkpoints"')[0]!.values[3]).toEqual([R(2), R(4), R(6)]);
  });

  it('resumes from the checkpoint strictly before the earliest affected row and writes only the window', async () => {
    const rows = valued(fixture(), [R(5), R(6)]);
    const { service, db, readSegments } = partial(rows, rows[4]!);
    readSegments.mockResolvedValue([segmentAfter(rows, R(4))]);
    const result = await run(() => service.recompute(PROJECT, ITEM, { movementIds: [R(6), R(5)] }));
    const expected = whole(rows);

    // The bound is BEFORE the earliest row (R5), never at or after it.
    expect(readSegments.mock.calls).toEqual([[ledgerOf, request(rows[4]!)]]);
    expect(db.movement.findMany).not.toHaveBeenCalled();
    // Only the window's stale rows are written, with the whole replay's figures.
    const byId = new Map(expected.movements.map((m) => [m.id, m]));
    expect(executed(db, 'UPDATE "movements"')[0]!.values.slice(0, 3)).toEqual([
      [R(5), R(6)],
      [byId.get(R(5))!.unitCost.toString(), byId.get(R(6))!.unitCost.toString()],
      [byId.get(R(5))!.totalValue.toString(), byId.get(R(6))!.totalValue.toString()],
    ]);
    // replaceCheckpoints with a resumed-from position: only checkpoints AFTER R4 are deleted, and the one after R6 is
    // written, numbered as the whole replay numbers it.
    const deletes = executed(db, 'DELETE FROM "ledger_checkpoints"');
    expect(deletes).toHaveLength(1);
    expect(deletes[0]!.sql).toContain('("occurredAt", "movementCreatedAt", "movementId")\n            > (?::timestamp(3), ?::timestamp(3), ?::uuid)');
    expect(deletes[0]!.values).toEqual([COMPANY, PROJECT, ITEM, rows[3]!.occurredAt.toISOString(), rows[3]!.createdAt.toISOString(), R(4)]);
    const cp6 = expected.checkpoints.find((c) => c.id === R(6))!;
    expect(executed(db, 'INSERT INTO "ledger_checkpoints"')[0]!.values.slice(3)).toEqual([
      [R(6)],
      [rows[5]!.occurredAt.toISOString()],
      [rows[5]!.createdAt.toISOString()],
      ['6'],
      [cp6.state.qty.toFixed()],
      [cp6.state.avgCost.toFixed()],
      ['0'],
    ]);
    // The balance is the whole ledger's, both stamps one instant.
    const balance = executed(db, 'item_balances')[0]!.values;
    expect(balance).toEqual(expect.arrayContaining([expected.qty.toString(), expected.avgCost.toString(), expected.value.toString()]));
    expect(result.movements.map((m) => m.id)).toEqual([R(5), R(6)]);
  });

  it('restarts before the issue a return in the window names, until no return reaches past the checkpoint', async () => {
    const rows = valued(fixture());
    const { service, db, readSegments } = partial(rows, rows[5]!);
    readSegments
      .mockResolvedValueOnce([segmentAfter(rows, R(4), rows[2]!)])
      .mockResolvedValueOnce([segmentAfter(rows, R(2), rows[1]!)])
      .mockResolvedValueOnce([segmentAfter(rows, R(1))]);
    await run(() => service.recompute(PROJECT, ITEM, { movementIds: [R(6)] }));
    expect(readSegments.mock.calls).toEqual([
      [ledgerOf, request(rows[5]!)],
      [ledgerOf, request(rows[2]!)],
      [ledgerOf, request(rows[1]!)],
    ]);
    // The last segment is the one replayed: resumed from R1, so checkpoints after R1 are replaced.
    expect(executed(db, 'DELETE FROM "ledger_checkpoints"')[0]!.values.slice(3)).toEqual([
      rows[0]!.occurredAt.toISOString(),
      rows[0]!.createdAt.toISOString(),
      R(1),
    ]);
    expect(executed(db, 'INSERT INTO "ledger_checkpoints"')[0]!.values[3]).toEqual([R(2), R(4), R(6)]);
  });

  it('a segment with no checkpoint before the row is the whole ledger, replayed from the empty state', async () => {
    const rows = valued(fixture(), [R(1)]);
    const { service, db, readSegments } = partial(rows, rows[0]!);
    readSegments.mockResolvedValue([segmentAfter(rows, null)]);
    await run(() => service.recompute(PROJECT, ITEM, { movementIds: [R(1)] }));
    expect(db.movement.findMany).not.toHaveBeenCalled();
    expect(executed(db, 'DELETE FROM "ledger_checkpoints"').map((d) => d.values)).toEqual([[COMPANY, PROJECT, ITEM]]);
    expect(executed(db, 'INSERT INTO "ledger_checkpoints"')[0]!.values[3]).toEqual([R(2), R(4), R(6)]);
    expect(executed(db, 'UPDATE "movements"')[0]!.values[0]).toEqual([R(1)]);
  });

  describe('assertNoNewNegatives on a resumed window', () => {
    /** Receipt 10, issue 15 (-5, already negative), receipt 20 (15), then the request's issue. */
    const ledger = (issueQty: string) => [
      priced(R(1), '10', '10', 1),
      ledgerRow(R(2), 'OUT', '15', 2),
      priced(R(3), '20', '10', 3),
      ledgerRow(R(4), 'OUT', issueQty, 4),
    ];

    it('passes a window with no negative position without replaying the whole ledger', async () => {
      const rows = valued(ledger('1'));
      const { service, db, readSegments } = partial(rows, rows[3]!);
      readSegments.mockResolvedValue([segmentAfter(rows, R(3))]);
      await run(() => service.assertNoNewNegatives({ keys: [ledgerOf], insertedIds: [R(4)], voidedIds: [], replaces: [] }));
      expect(db.movement.findMany).not.toHaveBeenCalled();
      expect(readSegments).toHaveBeenCalledTimes(1);
    });

    it('judges a window that reads negative on a whole replay, so negatives before the window are known', async () => {
      const rows = valued(ledger('20'));
      const { service, db, readSegments } = partial(rows, rows[3]!);
      readSegments.mockResolvedValue([segmentAfter(rows, R(3))]);
      await expect(
        run(() => service.assertNoNewNegatives({ keys: [ledgerOf], insertedIds: [R(4)], voidedIds: [], replaces: [] })),
      ).rejects.toMatchObject({
        code: ERROR_CODES.INSUFFICIENT_STOCK,
        // R2 is before the window: only the whole replay sees it.
        details: { negativeAt: [R(2), R(4)], addedAt: [R(4)] },
      });
      expect(db.movement.findMany).toHaveBeenCalledTimes(1);
      // The resumed window, then the whole ledger: one checkpoint delete of each kind.
      expect(executed(db, 'DELETE FROM "ledger_checkpoints"').map((d) => d.values.length)).toEqual([6, 3]);
    });

    it('passes the ids it inserted and voided as where the window may start', async () => {
      const rows = valued(ledger('1'));
      const { service, db } = partial(rows, null);
      await run(() => service.assertNoNewNegatives({ keys: [ledgerOf], insertedIds: [R(4)], voidedIds: [R(1)], replaces: [] }));
      const earliest = (db.$queryRaw.mock.calls as [TemplateStringsArray, ...unknown[]][]).find(([strings]) => sqlOf(strings).includes('"id" = ANY('))!;
      expect(earliest.slice(1)).toEqual([COMPANY, PROJECT, ITEM, [R(4), R(1)]]);
    });

    it('over two ledgers, tells each ledger only its own ids (Task 5 minor 3)', async () => {
      const rows = valued(ledger('1'));
      const { service, db } = partial(rows, null);
      const OTHER = '99999999-0000-4000-8000-000000000000';
      db.$queryRaw.mockImplementation((async (strings: TemplateStringsArray) => {
        const sql = sqlOf(strings);
        // The one ledger-of-each-id read: R4 is a row of this ledger, R1 of the other project's.
        if (sql.includes('AS "projectId"')) return [{ id: R(4), projectId: PROJECT, itemId: ITEM }, { id: R(1), projectId: OTHER, itemId: ITEM }];
        if (sql.includes('"id" = ANY(')) return [];
        return [{ id: ITEM, qty: '0' }];
      }) as never);
      await run(() =>
        service.assertNoNewNegatives({ keys: [ledgerOf, { projectId: OTHER, itemId: ITEM }], insertedIds: [R(4)], voidedIds: [R(1)], replaces: [] }),
      );
      const lookups = (db.$queryRaw.mock.calls as [TemplateStringsArray, ...unknown[]][])
        .filter(([strings]) => sqlOf(strings).includes('"id" = ANY(') && sqlOf(strings).includes('LIMIT 1'))
        .map((call) => call.slice(1));
      expect(lookups).toEqual([
        [COMPANY, PROJECT, ITEM, [R(4)]],
        [COMPANY, OTHER, ITEM, [R(1)]],
      ]);
    });
  });

  describe('readSegments', () => {
    it('bounds each request as one statement and maps its rows, checkpoint and return source', async () => {
      const { db, service } = setup(PRICED);
      const k = { id: R(4), occurredAt: new Date(4), createdAt: new Date(40) };
      const avg = '533.3333333333333333333333333';
      db.$queryRaw.mockImplementation((async () => [
        { req: 1, kind: 'returnSource', id: R(1), occurredAt: new Date(1), createdAt: new Date(1) },
        { ...ledgerRow(R(6), 'IN', '3', 6), req: 0, kind: 'row', reversed: false, voidOfLedgerRow: false, inTail: false },
        { ...ledgerRow(R(5), 'OUT', '2', 5), req: 0, kind: 'row', reversed: true, voidOfLedgerRow: false, inTail: true },
        { req: 0, kind: 'from', id: R(4), occurredAt: new Date(4), createdAt: new Date(40), qty: new Prisma.Decimal('7.5'), checkpointAvgCost: avg, rowsFolded: 512, pricePendingCount: 2 },
      ]) as never);
      const segments = await run(() =>
        service.readSegments(ledgerOf, [
          { stateAt: { kind: 'BEFORE_ROW', key: k }, rowsAfter: null, until: { kind: 'END' } },
          { stateAt: { kind: 'AFTER_ROW', key: k }, rowsAfter: 2, until: { kind: 'BEFORE_DATE', date: new Date(9) } },
        ]),
      );

      expect(db.$queryRaw).toHaveBeenCalledTimes(1);
      const [strings, ...values] = db.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
      const sql = Prisma.sql(strings, ...(values as Prisma.Sql[])).sql;
      // Checkpoints count only under a stamped balance.
      expect(sql).toContain('b."checkpointStamp" = b."updatedAt"');
      expect(sql.match(/AND \(SELECT trusted FROM trust\) AND/g)).toHaveLength(2);
      // Request 0: the checkpoint strictly before the row (`<`); request 1: at or before it (`<=`), and rows before a date.
      expect(sql).toContain('(c."occurredAt", c."movementCreatedAt", c."movementId") < (?::timestamp(3), ?::timestamp(3), ?::uuid)');
      expect(sql).toContain('(c."occurredAt", c."movementCreatedAt", c."movementId") <= (?::timestamp(3), ?::timestamp(3), ?::uuid)');
      expect(sql).toContain('m."occurredAt" < ?::timestamp(3)');
      // The rows after the checkpoint come off a row comparison, the return source at or before it.
      expect(sql).toContain('(m."occurredAt", m."createdAt", m."id") > (lo."occurredAt", lo."createdAt", lo.id)');
      expect(sql).toContain('(m."occurredAt", m."createdAt", m."id") <= (cp."occurredAt", cp."createdAt", cp.id)');
      expect(Prisma.sql(strings, ...(values as Prisma.Sql[])).values).toEqual(expect.arrayContaining([COMPANY, PROJECT, ITEM, R(4), null, 2]));

      expect(segments).toHaveLength(2);
      const [first, second] = segments;
      expect(first!.from).toEqual({ id: R(4), occurredAt: new Date(4), createdAt: new Date(40), state: expect.anything() });
      // Every digit of the stored average survives the read.
      expect(first!.from!.state.avgCost.toFixed()).toBe(avg);
      expect([first!.from!.state.qty.toString(), first!.from!.state.rowsFolded, first!.from!.state.pricePendingCount]).toEqual(['7.5', 512, 2]);
      expect(first!.rows.map((r) => `${r.id} ${r.reversed}`)).toEqual([`${R(5)} true`, `${R(6)} false`]);
      expect(first!.tailLength).toBe(1);
      expect(first!.returnSourceBefore).toBeNull();
      expect(second).toEqual({ from: null, rows: [], tailLength: 0, returnSourceBefore: { id: R(1), occurredAt: new Date(1), createdAt: new Date(1) } });

      // segmentContext reads the two flags off the rows.
      const context = segmentContext([{ ...first!.rows[0]!, voidOfLedgerRow: true }, first!.rows[1]!], 3);
      expect([[...context.reversed], [...context.voidsOfLedgerRows], context.checkpointEvery]).toEqual([[R(5)], [R(5)], 3]);
    });

    it('bounds the checkpoint by checkpointBefore as well as stateAt, and by stateAt alone without it (M24 Task 6)', async () => {
      const { db, service } = setup(PRICED);
      db.$queryRaw.mockImplementation((async () => []) as never);
      const k = { id: R(4), occurredAt: new Date(4), createdAt: new Date(40) };
      const source = { id: R(1), occurredAt: new Date(1), createdAt: new Date(10) };
      await run(() =>
        service.readSegments(ledgerOf, [
          { stateAt: { kind: 'AFTER_ROW', key: k }, rowsAfter: 3, until: { kind: 'END' }, checkpointBefore: { kind: 'BEFORE_ROW', key: source } },
          { stateAt: { kind: 'AFTER_ROW', key: k }, rowsAfter: 3, until: { kind: 'END' } },
        ]),
      );
      const [strings, ...values] = db.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
      const statement = Prisma.sql(strings, ...(values as Prisma.Sql[]));
      const checkpoint = '(c."occurredAt", c."movementCreatedAt", c."movementId")';
      // Request 0: at or before the cursor AND strictly before the return's issue; request 1: the cursor only.
      expect(statement.sql).toContain(`${checkpoint} <= (?::timestamp(3), ?::timestamp(3), ?::uuid)\n            AND ${checkpoint} < (?::timestamp(3), ?::timestamp(3), ?::uuid)`);
      expect(statement.sql).toContain(`${checkpoint} <= (?::timestamp(3), ?::timestamp(3), ?::uuid)\n            AND TRUE`);
      expect(statement.values).toEqual(expect.arrayContaining([R(1), source.createdAt.toISOString()]));
    });

    it('issues no statement for no requests', async () => {
      const { db, service } = setup(PRICED);
      expect(await run(() => service.readSegments(ledgerOf, []))).toEqual([]);
      expect(db.$queryRaw).not.toHaveBeenCalled();
    });
  });
});

describe('ledgerKey / parseLedgerKey', () => {
  it('round-trips a ledger key', () => {
    expect(parseLedgerKey(ledgerKey({ projectId: PROJECT, itemId: ITEM }))).toEqual({ projectId: PROJECT, itemId: ITEM });
  });
});
