import { ERROR_CODES, dec } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import type { AssetsService } from '../assets/assets.service';
import type { AuditService } from '../audit/audit.service';
import type { PlansService } from '../plans/plans.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { ProjectAccessService } from '../projects/project-access.service';
import { reportLabels } from './report-labels';
import { ReportLimits } from './report-limits';
import { ReportsService, assertWithinLimit, joinedSpellings, rankMovers, withCategorySubtotals, withRunSubtotals } from './reports.service';

const mover = (code: string, issues: number, issuedQty = issues) => ({
  itemId: code,
  code,
  issues,
  issuedQty: dec(issuedQty),
  issuedValue: dec(issuedQty * 10),
});

describe('rankMovers', () => {
  it('ranks by issue count, then issued qty, then code; zero-issue items follow, all SLOW', () => {
    const ranked = rankMovers([mover('Z0', 0), mover('B2', 2, 5), mover('A2', 2, 9), mover('C9', 9), mover('Y0', 0), mover('D1', 1)]);
    expect(ranked.map((r) => [r.rank, r.code, r.section])).toEqual([
      [1, 'C9', 'FAST'],
      [2, 'A2', 'FAST'],
      [3, 'B2', 'SLOW'],
      [4, 'D1', 'SLOW'],
      [5, 'Y0', 'SLOW'],
      [6, 'Z0', 'SLOW'],
    ]);
  });

  it('puts a single issued item in FAST and an odd middle in FAST (the top half rounds up)', () => {
    expect(rankMovers([mover('A', 1)]).map((r) => r.section)).toEqual(['FAST']);
    expect(rankMovers([mover('A', 3), mover('B', 2), mover('C', 1)]).map((r) => r.section)).toEqual(['FAST', 'FAST', 'SLOW']);
    expect(rankMovers([])).toEqual([]);
  });
});

describe('withCategorySubtotals', () => {
  it('closes each category with a subtotal row and returns the grand total', () => {
    const rows = [
      { categoryId: 'c1', category: 'Cement', value: dec('100.50') },
      { categoryId: 'c1', category: 'Cement', value: dec('0.25') },
      { categoryId: 'c2', category: 'Tiles', value: dec('7') },
    ];
    const { rows: out, total } = withCategorySubtotals(
      rows,
      (r) => ({ kind: 'item', ...r }),
      (category, categoryId, value) => ({ kind: 'sub', category, categoryId, value }),
    );
    expect(out).toEqual([
      { kind: 'item', ...rows[0] },
      { kind: 'item', ...rows[1] },
      {
        kind: 'sub',
        category: 'Cement',
        categoryId: 'c1',
        value: dec('100.75'),
      },
      { kind: 'item', ...rows[2] },
      { kind: 'sub', category: 'Tiles', categoryId: 'c2', value: dec('7') },
    ]);
    expect(total.toString()).toBe('107.75');
  });

  it('has no rows and a zero total when empty', () => {
    const { rows, total } = withCategorySubtotals(
      [],
      (r) => r,
      () => ({}),
    );
    expect(rows).toEqual([]);
    expect(total.toString()).toBe('0');
  });
});

describe('withRunSubtotals', () => {
  it('closes every run of one key, including a final run, and a key that comes back starts a new run', () => {
    const rows = [
      { k: 'a', v: 1 },
      { k: 'a', v: 2 },
      { k: 'b', v: 3 },
      { k: 'a', v: 4 },
    ];
    const out = withRunSubtotals(
      rows,
      (r) => r.k,
      (r) => `${r.k}${r.v}`,
      (run) => `sub ${run[0]!.k}=${run.reduce((s, r) => s + r.v, 0)}`,
    );
    expect(out).toEqual(['a1', 'a2', 'sub a=3', 'b3', 'sub b=3', 'a4', 'sub a=4']);
    expect(withRunSubtotals([], String, String, () => 'x')).toEqual([]);
  });
});

describe('joinedSpellings (D-242)', () => {
  const plain = (text: string | null) => text?.replace(/[\u2068\u2069]/g, '') ?? null;

  it('names only the suppliers written in more than one way, each name isolated', () => {
    expect(joinedSpellings([])).toBeNull();
    expect(joinedSpellings([{ name: 'Simba', others: [] }])).toBeNull();
    expect(joinedSpellings([{ name: 'Simba', others: [] }, { name: 'الأمل', others: ['الامل', 'الأمل.'] }])).toBe(
      '\u2068الأمل\u2069 (\u2068الامل\u2069 | \u2068الأمل.\u2069)',
    );
  });

  it('stays short: five suppliers, three other spellings of each, forty letters of a name', () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ name: `S${i}`, others: ['a', 'b', 'c', 'd'] }));
    const text = plain(joinedSpellings(many))!;
    expect(text.split(' · ')).toEqual(['S0', 'S1', 'S2', 'S3', 'S4'].map((s) => `${s} (a | b | c | …)`).concat('…'));
    expect(plain(joinedSpellings([{ name: 'x'.repeat(200), others: ['y'] }]))).toBe(`${'x'.repeat(40)}… (y)`);
  });
});

