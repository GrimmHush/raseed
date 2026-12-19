import type { PrismaService } from '../src/prisma/prisma.service';
import type { LedgerRow, ValuationService } from '../src/valuation/valuation.service';
import { formatReport, recomputeAndRecord, recomputeCompany, staleCheckpoints, USAGE } from './valuation-recompute';

// M17 T12a/T12b: the report says what --execute rewrites, and a mid-run failure still prints what was done.
const company = '11111111-1111-4111-8111-111111111111';
const item1 = '00000000-0000-4000-8000-000000000001';
const item2 = '00000000-0000-4000-8000-000000000002';
const project = '22222222-2222-4222-8222-222222222222';
const project2 = '33333333-3333-4333-8333-333333333333';
const zero = { equals: () => false, toString: () => '1' };

describe('valuation:recompute report', () => {
  it('names the movement rewrite in the usage and the execute summary', () => {
    expect(USAGE).toContain('movements');
    const args = { companyId: company, itemId: null, execute: true };
    expect(formatReport(args, { ledgers: 1, checked: 1, drifted: [], written: 0, changedMovements: 0 })).toContain('movement unit costs and values');
  });

  /**
   * Three ledgers, each drifted: item 1 in one project, item 2 in two. Replaying item 2's SECOND ledger throws, so a
   * count taken per ledger inside the transaction (2) differs from one taken per committed item (1) (T11 review M3).
   */
  const failingOnItem2 = () => {
    let txCount = 0;
    const db = {
      company: { findFirst: async () => ({ id: company }) },
      movement: { findMany: async () => [{ projectId: project, itemId: item1 }, { projectId: project, itemId: item2 }, { projectId: project2, itemId: item2 }] },
      itemBalance: { findMany: async () => [], findUnique: async () => null },
    };
    const prisma = {
      runInTenant: async (_c: unknown, fn: (d: typeof db) => Promise<unknown>) => {
        txCount += 1;
        return fn(db);
      },
    } as unknown as PrismaService;
    const valuation = {
      lockLedgers: async () => undefined,
      project: async (projectId: string, itemId: string) => {
        if (itemId === item2 && projectId === project2) throw new Error('boom');
        return { qty: zero, value: zero, avgCost: zero, rows: [], movements: [] };
      },
      recompute: async () => undefined,
    } as unknown as ValuationService;
    return { prisma, valuation, txCount: () => txCount };
  };

  it('a failure on item 2 prints the partial report (item 1 written) and rethrows', async () => {
    const { prisma, valuation, txCount } = failingOnItem2();
    const lines: string[] = [];
    await expect(recomputeCompany(prisma, valuation, { companyId: company, itemId: null, execute: true }, (l) => lines.push(l))).rejects.toThrow('boom');
    expect(txCount()).toBe(3); // keys, item 1, item 2
    expect(lines.join('\n')).toContain('recomputed 1 ledger(s) of 1 drifted');
    expect(lines.join('\n')).toContain(`STOPPED at item ${item2}`);
  });

  it('M18 (carry O2): the STOPPED line comes first and counts the ledgers checked so far, not every planned one', async () => {
    for (const execute of [true, false]) {
      const { prisma, valuation } = failingOnItem2();
      const lines: string[] = [];
      await expect(recomputeCompany(prisma, valuation, { companyId: company, itemId: null, execute }, (l) => lines.push(l))).rejects.toThrow('boom');
      const printed = lines.join('\n').split('\n');
      expect({ execute, first: printed[0] }).toEqual({ execute, first: `STOPPED at item ${item2}: checked 1 of 3 ledger(s)` });
      expect({ execute, planned: printed.some((l) => l.includes('3 ledger(s) checked')) }).toEqual({ execute, planned: false });
      // The dry run's "nothing was changed" line follows the STOPPED line, never before it.
      expect({ execute, dryRunLine: printed.findIndex((l) => l.includes('DRY RUN')) }).toEqual({ execute, dryRunLine: execute ? -1 : printed.length - 1 });
    }
  });

  it('a full run still heads its report with every ledger checked', () => {
    expect(formatReport({ companyId: company, itemId: null, execute: false }, { ledgers: 2, checked: 2, drifted: [], written: 0, changedMovements: 0 }).split('\n')[0]).toBe(
      `company ${company}: 2 ledger(s) checked`,
    );
  });
});

/**
 * M24 final review I1 (D-195): figures that agree are not enough. A ledger whose balance is stamped (its checkpoints are
 * trusted, so the next save resumes from them) and whose stored checkpoints differ from a whole replay is drifted, and
 * `--execute` rewrites it by the full path. The rows are two receipts; a checkpoint after each is what a whole replay
 * at K = 1 stores.
 */
