import type { Clock } from '../common/clock';
import type { PrismaService } from '../prisma/prisma.service';
import type { TenantContext } from '../tenancy/tenant-context';
import { CONTINUED_USE_CACHE_MS, CONTINUED_USE_IP_MAX, CONTINUED_USE_MEMO_MAX, ContinuedUseService } from './continued-use.service';

const EFFECTIVE = new Date('2027-02-01T00:00:00.000Z');
const ctx = (userId: string): Omit<TenantContext, 'db'> => ({
  companyId: '11111111-1111-4111-8111-111111111111',
  userId,
  role: 'MANAGEMENT',
  homeProjectId: null,
  deviceId: 'd',
  ip: '203.0.113.7',
});

function setup(versions: { version: string; effectiveAt: Date }[]) {
  let now = new Date(EFFECTIVE.getTime() + 1);
  const findMany = jest.fn(async () => versions);
  const executeRaw = jest.fn(async (..._args: unknown[]) => 1);
  let sub: Record<string, unknown> | null = { status: 'ACTIVE', trialEndsAt: null, periodEndsAt: new Date('2027-06-01T00:00:00.000Z'), graceEndsAt: null, cancelsAt: null };
  const findFirst = jest.fn(async () => sub);
  const runInTenant = jest.fn(async (_partial: unknown, fn: (db: unknown) => Promise<unknown>) => fn({ $executeRaw: executeRaw, subscription: { findFirst } }));
  const prisma = { raw: { termsVersion: { findMany } }, runInTenant } as unknown as PrismaService;
  const clock = { now: () => now } as unknown as Clock;
  const service = new ContinuedUseService(prisma, clock);
  return { service, findMany, runInTenant, executeRaw, setNow: (d: Date) => (now = d), setSub: (next: Record<string, unknown> | null) => (sub = next) };
}

