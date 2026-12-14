import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { seedPlans } from '../prisma/seed';

/**
 * Plans are platform reference data that `db:deploy` does not seed, and
 * PrismaService now refuses to boot without the BASIC plan. Seeding once before
 * any e2e suite means a freshly migrated test database works with no manual
 * step. Create-only (D-117): a missing plan or epoch baseline price is created, nothing existing is changed; on the
 * admin connection, never on an app role.
 */
export default async function globalSetup(): Promise<void> {
  config({ path: `${__dirname}/../../../.env` });
  const url = process.env.TEST_ADMIN_DATABASE_URL;
  if (!url) throw new Error('TEST_ADMIN_DATABASE_URL must be set to run the e2e suite');
  const admin = new PrismaClient({ datasourceUrl: url });
  try {
    // Self-heal a plan parked by a plans-guard run that was killed mid-test:
    // re-adding BASIC alongside BASIC_PARKED would leave the table subtly wrong.
    // plan_prices.planId references plans (ON UPDATE CASCADE, D-117): the parked plan's price rows go with it.
    await admin.$executeRawUnsafe(
      `DELETE FROM plan_prices WHERE "planId" = 'BASIC_PARKED' AND EXISTS (SELECT 1 FROM plans WHERE id = 'BASIC')`,
    );
    await admin.$executeRawUnsafe(
      `DELETE FROM plans WHERE id = 'BASIC_PARKED' AND EXISTS (SELECT 1 FROM plans WHERE id = 'BASIC')`,
    );
    await admin.$executeRawUnsafe(`UPDATE plans SET id = 'BASIC' WHERE id = 'BASIC_PARKED'`);
    await seedPlans(admin);
  } finally {
    await admin.$disconnect();
  }
}
