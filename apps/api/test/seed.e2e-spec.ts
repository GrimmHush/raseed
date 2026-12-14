import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { BASELINE_EFFECTIVE_FROM, PLANS, seedPlans } from '../prisma/seed';

/**
 * M8: the plans the release seed writes (extra-project price, USD reference prices, Enterprise cap). The prices are
 * the baseline `plan_prices` rows since M15 (D-117); the `plans` price columns left the model in M16 (ruling M16-a).
 */
describe('plan seed (M8)', () => {
  let admin: PrismaClient;

  beforeAll(() => {
    config({ path: `${__dirname}/../../../.env` });
    admin = new PrismaClient({ datasourceUrl: process.env.TEST_ADMIN_DATABASE_URL });
  });

  afterAll(async () => {
    await admin.$disconnect();
  });

  const baseline = (planId: string) =>
    admin.planPrice.findUniqueOrThrow({ where: { planId_effectiveFrom: { planId, effectiveFrom: BASELINE_EFFECTIVE_FROM } } });

  it('ENTERPRISE is capped at 5 projects with the extra-project and USD prices', async () => {
    expect(await admin.plan.findUniqueOrThrow({ where: { id: 'ENTERPRISE' } })).toMatchObject({ maxProjects: 5 });
    expect(await baseline('ENTERPRISE')).toMatchObject({
      extraProjectPriceKes: 5000,
      monthlyPriceUsd: 230,
      annualPriceUsd: 2300,
      extraSeatPriceUsd: 15,
      extraProjectPriceUsd: 40,
    });
  });

  it('BASIC and PROFESSIONAL keep their limits and offer extra projects too', async () => {
    expect(await admin.plan.findUniqueOrThrow({ where: { id: 'BASIC' } })).toMatchObject({ maxProjects: 1 });
    expect(await admin.plan.findUniqueOrThrow({ where: { id: 'PROFESSIONAL' } })).toMatchObject({ maxProjects: 3 });
    expect(await baseline('BASIC')).toMatchObject({ extraProjectPriceKes: 5000, extraProjectPriceUsd: 40, monthlyPriceUsd: 75, annualPriceUsd: 750 });
    expect(await baseline('PROFESSIONAL')).toMatchObject({ extraProjectPriceKes: 5000, extraProjectPriceUsd: 40, monthlyPriceUsd: 140, annualPriceUsd: 1400 });
  });

  describe('create-only (M15, C15, D-117): a deploy never puts the code prices back', () => {
    const CLI_FROM = new Date('2031-01-01T00:00:00.000Z');
    // The seed no longer heals a changed price, so the test puts BASIC back to the code's values itself: before it runs
    // (a killed earlier run may have left 12,345 / 11,111 behind) and after.
    const basic = PLANS.find((p) => p.id === 'BASIC')!;
    const restore = async () => {
      await admin.planPrice.deleteMany({ where: { planId: 'BASIC', effectiveFrom: CLI_FROM } });
      await admin.plan.update({ where: { id: 'BASIC' }, data: { maxProjects: basic.maxProjects } });
      await admin.planPrice.updateMany({
        where: { planId: 'BASIC', effectiveFrom: BASELINE_EFFECTIVE_FROM },
        data: { monthlyPriceKes: basic.monthlyPriceKes },
      });
    };
    beforeAll(restore);

    it('a re-seed leaves a CLI price row and the plans row untouched', async () => {
      try {
        // As an operator would leave them: a scheduled CLI row, and values on the plans row (a limit) and the
        // baseline that differ from the code's PLANS. An upsert seed would write the code's values back over both.
        await admin.planPrice.create({
          data: {
            planId: 'BASIC',
            effectiveFrom: CLI_FROM,
            monthlyPriceKes: 12_000,
            annualPriceKes: 120_000,
            extraSeatPriceKes: 2_000,
            extraProjectPriceKes: 5_000,
            monthlyPriceUsd: 90,
            annualPriceUsd: 900,
            extraSeatPriceUsd: 15,
            extraProjectPriceUsd: 40,
            createdBy: 'cli:ops@example.com',
          },
        });
        await admin.plan.update({ where: { id: 'BASIC' }, data: { maxProjects: 7 } });
        await admin.planPrice.update({ where: { planId_effectiveFrom: { planId: 'BASIC', effectiveFrom: BASELINE_EFFECTIVE_FROM } }, data: { monthlyPriceKes: 11_111 } });
        const before = await admin.planPrice.findMany({ where: { planId: 'BASIC' }, orderBy: { effectiveFrom: 'asc' } });

        await seedPlans(admin);

        expect((await admin.plan.findUniqueOrThrow({ where: { id: 'BASIC' } })).maxProjects).toBe(7);
        const after = await admin.planPrice.findMany({ where: { planId: 'BASIC' }, orderBy: { effectiveFrom: 'asc' } });
        expect(after).toEqual(before);
        expect(after.map((r) => [r.monthlyPriceKes, r.createdBy])).toEqual([
          [11_111, expect.stringMatching(/^(migration|seed)$/)],
          [12_000, 'cli:ops@example.com'],
        ]);
      } finally {
        await restore();
      }
    });

    it('a fresh database gets one baseline price per plan, and plans rows with NULL price columns (M16-a)', async () => {
      class Rollback extends Error {}
      let seen: { planId: string; effectiveFrom: Date; createdBy: string; monthlyPriceKes: number; annualPriceUsd: number }[] = [];
      let planPriceColumns: Record<string, unknown>[] = [];
      // Emptied inside a transaction that is always rolled back, so the test database is left exactly as found.
      await admin
        .$transaction(async (tx) => {
          await tx.$executeRawUnsafe('TRUNCATE TABLE plan_prices, plans CASCADE');
          await seedPlans(tx);
          seen = await tx.planPrice.findMany({ orderBy: [{ planId: 'asc' }, { effectiveFrom: 'asc' }] });
          // Raw SQL: the eight columns are still in the table (a later release drops them) but not in the Plan model.
          planPriceColumns = await tx.$queryRawUnsafe(
            `SELECT id, "monthlyPriceKes", "annualPriceKes", "extraSeatPriceKes", "extraProjectPriceKes",
                    "monthlyPriceUsd", "annualPriceUsd", "extraSeatPriceUsd", "extraProjectPriceUsd"
             FROM plans ORDER BY id`,
          );
          // A second seed adds nothing.
          await seedPlans(tx);
          expect(await tx.planPrice.count()).toBe(PLANS.length);
          throw new Rollback();
        })
        .catch((error: unknown) => {
          if (!(error instanceof Rollback)) throw error;
        });
      expect(seen.map((r) => r.planId)).toEqual(['BASIC', 'ENTERPRISE', 'PROFESSIONAL']);
      const nulls = {
        monthlyPriceKes: null,
        annualPriceKes: null,
        extraSeatPriceKes: null,
        extraProjectPriceKes: null,
        monthlyPriceUsd: null,
        annualPriceUsd: null,
        extraSeatPriceUsd: null,
        extraProjectPriceUsd: null,
      };
      expect(planPriceColumns).toEqual(['BASIC', 'ENTERPRISE', 'PROFESSIONAL'].map((id) => ({ id, ...nulls })));
      for (const plan of PLANS) {
        expect(seen.find((r) => r.planId === plan.id)).toMatchObject({
          effectiveFrom: BASELINE_EFFECTIVE_FROM,
          createdBy: 'seed',
          monthlyPriceKes: plan.monthlyPriceKes,
          annualPriceUsd: plan.annualPriceUsd,
        });
      }
      // The rollback left the real rows in place.
      expect(await admin.planPrice.count({ where: { effectiveFrom: BASELINE_EFFECTIVE_FROM } })).toBe(PLANS.length);
    });
  });
});
