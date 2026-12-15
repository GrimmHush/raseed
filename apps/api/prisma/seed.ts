import { PrismaClient } from '@prisma/client';
import { PlanId, SEATS_PER_PROJECT } from '@raseed/shared';

export interface PlanSeed {
  id: string;
  monthlyPriceKes: number;
  annualPriceKes: number;
  maxProjects: number | null;
  seatsPerProject: number;
  extraSeatPriceKes: number;
  extraProjectPriceKes: number;
  /** USD reference prices, whole dollars, display only (M8 R6). */
  monthlyPriceUsd: number;
  annualPriceUsd: number;
  extraSeatPriceUsd: number;
  extraProjectPriceUsd: number;
}

const EXTRA_SEAT_KES = 2_000;
const EXTRA_PROJECT_KES = 5_000;
const EXTRA_SEAT_USD = 15;
const EXTRA_PROJECT_USD = 40;

/** HANDOVER section 5. Annual is ten times monthly for every plan. */
export const PLANS: PlanSeed[] = [
  { id: PlanId.BASIC, monthlyPriceKes: 10_000, annualPriceKes: 100_000, maxProjects: 1, seatsPerProject: SEATS_PER_PROJECT, extraSeatPriceKes: EXTRA_SEAT_KES, extraProjectPriceKes: EXTRA_PROJECT_KES, monthlyPriceUsd: 75, annualPriceUsd: 750, extraSeatPriceUsd: EXTRA_SEAT_USD, extraProjectPriceUsd: EXTRA_PROJECT_USD },
  { id: PlanId.PROFESSIONAL, monthlyPriceKes: 18_000, annualPriceKes: 180_000, maxProjects: 3, seatsPerProject: SEATS_PER_PROJECT, extraSeatPriceKes: EXTRA_SEAT_KES, extraProjectPriceKes: EXTRA_PROJECT_KES, monthlyPriceUsd: 140, annualPriceUsd: 1400, extraSeatPriceUsd: EXTRA_SEAT_USD, extraProjectPriceUsd: EXTRA_PROJECT_USD },
  { id: PlanId.ENTERPRISE, monthlyPriceKes: 30_000, annualPriceKes: 300_000, maxProjects: 5, seatsPerProject: SEATS_PER_PROJECT, extraSeatPriceKes: EXTRA_SEAT_KES, extraProjectPriceKes: EXTRA_PROJECT_KES, monthlyPriceUsd: 230, annualPriceUsd: 2300, extraSeatPriceUsd: EXTRA_SEAT_USD, extraProjectPriceUsd: EXTRA_PROJECT_USD },
];

/** The baseline price row's date: every plan's first `plan_prices` row is in effect since the epoch (D-117). */
export const BASELINE_EFFECTIVE_FROM = new Date('1970-01-01T00:00:00.000Z');

/**
 * Create-only (M15, C15, D-117): a plan or a baseline price that is missing is created; nothing that exists is ever
 * updated. `db:release` runs this on every deploy, so an upsert here would put the code's prices back over the
 * database's. Prices change only through `plan_prices` rows (the billing:set-price CLI); `PLANS` is the list a fresh
 * database starts from.
 */
export async function seedPlans(prisma: Pick<PrismaClient, 'plan' | 'planPrice'>): Promise<void> {
  for (const plan of PLANS) {
    // The limits only: the price columns left the Plan model in M16 (ruling M16-a), so a new plans row has them
    // NULL; its prices are the baseline plan_prices row below.
    await prisma.plan.upsert({
      where: { id: plan.id },
      create: { id: plan.id, maxProjects: plan.maxProjects, seatsPerProject: plan.seatsPerProject },
      update: {},
    });
    await prisma.planPrice.createMany({
      data: [
        {
          planId: plan.id,
          effectiveFrom: BASELINE_EFFECTIVE_FROM,
          monthlyPriceKes: plan.monthlyPriceKes,
          annualPriceKes: plan.annualPriceKes,
          extraSeatPriceKes: plan.extraSeatPriceKes,
          extraProjectPriceKes: plan.extraProjectPriceKes,
          monthlyPriceUsd: plan.monthlyPriceUsd,
          annualPriceUsd: plan.annualPriceUsd,
          extraSeatPriceUsd: plan.extraSeatPriceUsd,
          extraProjectPriceUsd: plan.extraProjectPriceUsd,
          createdBy: 'seed',
        },
      ],
      // UNIQUE(planId, effectiveFrom): a plan that has its baseline (the migration's backfill, or an earlier seed)
      // keeps it untouched.
      skipDuplicates: true,
    });
  }
}

async function main(): Promise<void> {
  // Seeding writes the platform price list, which is not tenant data, so it
  // runs on the owner connection and never needs a tenant context.
  const prisma = new PrismaClient({ datasourceUrl: process.env.MIGRATION_DATABASE_URL });
  try {
    await seedPlans(prisma);
    const count = await prisma.plan.count();
    const prices = await prisma.planPrice.count();
    console.log(`seed: ${count} plans and ${prices} price rows present`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
}
