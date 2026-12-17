import type { PrismaService } from '../src/prisma/prisma.service';
import type { ValuationService } from '../src/valuation/valuation.service';
import { formatReport, recomputeCompany, USAGE } from './valuation-recompute';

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
    expect(formatReport(args, { ledgers: 1, checked: 1, drifted: [], written: 0 })).toContain('movement unit costs and values');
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
    expect(formatReport({ companyId: company, itemId: null, execute: false }, { ledgers: 2, checked: 2, drifted: [], written: 0 }).split('\n')[0]).toBe(
      `company ${company}: 2 ledger(s) checked`,
    );
  });
});
