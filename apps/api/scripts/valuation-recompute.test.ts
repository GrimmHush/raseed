import type { PrismaService } from '../src/prisma/prisma.service';
import type { ValuationService } from '../src/valuation/valuation.service';
import { formatReport, recomputeAndRecord, recomputeCompany, USAGE } from './valuation-recompute';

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
        return { qty: zero, value: zero, avgCost: zero };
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
        return itemId === item1 ? { qty: zero, value: zero, avgCost: zero } : { qty: same, value: same, avgCost: same };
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