describe('valuation:recompute: stale checkpoints under agreeing figures (M24 final review I1)', () => {
  const r1 = 'aaaaaaaa-0000-4000-8000-000000000001';
  const r2 = 'aaaaaaaa-0000-4000-8000-000000000002';
  const row = (id: string, qty: string, price: string, n: number) =>
    ({
      id,
      type: 'RECEIPT',
      direction: 'IN',
      qty,
      unitPrice: price,
      pricePending: false,
      sourceUnitCost: null,
      voided: false,
      voidsMovementId: null,
      sourceMovementId: null,
      occurredAt: new Date(Date.UTC(2026, 0, n)),
      createdAt: new Date(Date.UTC(2026, 0, n)),
    }) as unknown as LedgerRow;
  const rows = [row(r1, '100', '800', 1), row(r2, '50', '860', 2)];
  /** What a whole replay stores: 100 @ 800, then 150 @ 820. */
  const fresh = [
    { movementId: r1, rowsFolded: 1, qty: '100.000', avgCost: '800', pricePendingCount: 0 },
    { movementId: r2, rowsFolded: 2, qty: '150.000', avgCost: '820', pricePendingCount: 0 },
  ];
  const stamp = new Date('2026-12-19T10:00:00.000Z');
  const same = (v: string) => ({ equals: (other: string) => Number(other) === Number(v), toString: () => v });

  const world = (opts: { checkpoints: typeof fresh; checkpointStamp: Date | null }) => {
    const recomputed: unknown[] = [];
    const db = {
      company: { findFirst: async () => ({ id: company }) },
      movement: { findMany: async (q: { distinct?: unknown }) => (q.distinct ? [{ projectId: project, itemId: item1 }] : []) },
      itemBalance: {
        findMany: async () => [],
        findUnique: async () => ({ qty: '150', value: '123000', avgCost: '820', updatedAt: stamp, checkpointStamp: opts.checkpointStamp }),
      },
      ledgerCheckpoint: { findMany: async () => opts.checkpoints },
    };
    const prisma = { runInTenant: async (_c: unknown, fn: (d: typeof db) => Promise<unknown>) => fn(db) } as unknown as PrismaService;
    const valuation = {
      lockLedgers: async () => undefined,
      project: async () => ({ qty: same('150'), value: same('123000'), avgCost: same('820'), rows, movements: [] }),
      recompute: async (...args: unknown[]) => void recomputed.push(args),
    } as unknown as ValuationService;
    return { prisma, valuation, recomputed };
  };
  const stale = fresh.map((c) => (c.movementId === r1 ? { ...c, qty: '90.000' } : c));

  it('staleCheckpoints counts the mismatches by the reconcile rule', () => {
    expect(staleCheckpoints(rows, fresh)).toBe(0);
    expect(staleCheckpoints(rows, stale)).toBe(1);
  });

  it('a dry run reports the ledger as drifted, figures equal, with a checkpoints line; --execute recomputes it in full', async () => {
    const dry = world({ checkpoints: stale, checkpointStamp: stamp });
    const args = { companyId: company, itemId: null, execute: false };
    const report = await recomputeCompany(dry.prisma, dry.valuation, args);
    expect(report.drifted).toEqual([
      { projectId: project, itemId: item1, stored: { qty: '150', value: '123000', avgCost: '820' }, replayed: { qty: '150', value: '123000', avgCost: '820' }, staleCheckpoints: 1 },
    ]);
    expect(formatReport(args, report).split('\n')).toEqual([
      `company ${company}: 1 ledger(s) checked`,
      `drift item ${item1} project ${project}`,
      '  stored   qty 150  value 123000  avg 820',
      '  replayed qty 150  value 123000  avg 820',
      '  checkpoints 1 mismatch(es) with a whole replay: the next save would resume from a stale checkpoint',
      '1 ledger(s) drifted. DRY RUN: nothing was changed. Add --execute to recompute.',
    ]);
    expect(dry.recomputed).toEqual([]);

    const run = world({ checkpoints: stale, checkpointStamp: stamp });
    const written = await recomputeCompany(run.prisma, run.valuation, { ...args, execute: true });
    expect(written).toMatchObject({ written: 1 });
    expect(run.recomputed).toEqual([[project, item1, 'FULL']]);
  });

  it('fresh checkpoints, or stale ones under an unstamped balance (never read), are not drift', async () => {
    for (const opts of [
      { checkpoints: fresh, checkpointStamp: stamp },
      { checkpoints: stale, checkpointStamp: null },
      { checkpoints: stale, checkpointStamp: new Date(stamp.getTime() + 1) },
    ]) {
      const w = world(opts);
      const report = await recomputeCompany(w.prisma, w.valuation, { companyId: company, itemId: null, execute: true });
      expect({ opts, drifted: report.drifted.length, recomputed: w.recomputed.length }).toEqual({ opts, drifted: 0, recomputed: 0 });
    }
  });
});

