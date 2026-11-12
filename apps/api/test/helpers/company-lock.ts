import type { PrismaClient } from '@prisma/client';

/**
 * Interleaves concurrent requests that each take the company row lock
 * (`EntitlementsService.lockCompany`) at a point where none of them has read the state it
 * decides on yet.
 *
 * A bare `Promise.all` fan-out from one supertest client does NOT reliably do this: the first
 * request usually completes its protected read -- often its whole transaction -- before the
 * next one gets there, so a limit check that is unprotected still returns the right statuses
 * and the race is proven only by luck. Holding the row externally and releasing it once every
 * request is demonstrably waiting on it is what makes the interleaving deterministic, which is
 * what HANDOVER section 16's "limits enforced under concurrent requests" gate asks for.
 *
 * Deleting the lock from `lockCompany` therefore shows up as the caller's own assertion
 * failing -- the limit really is exceeded once the requests interleave -- rather than as a
 * fan-out that passes for the wrong reason.
 *
 * `owner` must be the admin client (its own pool and its own transaction), `waiters` the
 * number of requests `fire` starts, and `fire` must START them all and return a promise for
 * their results -- it is called while the lock is held, so it must not await them itself.
 */
export async function raceOnCompanyLock<T>(options: {
  owner: PrismaClient;
  companyId: string;
  waiters: number;
  fire: () => Promise<T>;
  timeoutMs?: number;
}): Promise<T> {
  const { owner, companyId, waiters, fire, timeoutMs = 5_000 } = options;

  let release!: () => void;
  let held!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const holding = new Promise<void>((r) => (held = r));
  // `FOR UPDATE` on the same row: it conflicts with the `FOR NO KEY UPDATE` the application
  // takes, so every request parks, and the admin client bypasses RLS so no tenant context is
  // needed to hold it.
  const holder = owner.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "companies" WHERE "id" = ${companyId}::uuid FOR UPDATE`;
      held();
      await gate;
    },
    { timeout: 30_000 },
  );
  await holding;

  const pending = fire();
  let parked = 0n;
  try {
    const start = Date.now();
    for (;;) {
      // Counted in the database, not inferred from timing: `wait_event_type = 'Lock'` is true
      // only for a backend actually blocked on a lock.
      //
      // DEPENDENCY: this counts EVERY backend blocked on a lock in the test database, which is
      // safe only because the e2e suites run one at a time -- no other suite can be
      // mid-transaction. The pin is `--runInBand` in `apps/api/package.json`'s `test:e2e`
      // script, NOT a `maxWorkers` setting in `jest-e2e.config.js`: a review checked, and
      // `jest --showConfig --maxWorkers=3` reports 3, so the config does not hold this.
      // Running these in parallel makes this count another suite's waiter and release the
      // gate early; narrow the predicate (back to matching the statement text) first.
      //
      // The statement text is deliberately NOT matched. A build with the lock deleted still
      // parks here -- on the foreign-key `KEY SHARE` its insert needs on the same company row
      // -- so the requests interleave either way and the test dies on what it is really
      // about (two rows where one was allowed) instead of on this helper not finding a waiter.
      const rows = await owner.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND query NOT LIKE '%pg_stat_activity%'`;
      parked = rows[0]?.n ?? 0n;
      if (parked >= BigInt(waiters)) break;
      if (Date.now() - start > timeoutMs) {
        throw new Error(`only ${parked} of ${waiters} requests parked on the company lock`);
      }
      await new Promise((r) => setTimeout(r, 20));
    }
  } finally {
    release();
    await holder;
  }
  return pending;
}
