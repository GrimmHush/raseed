import { randomUUID } from 'node:crypto';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, type TestApp } from './helpers/app';
import { pgRejection } from './helpers/pg-error';

// M13-a: every tenant transaction carries a server-side statement_timeout equal to its own timeoutMs (SET LOCAL
// semantics), so a cancelled statement frees its backend instead of leaving it running after the client gave up.
// The role-level backstops (ALTER ROLE ... SET) are provisioning, not application behaviour, and are not asserted here.
describe('per-transaction statement_timeout (M13-a)', () => {
  let ctx: TestApp;
  let prisma: PrismaService;
  const tenant = () => ({ companyId: randomUUID(), userId: randomUUID(), role: 'STORES_MANAGER' as const, homeProjectId: null });
  const show = (opts?: { timeoutMs?: number }) =>
    prisma.runInTenant(tenant(), async (db) => (await db.$queryRaw<{ statement_timeout: string }[]>`SHOW statement_timeout`)[0]?.statement_timeout, opts);

  beforeAll(async () => {
    ctx = await createTestApp();
    prisma = ctx.app.get(PrismaService);
  });
  afterAll(async () => ctx.close());

  it('a tenant transaction carries statement_timeout equal to its own timeout', async () => {
    expect(await show()).toBe('15s');
    expect(await show({ timeoutMs: 120_000 })).toBe('2min');
  });

  it('an ordinary transaction gives up a lock wait before it dies; a long one waits as long as it may run (M38, D-243)', async () => {
    const lock = (opts?: { timeoutMs?: number }) =>
      prisma.runInTenant(tenant(), async (db) => (await db.$queryRaw<{ lock_timeout: string }[]>`SHOW lock_timeout`)[0]?.lock_timeout, opts);
    expect(await lock()).toBe('10s');
    expect(await lock({ timeoutMs: 120_000 })).toBe('0');
  });

  it('a statement past the timeout is cancelled server-side', async () => {
    const probe = 'm13-timeout-probe';
    const started = Date.now();
    const refusal = await pgRejection(
      prisma.runInTenant(tenant(), (db) => db.$queryRawUnsafe(`SELECT pg_sleep(30) /* ${probe} */`), { timeoutMs: 1_000 }),
    );
    // Prisma's own interactive-transaction timer (same timeoutMs, started earlier) usually rejects the caller first,
    // with no SQLSTATE; when the server's cancel wins the race the code is 57014. Either way the call is refused
    // at about 1 s, and what only the server-side timeout can do is the backend release asserted below.
    expect(refusal.code === '57014' || /Transaction already closed/.test(refusal.message)).toBe(true);
    expect(Date.now() - started).toBeLessThan(5_000);

    // The backend is released: no connection is still running the sleep (state 'active' in PgSleep).
    let sleeping = -1;
    for (let i = 0; i < 20 && sleeping !== 0; i++) {
      const rows = await ctx.owner.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE pid <> pg_backend_pid() AND state <> 'idle' AND query LIKE ${`%${probe}%`}`;
      sleeping = rows[0]?.n ?? -1;
      if (sleeping !== 0) await new Promise((r) => setTimeout(r, 100));
    }
    expect(sleeping).toBe(0);
  });

  it('the setting does not leak to the next transaction on the same connection', async () => {
    const pidAndTimeout = (opts?: { timeoutMs?: number }) =>
      prisma.runInTenant(
        tenant(),
        async (db) => (await db.$queryRaw<{ pid: number; t: string }[]>`SELECT pg_backend_pid() AS pid, current_setting('statement_timeout') AS t`)[0],
        opts,
      );
    // The pool has up to 10 connections: retry until a short transaction and a default one land on the same backend.
    for (let i = 0; i < 40; i++) {
      const short = await pidAndTimeout({ timeoutMs: 1_000 });
      expect(short?.t).toBe('1s');
      const next = await pidAndTimeout();
      if (next?.pid === short?.pid) {
        expect(next?.t).toBe('15s');
        return;
      }
    }
    throw new Error('never got the same backend twice in a row');
  });
});
