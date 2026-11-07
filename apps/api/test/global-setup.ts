import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { seedPlans } from '../prisma/seed';

/**
 * Plans are platform reference data that `db:deploy` does not seed, and
 * PrismaService now refuses to boot without the BASIC plan. Seeding once before
 * any e2e suite means a freshly migrated test database works with no manual
 * step. Idempotent upsert on the admin connection, never on an app role.
 */
export default async function globalSetup(): Promise<void> {
  config({ path: `${__dirname}/../../../.env` });
  const url = process.env.TEST_ADMIN_DATABASE_URL;
  if (!url) throw new Error('TEST_ADMIN_DATABASE_URL must be set to run the e2e suite');
  const admin = new PrismaClient({ datasourceUrl: url });
  try {
    await seedPlans(admin);
  } finally {
    await admin.$disconnect();
  }
}
