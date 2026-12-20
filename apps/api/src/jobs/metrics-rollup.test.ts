import { Clock } from '../common/clock';
import type { PrismaService } from '../prisma/prisma.service';
import { cancelReasonCode, MetricsRollupJob, mondayOf, rollupWeeks, zonedWeek } from './metrics-rollup';

describe('metrics-rollup weeks (M18-c: Monday in the company zone, D-024)', () => {
  it('mondayOf: every day of a week maps to its Monday', () => {
    // 2027-03-08 is a Monday.
    for (const day of ['2027-03-08', '2027-03-10', '2027-03-14']) expect(mondayOf(day)).toBe('2027-03-08');
    expect(mondayOf('2027-03-07')).toBe('2027-03-01');
    expect(mondayOf('2027-01-01')).toBe('2026-12-28');
  });

  it('zonedWeek: Nairobi (UTC+3) runs from Sunday 21:00 UTC to the next', () => {
    const w = zonedWeek('2027-03-08', 'Africa/Nairobi');
    expect(w.from.toISOString()).toBe('2027-03-07T21:00:00.000Z');
    expect(w.to.toISOString()).toBe('2027-03-14T21:00:00.000Z');
  });

  it('zonedWeek: a DST week is one hour short (Europe/London, 2027-03-28 springs forward)', () => {
    const w = zonedWeek('2027-03-22', 'Europe/London');
    expect(w.from.toISOString()).toBe('2027-03-22T00:00:00.000Z');
    expect(w.to.toISOString()).toBe('2027-03-28T23:00:00.000Z');
  });

  it('rollupWeeks: the zone decides the week at a boundary instant', () => {
    // Sunday 2027-03-14 22:30 UTC is already Monday 01:30 in Nairobi, still Sunday in UTC.
    const at = new Date('2027-03-14T22:30:00.000Z');
    expect(rollupWeeks(at, 'Africa/Nairobi').current.weekStart).toBe('2027-03-15');
    expect(rollupWeeks(at, 'Africa/Nairobi').previous.weekStart).toBe('2027-03-08');
    expect(rollupWeeks(at, 'UTC').current.weekStart).toBe('2027-03-08');
    expect(rollupWeeks(at, 'UTC').previous.weekStart).toBe('2027-03-01');
  });

  it('cancelReasonCode: a CANCEL_REASONS code, else null (M18-a)', () => {
    expect(cancelReasonCode('TOO_EXPENSIVE')).toBe('TOO_EXPENSIVE');
    expect(cancelReasonCode('OTHER')).toBe('OTHER');
    for (const value of [null, undefined, '', 'too_expensive', 'a note the manager wrote']) expect(cancelReasonCode(value)).toBeNull();
  });
});