describe('ContinuedUseService (M17c T6, C5)', () => {
  it('writes once per user and version, then touches the database no more (the memo and the cached version list)', async () => {
    const t = setup([{ version: '2027-01-02', effectiveAt: EFFECTIVE }]);
    await t.service.record(ctx('u1'));
    expect(t.runInTenant).toHaveBeenCalledTimes(1);
    expect(t.executeRaw).toHaveBeenCalledTimes(1);
    expect(t.findMany).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 5; i++) await t.service.record(ctx('u1'));
    expect(t.runInTenant).toHaveBeenCalledTimes(1);
    expect(t.findMany).toHaveBeenCalledTimes(1);
    // Another user is their own row.
    await t.service.record(ctx('u2'));
    expect(t.runInTenant).toHaveBeenCalledTimes(2);
  });

  it('the insert is ON CONFLICT DO NOTHING, CONTINUED_USE, with the version, the app clock and the IP', async () => {
    const t = setup([{ version: '2027-01-02', effectiveAt: EFFECTIVE }]);
    await t.service.record(ctx('u1'));
    const [strings, ...values] = t.executeRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    const sql = strings.join('?');
    expect(sql).toMatch(/INSERT INTO "terms_acceptances"/);
    expect(sql).toMatch(/'CONTINUED_USE'/);
    expect(sql).toMatch(/ON CONFLICT \("userId", "version"\) DO NOTHING/);
    expect(values).toEqual(['11111111-1111-4111-8111-111111111111', 'u1', '2027-01-02', new Date(EFFECTIVE.getTime() + 1), '203.0.113.7']);
  });

  it('before effectiveAt nothing is written; the version in effect is the latest one whose effectiveAt has come', async () => {
    const t = setup([
      { version: '2027-01-03', effectiveAt: new Date(EFFECTIVE.getTime() + 30 * 86_400_000) },
      { version: '2027-01-02', effectiveAt: EFFECTIVE },
    ]);
    t.setNow(new Date(EFFECTIVE.getTime() - 1));
    await t.service.record(ctx('u1'));
    expect(t.runInTenant).not.toHaveBeenCalled();
    t.setNow(EFFECTIVE);
    await t.service.record(ctx('u1'));
    expect(t.executeRaw.mock.calls[0]![3]).toBe('2027-01-02');
  });

  it('dormant (no version): nothing written, and the empty list is cached too', async () => {
    const t = setup([]);
    await t.service.record(ctx('u1'));
    await t.service.record(ctx('u1'));
    expect(t.runInTenant).not.toHaveBeenCalled();
    expect(t.findMany).toHaveBeenCalledTimes(1);
  });

  it('re-reads the version list once the cache is older than CONTINUED_USE_CACHE_MS', async () => {
    const t = setup([]);
    const spy = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    await t.service.record(ctx('u1'));
    spy.mockReturnValue(1_000_000 + CONTINUED_USE_CACHE_MS - 1);
    await t.service.record(ctx('u1'));
    expect(t.findMany).toHaveBeenCalledTimes(1);
    spy.mockReturnValue(1_000_000 + CONTINUED_USE_CACHE_MS);
    await t.service.record(ctx('u1'));
    expect(t.findMany).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it('a failed write is not memoised (the next request tries again) and never throws', async () => {
    const t = setup([{ version: '2027-01-02', effectiveAt: EFFECTIVE }]);
    t.executeRaw.mockRejectedValueOnce(new Error('db down'));
    await expect(t.service.record(ctx('u1'))).resolves.toBeUndefined();
    await t.service.record(ctx('u1'));
    expect(t.executeRaw).toHaveBeenCalledTimes(2);
    await t.service.record(ctx('u1'));
    expect(t.executeRaw).toHaveBeenCalledTimes(2);
  });

  it('a context with no user (a system context) writes nothing', async () => {
    const t = setup([{ version: '2027-01-02', effectiveAt: EFFECTIVE }]);
    await t.service.record({ ...ctx('u1'), userId: null });
    expect(t.runInTenant).not.toHaveBeenCalled();
  });

  it('the IP is cut to CONTINUED_USE_IP_MAX (64) characters, the column width', async () => {
    const t = setup([{ version: '2027-01-02', effectiveAt: EFFECTIVE }]);
    const long = `2001:db8:${'a'.repeat(70)}`;
    await t.service.record({ ...ctx('u1'), ip: long });
    expect(CONTINUED_USE_IP_MAX).toBe(64);
    expect(t.executeRaw.mock.calls[0]![5]).toBe(long.slice(0, 64));
  });

  it('the memo is cleared once it holds CONTINUED_USE_MEMO_MAX keys (review M6): a cleared user costs one more write', async () => {
    const t = setup([{ version: '2027-01-02', effectiveAt: EFFECTIVE }]);
    for (let i = 0; i < CONTINUED_USE_MEMO_MAX; i++) await t.service.record(ctx(`u${i}`));
    expect(t.executeRaw).toHaveBeenCalledTimes(CONTINUED_USE_MEMO_MAX);
    // Still within the bound: u0 is memoised.
    await t.service.record(ctx('u0'));
    expect(t.executeRaw).toHaveBeenCalledTimes(CONTINUED_USE_MEMO_MAX);
    // One more key clears the memo first, so u0 is written (ON CONFLICT makes it a no-op) once more, then memoised again.
    await t.service.record(ctx('new'));
    await t.service.record(ctx('u0'));
    expect(t.executeRaw).toHaveBeenCalledTimes(CONTINUED_USE_MEMO_MAX + 2);
    await t.service.record(ctx('u0'));
    expect(t.executeRaw).toHaveBeenCalledTimes(CONTINUED_USE_MEMO_MAX + 2);
  });

  it('writes nothing while a cancel is scheduled or the company is CANCELLED, and does not memoise the skip (ruling Q1)', async () => {
    const t = setup([{ version: '2027-01-02', effectiveAt: EFFECTIVE }]);
    const active = { status: 'ACTIVE', trialEndsAt: null, periodEndsAt: new Date('2027-06-01T00:00:00.000Z'), graceEndsAt: null };
    t.setSub({ ...active, cancelsAt: new Date('2027-03-01T00:00:00.000Z') });
    await t.service.record(ctx('u1'));
    t.setSub({ ...active, status: 'CANCELLED', cancelsAt: null });
    await t.service.record(ctx('u1'));
    // A cancelsAt that has passed resolves CANCELLED.
    t.setSub({ ...active, cancelsAt: new Date(EFFECTIVE.getTime() - 1) });
    await t.service.record(ctx('u1'));
    expect(t.executeRaw).not.toHaveBeenCalled();
    // READ_ONLY still counts as use.
    t.setSub({ ...active, status: 'READ_ONLY', periodEndsAt: new Date('2026-01-01T00:00:00.000Z'), cancelsAt: null });
    await t.service.record(ctx('u1'));
    expect(t.executeRaw).toHaveBeenCalledTimes(1);
  });
});
