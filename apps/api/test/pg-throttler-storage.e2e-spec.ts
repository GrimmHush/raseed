import { getStorageToken } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import { PgThrottlerStorage } from '../src/auth/pg-throttler.storage';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';

/**
 * The shared rate-limit store (M10 gap 8, D-085). An e2e spec rather than a unit test because the
 * behaviour under test IS the SQL: one atomic upsert per hit, against the real table, as raseed_auth.
 * The unit config has no database.
 *
 * Expiry is tested by back-dating rows through the admin connection, not by sleeping: the store reads
 * the database's clock, not the app's FakeClock.
 */
describe('PgThrottlerStorage (D-085)', () => {
  let ctx: TestApp;
  let store: PgThrottlerStorage;
  let purge = false;

  const TTL = 60_000;
  const BLOCK = 30_000;

  beforeAll(async () => {
    ctx = await createTestApp();
    // Built directly, on the app's PrismaService, so the purge roll can be fixed per test.
    store = new PgThrottlerStorage(ctx.app.get(PrismaService), () => purge);
  });

  afterAll(async () => {
    await ctx.close();
  });

  beforeEach(async () => {
    purge = false;
    await resetDb(ctx);
  });

  it('is the throttler\'s store, and the one instance AuthModule exports', () => {
    const exported = ctx.app.get(PgThrottlerStorage);
    expect(exported).toBeInstanceOf(PgThrottlerStorage);
    expect(exported).toBe(ctx.app.get(getStorageToken()));
  });

  const row = async (key: string) =>
    (
      await ctx.owner.$queryRaw<{ hits: number; expired: boolean; blocked: boolean }[]>`
        SELECT hits, expires_at <= now() AS expired, coalesce(blocked_until > now(), false) AS blocked
        FROM rate_limit_buckets WHERE key = ${key}`
    )[0];

  const backdate = (key: string, column: 'expires_at' | 'blocked_until') =>
    ctx.owner.$executeRawUnsafe(
      `UPDATE rate_limit_buckets SET ${column} = now() - interval '1 second' WHERE key = $1`,
      key,
    );

  it('counts within a window', async () => {
    let last;
    for (let i = 0; i < 3; i += 1) last = await store.increment('k-count', TTL, 10, BLOCK, 'login');
    expect(last).toEqual({ totalHits: 3, timeToExpire: expect.any(Number), isBlocked: false, timeToBlockExpire: 0 });
    expect(last!.timeToExpire).toBeGreaterThan(55);
    expect(last!.timeToExpire).toBeLessThanOrEqual(60);
    expect(await row('k-count')).toEqual({ hits: 3, expired: false, blocked: false });
  });

  it('keeps keys apart', async () => {
    await store.increment('k-a', TTL, 10, BLOCK, 'login');
    await store.increment('k-a', TTL, 10, BLOCK, 'login');
    expect((await store.increment('k-b', TTL, 10, BLOCK, 'login')).totalHits).toBe(1);
  });

  it('resets after expiry', async () => {
    await store.increment('k-expire', TTL, 10, BLOCK, 'login');
    await store.increment('k-expire', TTL, 10, BLOCK, 'login');
    await backdate('k-expire', 'expires_at');

    const next = await store.increment('k-expire', TTL, 10, BLOCK, 'login');
    expect(next.totalHits).toBe(1);
    expect(next.timeToExpire).toBeGreaterThan(55);
    expect(await row('k-expire')).toEqual({ hits: 1, expired: false, blocked: false });
  });

  it('blocks for blockDuration after the limit', async () => {
    const limit = 2;
    for (let i = 0; i < limit; i += 1) {
      expect((await store.increment('k-block', TTL, limit, BLOCK, 'login')).isBlocked).toBe(false);
    }
    const over = await store.increment('k-block', TTL, limit, BLOCK, 'login');
    expect(over.isBlocked).toBe(true);
    expect(over.totalHits).toBe(limit + 1);
    expect(over.timeToBlockExpire).toBeGreaterThan(25);
    expect(over.timeToBlockExpire).toBeLessThanOrEqual(30);

    // Still blocked, and a blocked request is not counted (as in the default in-memory store).
    const again = await store.increment('k-block', TTL, limit, BLOCK, 'login');
    expect(again).toMatchObject({ isBlocked: true, totalHits: limit + 1 });

    // The block outlives the window: the window ending does not lift it.
    await backdate('k-block', 'expires_at');
    expect((await store.increment('k-block', TTL, limit, BLOCK, 'login')).isBlocked).toBe(true);

    // Once the block ends, the next request opens a fresh window and is counted as its first hit.
    await backdate('k-block', 'blocked_until');
    const after = await store.increment('k-block', TTL, limit, BLOCK, 'login');
    expect(after).toMatchObject({ isBlocked: false, totalHits: 1, timeToBlockExpire: 0 });
  });

  it('concurrent increments are not lost', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => store.increment('k-race', TTL, 100, BLOCK, 'login')),
    );
    expect(results.map((r) => r.totalHits).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
    expect(await row('k-race')).toMatchObject({ hits: 20 });
  });

  describe('hit / peek / clear (the per-account limit, Task 4)', () => {
    it('hit counts in the window and never blocks', async () => {
      for (let i = 1; i <= 12; i += 1) expect(await store.hit('acct', TTL)).toBe(i);
      expect(await row('acct')).toEqual({ hits: 12, expired: false, blocked: false });
    });

    it('peek reads the current window without counting, and 0 for a missing or expired bucket', async () => {
      expect(await store.peek('acct-peek')).toBe(0);
      await store.hit('acct-peek', TTL);
      await store.hit('acct-peek', TTL);
      expect(await store.peek('acct-peek')).toBe(2);
      expect(await store.peek('acct-peek')).toBe(2);
      await backdate('acct-peek', 'expires_at');
      expect(await store.peek('acct-peek')).toBe(0);
      expect(await store.hit('acct-peek', TTL)).toBe(1);
    });

    it('clear removes the bucket', async () => {
      await store.hit('acct-clear', TTL);
      await store.clear('acct-clear');
      expect(await store.peek('acct-clear')).toBe(0);
      expect(await row('acct-clear')).toBeUndefined();
      await store.clear('acct-never-seen');
    });
  });

  it('purges buckets expired over an hour ago, but not a recent one or a live block', async () => {
    await store.increment('old', TTL, 10, BLOCK, 'login');
    await store.increment('recent', TTL, 10, BLOCK, 'login');
    await store.increment('old-but-blocked', TTL, 0, BLOCK, 'login');
    await ctx.owner.$executeRaw`
      UPDATE rate_limit_buckets SET expires_at = now() - interval '2 hours' WHERE key IN ('old', 'old-but-blocked')`;
    await backdate('recent', 'expires_at');

    await store.increment('trigger', TTL, 10, BLOCK, 'login');
    expect(await row('old')).toBeDefined(); // the roll said no: nothing purged

    purge = true;
    await store.increment('trigger', TTL, 10, BLOCK, 'login');
    const keys = (await ctx.owner.$queryRaw<{ key: string }[]>`SELECT key FROM rate_limit_buckets ORDER BY key`).map(
      (r) => r.key,
    );
    expect(keys).toEqual(['old-but-blocked', 'recent', 'trigger']);
  });

  it('is reachable by raseed_auth alone among the request roles (Ruling M10-h)', async () => {
    const privileges = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];
    const held = async (role: string) => {
      const out: string[] = [];
      for (const privilege of privileges) {
        const rows = await ctx.owner.$queryRawUnsafe<{ held: boolean }[]>(
          `SELECT has_table_privilege('${role}', 'public.rate_limit_buckets', '${privilege}') AS held`,
        );
        if (rows[0]?.held) out.push(privilege);
      }
      return out;
    };
    expect(await held('raseed_auth')).toEqual(['SELECT', 'INSERT', 'UPDATE', 'DELETE']);
    expect(await held('raseed_app')).toEqual([]);
    expect(await held('raseed_platform')).toEqual([]);

    const app = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL });
    try {
      await expect(app.$queryRaw`SELECT key FROM rate_limit_buckets LIMIT 1`).rejects.toThrow(/permission denied/i);
    } finally {
      await app.$disconnect();
    }
  });
});
