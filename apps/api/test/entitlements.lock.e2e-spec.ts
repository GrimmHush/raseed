import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { ERROR_CODES, PlanId } from '@raseed/shared';
import { randomUUID } from 'node:crypto';
import { EntitlementsModule } from '../src/entitlements/entitlements.module';
import { EntitlementsService } from '../src/entitlements/entitlements.service';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';

/**
 * HANDOVER section 5 clause 4 and section 16: limits are checked under a row
 * lock on the company. These specs prove the MECHANISM directly, with no HTTP:
 * two request-shaped transactions race for the lock. The HTTP races (three
 * POST /projects, four POST /users) live with their endpoints in Tasks 6 and 7.
 */
describe('EntitlementsService company row lock', () => {
  let prisma: PrismaService;
  let entitlements: EntitlementsService;
  let admin: PrismaClient;
  const companyA = randomUUID();
  const companyB = randomUUID();

  const ctx = (companyId: string) => ({
    companyId,
    userId: randomUUID(),
    role: 'MANAGEMENT' as const,
    homeProjectId: null,
  });
  const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  async function waitFor(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
    const start = Date.now();
    while (!predicate()) {
      if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
      await delay(10);
    }
  }

  /**
   * Positive proof that a transaction is parked on the company lock: a backend
   * running the lock statement is waiting on a Lock event. Raced against
   * `pending` so that if that transaction throws or finishes instead, the test
   * reports it at once rather than timing out with a generic message.
   */
  async function expectBlockedOnLock(pending: Promise<unknown>): Promise<void> {
    const blocked = (async () => {
      const start = Date.now();
      for (;;) {
        const rows = await admin.$queryRaw<{ n: bigint }[]>`
          SELECT count(*) AS n FROM pg_stat_activity
          WHERE datname = current_database()
            AND wait_event_type = 'Lock'
            AND query LIKE '%FOR NO KEY UPDATE%'
            AND query NOT LIKE '%pg_stat_activity%'`;
        if ((rows[0]?.n ?? 0n) > 0n) return;
        if (Date.now() - start > 5_000) throw new Error('no backend ever waited on the company lock');
        await delay(20);
      }
    })();
    await Promise.race([
      blocked,
      pending.then(() => {
        throw new Error('the second transaction finished instead of blocking on the lock');
      }),
    ]);
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule, EntitlementsModule],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    entitlements = moduleRef.get(EntitlementsService);

    // Arranged on the admin connection: outside RLS, outside the code under test.
    admin = new PrismaClient({ datasourceUrl: process.env.ADMIN_DATABASE_URL });
    for (const id of [companyA, companyB]) {
      await admin.company.create({ data: { id, name: `Lock ${id.slice(0, 4)}` } });
      await admin.subscription.create({
        data: { companyId: id, planId: PlanId.PROFESSIONAL, interval: 'MONTHLY', status: 'ACTIVE', periodEndsAt: new Date(Date.now() + 365 * 86_400_000) },
      });
    }
  });

  afterAll(async () => {
    await admin.company.deleteMany({ where: { id: { in: [companyA, companyB] } } });
    await admin.$disconnect();
    await prisma.onModuleDestroy();
  });

  it('serialises two concurrent limit checks on the same company', async () => {
    const order: string[] = [];
    let releaseFirst!: () => void;
    const gate = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const first = prisma.runInTenant(ctx(companyA), async () => {
      await entitlements.assertCanAddProject();
      order.push('first-locked');
      await gate; // hold the lock
      order.push('first-committing');
    });
    let second: Promise<void> | undefined;
    try {
      await waitFor(() => order.includes('first-locked'));

      second = prisma.runInTenant(ctx(companyA), async () => {
        await entitlements.assertCanAddProject();
        order.push('second-locked');
      });
      // The second must be parked on the lock while the first holds it.
      await expectBlockedOnLock(second);
      expect(order).not.toContain('second-locked');
    } finally {
      releaseFirst();
    }
    await Promise.all([first, second]);
    expect(order).toEqual(['first-locked', 'first-committing', 'second-locked']);
  });

  it('does not serialise checks for different companies', async () => {
    // Without this, a lock on the wrong row (or a table lock) passes the spec above.
    const order: string[] = [];
    let releaseFirst!: () => void;
    const gate = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const first = prisma.runInTenant(ctx(companyA), async () => {
      await entitlements.assertCanAddProject();
      order.push('a-locked');
      await gate;
      order.push('a-committing');
    });
    let second: Promise<void> | undefined;
    try {
      await waitFor(() => order.includes('a-locked'));
      second = prisma.runInTenant(ctx(companyB), async () => {
        await entitlements.assertCanAddProject();
        order.push('b-locked');
      });
      // B must acquire while A still holds its lock.
      // Raced against `second` so a throw inside B reports itself, not a timeout.
      await Promise.race([waitFor(() => order.includes('b-locked')), second]);
      expect(order).toEqual(['a-locked', 'b-locked']);
    } finally {
      releaseFirst();
    }
    await Promise.all([first, second]);
  });

  it('takes the same lock for seat checks as for project checks', async () => {
    const order: string[] = [];
    let releaseFirst!: () => void;
    const gate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    const project = await admin.project.create({ data: { companyId: companyA, name: `Lock seat ${randomUUID()}` } });

    const first = prisma.runInTenant(ctx(companyA), async () => {
      await entitlements.assertCanAddProject();
      order.push('project-locked');
      await gate;
      order.push('project-committing');
    });
    let second: Promise<void> | undefined;
    try {
      await waitFor(() => order.includes('project-locked'));
      second = prisma.runInTenant(ctx(companyA), async () => {
        await entitlements.assertCanAddSeat(project.id);
        order.push('seat-locked');
      });
      await expectBlockedOnLock(second);
      expect(order).not.toContain('seat-locked');
    } finally {
      releaseFirst();
    }
    await Promise.all([first, second]);
    expect(order).toEqual(['project-locked', 'project-committing', 'seat-locked']);
  });

  it('throws TENANT_CONTEXT_MISSING when the lock selects no row', async () => {
    // A forged company id is filtered by RLS, so FOR UPDATE locks nothing and
    // returns zero rows -- which must not read as a successfully taken lock.
    const forged = randomUUID();
    await expect(
      prisma.runInTenant(ctx(forged), () => entitlements.assertCanAddProject()),
    ).rejects.toMatchObject({ code: ERROR_CODES.TENANT_CONTEXT_MISSING });
    await expect(
      prisma.runInTenant(ctx(forged), () => entitlements.assertCanAddSeat(randomUUID())),
    ).rejects.toMatchObject({ code: ERROR_CODES.TENANT_CONTEXT_MISSING });
  });
});
