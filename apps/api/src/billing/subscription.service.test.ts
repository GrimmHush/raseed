import { DAY_MS, GRACE_DAYS } from '@raseed/shared';
import type { AuditService } from '../audit/audit.service';
import type { Clock } from '../common/clock';
import type { PrismaService } from '../prisma/prisma.service';
import { tenantStorage, type TenantContext } from '../tenancy/tenant-context';
import type { TenantDb } from '../tenancy/tenant.extension';
import { SubscriptionService, type SubscriptionRow } from './subscription.service';

const COMPANY = '00000000-0000-4000-8000-000000000001';
const USER = '00000000-0000-4000-8000-000000000002';
const SUB = '00000000-0000-4000-8000-0000000000aa';
const NOW = new Date('2026-12-10T09:00:00.000Z');

function stored(over: Partial<SubscriptionRow>): SubscriptionRow {
  return {
    id: SUB,
    planId: 'BASIC',
    interval: 'MONTHLY',
    status: 'TRIALING',
    trialEndsAt: null,
    periodEndsAt: null,
    periodStartsAt: null,
    earlierPeriodStarts: [] as Date[],
    graceEndsAt: null,
    cancelledAt: null,
    cancelsAt: null,
    exportUsed: false,
    exportRequestedAt: null,
    extraProjects: 0,
    ...over,
  };
}

/**
 * An in-memory subscriptions table. `updateMany` honours the compare-and-set where clause, and
 * `beforeWrite` runs between the read and the write, standing in for a concurrent payment.
 */
function fakeDb(initial: SubscriptionRow | null, beforeWrite?: (table: { row: SubscriptionRow | null }) => void) {
  const table = { row: initial };
  const findFirst = jest.fn(async () => (table.row ? { ...table.row } : null));
  const updateMany = jest.fn(async (args: { where: Record<string, unknown>; data: Partial<SubscriptionRow> }) => {
    beforeWrite?.(table);
    beforeWrite = undefined;
    const r = table.row;
    const w = args.where;
    const same = (want: unknown, have: Date | null | undefined) =>
      (want === null && have === null) || (want instanceof Date && have instanceof Date && want.getTime() === have.getTime());
    const periodMatches = same(w['periodEndsAt'], r?.periodEndsAt);
    const cancelsMatches = !('cancelsAt' in w) || same(w['cancelsAt'], r?.cancelsAt);
    if (!r || r.id !== w['id'] || r.status !== w['status'] || !periodMatches || !cancelsMatches) return { count: 0 };
    table.row = { ...r, ...args.data };
    return { count: 1 };
  });
  return { table, db: { subscription: { findFirst, updateMany } }, findFirst, updateMany };
}

function setup(initial: SubscriptionRow | null, beforeWrite?: (table: { row: SubscriptionRow | null }) => void) {
  const fake = fakeDb(initial, beforeWrite);
  const record = jest.fn().mockResolvedValue(undefined);
  const clock = { now: () => NOW } as Clock;
  const service = new SubscriptionService({ db: fake.db } as unknown as PrismaService, clock, { record } as unknown as AuditService);
  const run = <T>(fn: () => Promise<T>) => {
    const ctx: TenantContext = {
      companyId: COMPANY,
      userId: USER,
      role: 'MANAGEMENT',
      homeProjectId: null,
      db: fake.db as unknown as TenantDb,
    };
    return tenantStorage.run(ctx, fn);
  };
  return { ...fake, record, service, run };
}