describe('assertWithinLimit', () => {
  it('passes at the limit and refuses above it with the count and the limit', () => {
    expect(() => assertWithinLimit(5, 5)).not.toThrow();
    try {
      assertWithinLimit(6, 5);
      throw new Error('expected a refusal');
    } catch (e) {
      expect(e).toBeInstanceOf(DomainException);
      const d = e as DomainException;
      expect(d.code).toBe(ERROR_CODES.REPORT_TOO_LARGE);
      expect(d.getStatus()).toBe(422);
      expect(d.details).toEqual({ count: 6, limit: 5 });
    }
  });
});

/**
 * C26 (D-130): transfers and returns COUNT their rows first and refuse over the cap before any row is read, so a
 * long period on a big tenant never loads everything only to refuse it. The fake client fails the test if
 * `findMany` runs on a refused request.
 */
describe('row cap before reading rows', () => {
  const period = { start: new Date('2026-01-01T00:00:00Z'), end: new Date('2026-12-31T23:59:59Z') };
  const ctx = { id: 'TRANSFERS', locale: 'en', labels: reportLabels('en'), scope: 'p1', timezone: 'UTC', period, filters: {} };
  type Private = { transfers(c: unknown): Promise<unknown>; returns(c: unknown): Promise<unknown> };

  function build(counts: { transfers: number; lines: number; movements: number }) {
    const db = {
      transfer: { count: jest.fn().mockResolvedValue(counts.transfers), findMany: jest.fn().mockResolvedValue([]) },
      transferLine: { count: jest.fn().mockResolvedValue(counts.lines) },
      movement: { count: jest.fn().mockResolvedValue(counts.movements), findMany: jest.fn().mockResolvedValue([]) },
    };
    const limits = new ReportLimits();
    const service = new ReportsService(
      { db } as unknown as PrismaService,
      {} as unknown as ProjectAccessService,
      limits,
      {} as unknown as PlansService,
      {} as unknown as AuditService,
      {} as unknown as AssetsService,
    );
    return { db, limits, service: service as unknown as Private };
  }

  const refusal = async (p: Promise<unknown>) => {
    const e = await p.then(
      () => null,
      (err: unknown) => err,
    );
    expect(e).toBeInstanceOf(DomainException);
    return e as DomainException;
  };

  it('transfers over the cap refuse before reading rows: lines plus one subtotal per transfer are counted first', async () => {
    const { db, limits, service } = build({ transfers: 2, lines: 4, movements: 0 });
    jest.spyOn(limits, 'maxRows').mockReturnValue(5);
    const e = await refusal(service.transfers(ctx));
    expect(e.code).toBe(ERROR_CODES.REPORT_TOO_LARGE);
    expect(e.details).toEqual({ count: 6, limit: 5 });
    expect(db.transfer.findMany).not.toHaveBeenCalled();
    // The count uses the report's own filter: the period and the project on either side.
    const where = { occurredAt: { gte: period.start, lte: period.end }, OR: [{ fromProjectId: 'p1' }, { toProjectId: 'p1' }] };
    expect(db.transfer.count).toHaveBeenCalledWith({ where });
    expect(db.transferLine.count).toHaveBeenCalledWith({ where: { transfer: where } });
  });

  it('transfers at the cap read their rows', async () => {
    const { db, limits, service } = build({ transfers: 2, lines: 4, movements: 0 });
    jest.spyOn(limits, 'maxRows').mockReturnValue(6);
    await service.transfers(ctx);
    expect(db.transfer.findMany).toHaveBeenCalledTimes(1);
  });

  it('returns over the cap refuse before reading rows; at the cap they read', async () => {
    const over = build({ transfers: 0, lines: 0, movements: 4 });
    jest.spyOn(over.limits, 'maxRows').mockReturnValue(3);
    const e = await refusal(over.service.returns(ctx));
    expect(e.details).toEqual({ count: 4, limit: 3 });
    expect(over.db.movement.findMany).not.toHaveBeenCalled();
    const whereArg = (over.db.movement.count.mock.calls[0] as [{ where: Record<string, unknown> }])[0].where;
    expect(whereArg).toMatchObject({ voided: false, projectId: 'p1', occurredAt: { gte: period.start, lte: period.end } });

    const at = build({ transfers: 0, lines: 0, movements: 3 });
    jest.spyOn(at.limits, 'maxRows').mockReturnValue(3);
    await at.service.returns(ctx);
    expect(at.db.movement.findMany).toHaveBeenCalledTimes(1);
  });
});