/**
 * M25 T3 (M24 closeout, Deferred): a ledger whose balance and checkpoints agree is still drifted when a stored movement
 * cost differs from the replay (the reconcile job's `movement.*` finding, numeric equality). The balance is unstamped,
 * so no checkpoint is read and the movement cost is the only difference.
 */
describe('valuation:recompute: stale stored movement cost under agreeing figures (M25 T3)', () => {
  const ids = ['aaaaaaaa-0000-4000-8000-000000000001', 'aaaaaaaa-0000-4000-8000-000000000002', 'aaaaaaaa-0000-4000-8000-000000000003'];
  const text = (v: string) => ({ toString: () => v });
  const replayedCosts = [
    { id: ids[0], unitCost: text('800'), totalValue: text('80000') },
    { id: ids[1], unitCost: text('820'), totalValue: text('41000') },
    { id: ids[2], unitCost: text('820'), totalValue: text('8200') },
  ];
  const same = (v: string) => ({ equals: (other: string) => Number(other) === Number(v), toString: () => v });

  const world = (stored: { unitCost: string; totalValue: string }[]) => {
    const recomputed: unknown[] = [];
    const db = {
      company: { findFirst: async () => ({ id: company }) },
      movement: { findMany: async (q: { distinct?: unknown }) => (q.distinct ? [{ projectId: project, itemId: item1 }] : []) },
      itemBalance: {
        findMany: async () => [],
        findUnique: async () => ({ qty: '160', value: '129200', avgCost: '820', updatedAt: new Date(0), checkpointStamp: null }),
      },
    };
    const prisma = { runInTenant: async (_c: unknown, fn: (d: typeof db) => Promise<unknown>) => fn(db) } as unknown as PrismaService;
    const valuation = {
      lockLedgers: async () => undefined,
      project: async () => ({
        qty: same('160'),
        value: same('129200'),
        avgCost: same('820'),
        rows: ids.map((id, i) => ({ id, ...stored[i]!, type: 'RECEIPT', direction: 'IN', qty: '1', unitPrice: '1', occurredAt: new Date(0), createdAt: new Date(0) })),
        movements: replayedCosts,
      }),
      recompute: async (...args: unknown[]) => void recomputed.push(args),
    } as unknown as ValuationService;
    return { prisma, valuation, recomputed };
  };
  // Row 1 equals the replay in value but is written differently, so it must not count.
  const fresh = [
    { unitCost: '800.0000', totalValue: '80000' },
    { unitCost: '820', totalValue: '41000' },
    { unitCost: '820', totalValue: '8200' },
  ];

  it('one stale row: the dry run lists the ledger with a movements line, and --execute recomputes it in full', async () => {
    const stored = [fresh[0]!, { unitCost: '999', totalValue: '41000' }, fresh[2]!];
    const dry = world(stored);
    const args = { companyId: company, itemId: null, execute: false };
    const report = await recomputeCompany(dry.prisma, dry.valuation, args);
    expect(report.drifted).toEqual([
      { projectId: project, itemId: item1, stored: { qty: '160', value: '129200', avgCost: '820' }, replayed: { qty: '160', value: '129200', avgCost: '820' }, staleMovements: 1 },
    ]);
    expect(formatReport(args, report)).toContain('  movements 1 stored cost(s) differ from a whole replay');
    expect(dry.recomputed).toEqual([]);

    const run = world(stored);
    await recomputeCompany(run.prisma, run.valuation, { ...args, execute: true });
    expect(run.recomputed).toEqual([[project, item1, 'FULL']]);
  });

  it('two stale rows count 2; a row that differs in both columns counts once; an equal row is not counted', async () => {
    const w = world([{ unitCost: '1', totalValue: '1' }, { unitCost: '820', totalValue: '41000.5' }, fresh[2]!]);
    const report = await recomputeCompany(w.prisma, w.valuation, { companyId: company, itemId: null, execute: false });
    expect(report.drifted.map((d) => d.staleMovements)).toEqual([2]);
  });

  it('numerically equal costs in another format are not drift', async () => {
    const w = world(fresh);
    const report = await recomputeCompany(w.prisma, w.valuation, { companyId: company, itemId: null, execute: false });
    expect(report.drifted).toEqual([]);
  });
});