describe('SubscriptionService.current (D-048, A2)', () => {
  it('writes nothing and audits nothing while the stored status is still right', async () => {
    const s = setup(stored({ status: 'TRIALING', trialEndsAt: new Date(NOW.getTime() + DAY_MS) }));
    const out = await s.run(() => s.service.current());
    expect(out).toMatchObject({ status: 'TRIALING', daysLeft: 1 });
    expect(s.updateMany).not.toHaveBeenCalled();
    expect(s.record).not.toHaveBeenCalled();
  });

  it('returns null when the company has no subscription row', async () => {
    const s = setup(null);
    expect(await s.run(() => s.service.current())).toBeNull();
    expect(s.updateMany).not.toHaveBeenCalled();
  });

  it('writes an ended trial through as READ_ONLY, compare-and-set on the read status and period, and audits once', async () => {
    const s = setup(stored({ status: 'TRIALING', trialEndsAt: NOW }));
    const out = await s.run(() => s.service.current());
    expect(out).toMatchObject({ id: SUB, status: 'READ_ONLY', endsAt: null, daysLeft: null, graceEndsAt: null });
    expect(s.updateMany).toHaveBeenCalledTimes(1);
    expect(s.updateMany).toHaveBeenCalledWith({
      where: { id: SUB, status: 'TRIALING', periodEndsAt: null, cancelsAt: null },
      data: { status: 'READ_ONLY', graceEndsAt: null },
    });
    expect(s.table.row?.status).toBe('READ_ONLY');
    expect(s.record).toHaveBeenCalledTimes(1);
    expect(s.record).toHaveBeenCalledWith({
      action: 'SUBSCRIPTION_STATUS_CHANGED',
      entity: 'Subscription',
      entityId: SUB,
      actorId: null,
      before: { status: 'TRIALING', graceEndsAt: null },
      after: { status: 'READ_ONLY', graceEndsAt: null, source: 'clock' },
    });
  });

  it('writes a lapsed period through as GRACE with its grace end', async () => {
    const periodEndsAt = new Date(NOW.getTime() - 1);
    const graceEndsAt = new Date(periodEndsAt.getTime() + GRACE_DAYS * DAY_MS);
    const s = setup(stored({ status: 'ACTIVE', periodEndsAt }));
    const out = await s.run(() => s.service.current());
    expect(out).toMatchObject({ status: 'GRACE', graceEndsAt, endsAt: graceEndsAt, daysLeft: 5 });
    expect(s.updateMany).toHaveBeenCalledWith({
      where: { id: SUB, status: 'ACTIVE', periodEndsAt, cancelsAt: null },
      data: { status: 'GRACE', graceEndsAt },
    });
    expect(s.record).toHaveBeenCalledWith(
      expect.objectContaining({
        before: { status: 'ACTIVE', graceEndsAt: null },
        after: { status: 'GRACE', graceEndsAt: graceEndsAt.toISOString(), source: 'clock' },
      }),
    );
  });

  it('M17 (O1): a scheduled cancel that reached cancelsAt is written through as CANCELLED, no grace, compare-and-set on cancelsAt', async () => {
    const cancelsAt = NOW;
    const s = setup(stored({ status: 'ACTIVE', periodEndsAt: cancelsAt, cancelsAt, cancelledAt: new Date(NOW.getTime() - 9 * DAY_MS) }));
    const out = await s.run(() => s.service.current());
    expect(out).toMatchObject({ status: 'CANCELLED', endsAt: null, daysLeft: null, graceEndsAt: null, cancelsAt });
    expect(s.updateMany).toHaveBeenCalledWith({
      where: { id: SUB, status: 'ACTIVE', periodEndsAt: cancelsAt, cancelsAt },
      data: { status: 'CANCELLED', graceEndsAt: null },
    });
    expect(s.table.row).toMatchObject({ status: 'CANCELLED', cancelsAt });
    expect(s.record).toHaveBeenCalledWith(expect.objectContaining({ after: { status: 'CANCELLED', graceEndsAt: null, source: 'clock' } }));
  });

  it('M17: an undo committing between the read and the write wins; the stale CANCELLED is not written', async () => {
    const s = setup(stored({ status: 'ACTIVE', periodEndsAt: NOW, cancelsAt: NOW }), (table) => {
      // The concurrent change clears cancelsAt (as an undo or a renewal would) and moves the period on.
      table.row = { ...table.row!, cancelsAt: null };
    });
    await s.run(() => s.service.current());
    // The first write missed on cancelsAt; the re-read resolves GRACE (no schedule any more), never CANCELLED.
    expect(s.table.row?.status).not.toBe('CANCELLED');
    expect(s.record).not.toHaveBeenCalledWith(expect.objectContaining({ after: expect.objectContaining({ status: 'CANCELLED' }) }));
  });

  it('a second call after the write-through writes and audits nothing more (one audit per change)', async () => {
    const s = setup(stored({ status: 'TRIALING', trialEndsAt: NOW }));
    await s.run(() => s.service.current());
    await s.run(() => s.service.current());
    expect(s.updateMany).toHaveBeenCalledTimes(1);
    expect(s.record).toHaveBeenCalledTimes(1);
  });

  it('A2: a payment committing between the read and the write wins; status stays ACTIVE and no audit is written', async () => {
    const lapsed = new Date(NOW.getTime() - (GRACE_DAYS + 1) * DAY_MS);
    const renewedTo = new Date(NOW.getTime() + 30 * DAY_MS);
    const s = setup(stored({ status: 'ACTIVE', periodEndsAt: lapsed }), (table) => {
      // The concurrent payment: a new period on the same ACTIVE status.
      table.row = { ...table.row!, status: 'ACTIVE', periodEndsAt: renewedTo, graceEndsAt: null };
    });
    const out = await s.run(() => s.service.current());
    expect(out).toMatchObject({ status: 'ACTIVE', periodEndsAt: renewedTo, endsAt: renewedTo });
    expect(s.updateMany).toHaveBeenCalledTimes(1);
    expect(s.findFirst).toHaveBeenCalledTimes(2);
    expect(s.table.row).toMatchObject({ status: 'ACTIVE', periodEndsAt: renewedTo });
    expect(s.record).not.toHaveBeenCalled();
  });

  it('A2: re-reads at most once; a second lost write returns the re-read resolution without a third read', async () => {
    const s = setup(stored({ status: 'TRIALING', trialEndsAt: NOW }));
    s.updateMany.mockResolvedValue({ count: 0 });
    const out = await s.run(() => s.service.current());
    expect(out).toMatchObject({ status: 'READ_ONLY' });
    expect(s.findFirst).toHaveBeenCalledTimes(2);
    expect(s.updateMany).toHaveBeenCalledTimes(2);
    expect(s.record).not.toHaveBeenCalled();
  });
});
