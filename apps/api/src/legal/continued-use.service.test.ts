import type { Clock } from '../common/clock';
import type { PrismaService } from '../prisma/prisma.service';
import type { TenantContext } from '../tenancy/tenant-context';
import { CONTINUED_USE_CACHE_MS, ContinuedUseService } from './continued-use.service';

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
  const runInTenant = jest.fn(async (_partial: unknown, fn: (db: unknown) => Promise<unknown>) => fn({ $executeRaw: executeRaw }));
  const prisma = { raw: { termsVersion: { findMany } }, runInTenant } as unknown as PrismaService;
  const clock = { now: () => now } as unknown as Clock;
  const service = new ContinuedUseService(prisma, clock);
  return { service, findMany, runInTenant, executeRaw, setNow: (d: Date) => (now = d) };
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
});