describe('MetricsRollupJob.runCompany (mocked tenant client)', () => {
  const COMPANY = '00000000-0000-4000-8000-000000000001';
  const NOW = new Date('2027-03-10T09:00:00.000Z'); // Wednesday; the current week starts Monday 2027-03-08 (Nairobi).
  const SIGNUP = new Date('2027-03-01T08:00:00.000Z');
  const counts = {
    activeProjects: 1,
    activeUsers: 2,
    activeStorekeepers: 1,
    movements: 5,
    movementsViaQueue: 1,
    transfersDispatched: 0,
    transfersReceived: 0,
    importsCommitted: 0,
    reportsExported: 0,
    refundedKes: 0,
    cancellations: 1,
    cancelReason: 'not-a-code',
  };

  function build(opts: { activatedAt: Date | null; tenth: Date | null; signup?: Date; existing?: { status: string | null; planId: string | null } | null }) {
    const db = {
      company: { findFirst: jest.fn().mockResolvedValue({ timezone: 'Africa/Nairobi', createdAt: opts.signup ?? SIGNUP }) },
      subscription: {
        findFirst: jest.fn().mockResolvedValue({
          status: 'ACTIVE',
          planId: 'BASIC',
          interval: 'MONTHLY',
          trialEndsAt: null,
          // The stored ACTIVE is stale: the period ended two days ago, so it resolves to GRACE.
          periodEndsAt: new Date('2027-03-08T09:00:00.000Z'),
          graceEndsAt: null,
          cancelsAt: null,
        }),
      },
      project: {
        aggregate: jest
          .fn()
          .mockImplementation((args: { _sum?: unknown }) => Promise.resolve(args._sum ? { _sum: { extraSeats: 3 } } : { _min: { createdAt: SIGNUP } })),
      },
      $queryRaw: jest.fn().mockResolvedValue([counts]),
      companyActivityWeek: { upsert: jest.fn().mockResolvedValue({}), findUnique: jest.fn().mockResolvedValue(opts.existing ?? null) },
      companyMilestone: { findFirst: jest.fn().mockResolvedValue(opts.activatedAt ? { activatedAt: opts.activatedAt } : null), upsert: jest.fn() },
      auditLog: { aggregate: jest.fn().mockResolvedValue({ _min: { at: null } }) },
      movement: {
        aggregate: jest.fn().mockResolvedValue({ _min: { createdAt: SIGNUP } }),
        findFirst: jest.fn().mockResolvedValue(opts.tenth ? { createdAt: opts.tenth } : null),
      },
    };
    const clock = new Clock();
    jest.spyOn(clock, 'now').mockReturnValue(NOW);
    return { db, job: new MetricsRollupJob({ db } as unknown as PrismaService, clock) };
  }

  it('upserts the previous and the current week; the snapshot (resolved status, plan, seats) only into the current one', async () => {
    const { db, job } = build({ activatedAt: null, tenth: null });
    await expect(job.runCompany(COMPANY, {})).resolves.toEqual({ findings: 0 });
    const calls = db.companyActivityWeek.upsert.mock.calls.map(([args]) => args);
    expect(calls.map((c) => c.where.companyId_weekStart)).toEqual([
      { companyId: COMPANY, weekStart: new Date('2027-03-01T00:00:00Z') },
      { companyId: COMPANY, weekStart: new Date('2027-03-08T00:00:00Z') },
    ]);
    const snapshot = { status: 'GRACE', planId: 'BASIC', interval: 'MONTHLY', extraSeats: 3 };
    const stored = { ...counts, cancelReason: null, computedAt: NOW };
    // Both creates carry the snapshot (a week first written by this run).
    for (const c of calls) expect(c.create).toEqual({ companyId: COMPANY, weekStart: c.where.companyId_weekStart.weekStart, ...snapshot, ...stored });
    // An ended week's snapshot is left alone; its counts are refreshed.
    expect(calls[0].update).toEqual(stored);
    expect(calls[1].update).toEqual({ ...snapshot, ...stored });
  });

  it('a previous week whose row the sync route created (null status and plan) takes the snapshot; one with a snapshot does not (M26)', async () => {
    const snapshot = { status: 'GRACE', planId: 'BASIC', interval: 'MONTHLY', extraSeats: 3 };
    const fresh = build({ activatedAt: null, tenth: null, existing: { status: null, planId: null } });
    await fresh.job.runCompany(COMPANY, {});
    expect(fresh.db.companyActivityWeek.upsert.mock.calls[0]![0].update).toMatchObject(snapshot);
    const kept = build({ activatedAt: null, tenth: null, existing: { status: 'ACTIVE', planId: 'BASIC' } });
    await kept.job.runCompany(COMPANY, {});
    expect(kept.db.companyActivityWeek.upsert.mock.calls[0]![0].update).not.toHaveProperty('status');
  });

  it('a previous week that ended before signup gets no row; the current week does', async () => {
    // Signed up Tuesday 2027-03-09: the previous week (to Sunday 2027-03-07 21:00 UTC) ended before the company existed.
    const { db, job } = build({ activatedAt: null, tenth: null, signup: new Date('2027-03-09T06:00:00.000Z') });
    await job.runCompany(COMPANY, {});
    expect(db.companyActivityWeek.upsert.mock.calls.map(([args]) => args.where.companyId_weekStart.weekStart)).toEqual([new Date('2027-03-08T00:00:00Z')]);
    // At the boundary instant itself the previous week is skipped too (it ends exactly as the company starts).
    const edge = build({ activatedAt: null, tenth: null, signup: new Date('2027-03-07T21:00:00.000Z') });
    await edge.job.runCompany(COMPANY, {});
    expect(edge.db.companyActivityWeek.upsert).toHaveBeenCalledTimes(1);
  });

  it('activatedAt: the 10th windowed storekeeper movement, found with skip 9', async () => {
    const tenth = new Date('2027-03-03T07:00:00.000Z');
    const { db, job } = build({ activatedAt: null, tenth });
    await job.runCompany(COMPANY, {});
    const [find] = db.movement.findFirst.mock.calls[0];
    expect(find.skip).toBe(9);
    expect(find.orderBy).toEqual([{ createdAt: 'asc' }, { id: 'asc' }]);
    expect(find.where.createdBy).toEqual({ role: 'STOREKEEPER' });
    expect(find.where.createdAt).toEqual({ gte: SIGNUP, lt: new Date('2027-03-04T08:00:00.000Z') });
    const [upsert] = db.companyMilestone.upsert.mock.calls[0];
    expect(upsert.create.activatedAt).toEqual(tenth);
    expect(upsert.update.activatedAt).toEqual(tenth);
  });

  it('activatedAt latches: once set it is neither recomputed nor written again', async () => {
    const latched = new Date('2027-03-02T07:00:00.000Z');
    const { db, job } = build({ activatedAt: latched, tenth: null });
    await job.runCompany(COMPANY, {});
    expect(db.movement.findFirst).not.toHaveBeenCalled();
    const [upsert] = db.companyMilestone.upsert.mock.calls[0];
    expect(upsert.update).not.toHaveProperty('activatedAt');
    expect(upsert.update).toEqual({ firstProjectAt: SIGNUP, firstUserCreatedAt: null, firstMovementAt: SIGNUP });
  });
});