/**
 * M19 (T5, audit-24 row 30, ruling M19-f, D-181): `--execute` writes VALUATION_RECOMPUTED with the drifted ledgers it
 * rewrote and the movements whose stored cost pair changed; the dry run writes nothing.
 */
describe('valuation:recompute platform audit', () => {
  /**
   * Item 1 in one project, drifted; item 2 in one project, not drifted. Item 1 has three movements; its recompute
   * rewrites two of them (and leaves the third). `failOnItem2` makes item 2's replay throw.
   */
  const world = (opts: { failOnItem2?: boolean } = {}) => {
    const stored = new Map<string, { unitCost: string; totalValue: string }>([
      ['m1', { unitCost: '1', totalValue: '1' }],
      ['m2', { unitCost: '1', totalValue: '2' }],
      ['m3', { unitCost: '5', totalValue: '5' }],
      ['m4', { unitCost: '7', totalValue: '7' }],
    ]);
    const itemOf: Record<string, string> = { m1: item1, m2: item1, m3: item1, m4: item2 };
    const same = { equals: () => true, toString: () => '1' };
    const db = {
      company: { findFirst: async () => ({ id: company }) },
      movement: {
        findMany: async (q: { where: { itemId?: string }; distinct?: unknown }) =>
          q.distinct
            ? [{ projectId: project, itemId: item1 }, { projectId: project, itemId: item2 }]
            : [...stored].filter(([id]) => itemOf[id] === q.where.itemId).map(([id, v]) => ({ id, ...v })),
      },
      itemBalance: { findMany: async () => [], findUnique: async () => ({ qty: 1, value: 1, avgCost: 1 }) },
    };
    const prisma = { runInTenant: async (_c: unknown, fn: (d: typeof db) => Promise<unknown>) => fn(db) } as unknown as PrismaService;
    const valuation = {
      lockLedgers: async () => undefined,
      project: async (_p: string, itemId: string) => {
        if (itemId === item2 && opts.failOnItem2) throw new Error('boom');
        return itemId === item1 ? { qty: zero, value: zero, avgCost: zero, rows: [], movements: [] } : { qty: same, value: same, avgCost: same, rows: [], movements: [] };
      },
      recompute: async (_p: string, itemId: string) => {
        if (itemId === item1) {
          stored.set('m1', { unitCost: '2', totalValue: '2' });
          stored.set('m2', { unitCost: '2', totalValue: '4' });
        }
      },
    } as unknown as ValuationService;
    const entries: unknown[] = [];
    const directory = { recordPlatformAuditStrict: async (entry: unknown) => void entries.push(entry) };
    return { prisma, valuation, directory, entries };
  };

  it('--execute writes VALUATION_RECOMPUTED: the ledgers rewritten and the movements changed', async () => {
    const w = world();
    const args = { companyId: company, itemId: null, execute: true };
    const report = await recomputeAndRecord(w.prisma, w.valuation, w.directory, args, () => undefined);
    expect(report).toMatchObject({ ledgers: 2, written: 1, changedMovements: 2 });
    expect(w.entries).toEqual([
      {
        platformAdminId: null,
        action: 'VALUATION_RECOMPUTED',
        companyId: company,
        details: { via: 'cli', companyId: company, itemId: null, ledgers: 1, changedMovements: 2, stopped: false },
      },
    ]);
  });

  it('the dry run writes no row', async () => {
    const w = world();
    await recomputeAndRecord(w.prisma, w.valuation, w.directory, { companyId: company, itemId: null, execute: false }, () => undefined);
    expect(w.entries).toEqual([]);
  });

  it('a run that stops after an item committed records what committed (stopped) and rethrows the original error', async () => {
    const w = world({ failOnItem2: true });
    await expect(recomputeAndRecord(w.prisma, w.valuation, w.directory, { companyId: company, itemId: null, execute: true }, () => undefined)).rejects.toThrow('boom');
    expect(w.entries).toEqual([expect.objectContaining({ details: expect.objectContaining({ ledgers: 1, changedMovements: 2, stopped: true }) })]);
  });

  it('a failed audit write after a completed run rejects, saying the recompute committed', async () => {
    const w = world();
    const directory = { recordPlatformAuditStrict: async () => Promise.reject(new Error('platform db down')) };
    await expect(
      recomputeAndRecord(w.prisma, w.valuation, directory, { companyId: company, itemId: null, execute: true }, () => undefined),
    ).rejects.toThrow('the recompute committed, but the platform audit row was not written');
  });
});
