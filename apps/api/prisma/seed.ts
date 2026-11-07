import { PrismaClient } from '@prisma/client';
import { PlanId, SEATS_PER_PROJECT } from '@raseed/shared';

export interface PlanSeed {
  id: string;
  monthlyPriceKes: number;
  annualPriceKes: number;
  maxProjects: number | null;
  seatsPerProject: number;
  extraSeatPriceKes: number;
}

const EXTRA_SEAT_KES = 2_000;

/** HANDOVER section 5. Annual is ten times monthly for every plan. */
export const PLANS: PlanSeed[] = [
  { id: PlanId.BASIC, monthlyPriceKes: 10_000, annualPriceKes: 100_000, maxProjects: 1, seatsPerProject: SEATS_PER_PROJECT, extraSeatPriceKes: EXTRA_SEAT_KES },
  { id: PlanId.PROFESSIONAL, monthlyPriceKes: 18_000, annualPriceKes: 180_000, maxProjects: 3, seatsPerProject: SEATS_PER_PROJECT, extraSeatPriceKes: EXTRA_SEAT_KES },
  { id: PlanId.ENTERPRISE, monthlyPriceKes: 30_000, annualPriceKes: 300_000, maxProjects: null, seatsPerProject: SEATS_PER_PROJECT, extraSeatPriceKes: EXTRA_SEAT_KES },
];

export async function seedPlans(prisma: PrismaClient): Promise<void> {
  for (const plan of PLANS) {
    const { id, ...rest } = plan;
    await prisma.plan.upsert({ where: { id }, create: plan, update: rest });
  }
}

async function main(): Promise<void> {
  // Seeding writes the platform price list, which is not tenant data, so it
  // runs on the owner connection and never needs a tenant context.
  const prisma = new PrismaClient({ datasourceUrl: process.env.MIGRATION_DATABASE_URL });
  try {
    await seedPlans(prisma);
    const count = await prisma.plan.count();
    console.log(`seed: ${count} plans present`);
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
