import type { PrismaService } from '../src/prisma/prisma.service';
import type { ValuationService } from '../src/valuation/valuation.service';
import { formatReport, recomputeCompany, USAGE } from './valuation-recompute';

// M17 T12a/T12b: the report says what --execute rewrites, and a mid-run failure still prints what was done.
const company = '11111111-1111-4111-8111-111111111111';
const item1 = '00000000-0000-4000-8000-000000000001';
const item2 = '00000000-0000-4000-8000-000000000002';
const project = '22222222-2222-4222-8222-222222222222';
const zero = { equals: () => false, toString: () => '1' };

describe('valuation:recompute report', () => {
  it('names the movement rewrite in the usage and the execute summary', () => {
    expect(USAGE).toContain('movements');
    const args = { companyId: company, itemId: null, execute: true };
    expect(formatReport(args, { ledgers: 1, drifted: [], written: 0 })).toContain('movement unit costs and values');
  });

  it('a failure on item 2 prints the partial report (item 1 written) and rethrows', async () => {
    let txCount = 0;
    const db = {
      company: { findFirst: async () => ({ id: company }) },
      movement: { findMany: async () => [{ projectId: project, itemId: item1 }, { projectId: project, itemId: item2 }] },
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
      project: async (_p: string, itemId: string) => {
        if (itemId === item2) throw new Error('boom');
        return { qty: zero, value: zero, avgCost: zero };
      },
      recompute: async () => undefined,
    } as unknown as ValuationService;
    const lines: string[] = [];
    await expect(recomputeCompany(prisma, valuation, { companyId: company, itemId: null, execute: true }, (l) => lines.push(l))).rejects.toThrow('boom');
    expect(txCount).toBe(3); // keys, item 1, item 2
    expect(lines.join('\n')).toContain('recomputed 1 ledger(s) of 1 drifted');
    expect(lines.join('\n')).toContain(`STOPPED at item ${item2}`);
  });
});
