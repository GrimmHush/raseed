import { PrismaClient } from '@prisma/client';
import { PlanId } from '@raseed/shared';
import { PrismaService } from '../src/prisma/prisma.service';

// Signup's subscription has a foreign key into plans and db:deploy does not
// seed, so a missing BASIC plan must stop boot with an actionable message.
describe('plans boot check', () => {
  const admin = new PrismaClient({ datasourceUrl: process.env.TEST_ADMIN_DATABASE_URL });
  const parked = `${PlanId.BASIC}_PARKED`;

  // A killed earlier run can leave the plan parked. Undo that before anything
  // else, and also in afterAll, so the table is never left subtly wrong.
  const unpark = async () => {
    await admin.$executeRawUnsafe(
      `DELETE FROM plans WHERE id = '${parked}'
         AND EXISTS (SELECT 1 FROM plans WHERE id = '${PlanId.BASIC}')`,
    );
    await admin.$executeRawUnsafe(`UPDATE plans SET id = '${PlanId.BASIC}' WHERE id = '${parked}'`);
  };

  beforeAll(unpark);
  afterAll(async () => {
    try {
      await unpark();
    } finally {
      await admin.$disconnect();
    }
  });

  it('refuses to boot when the BASIC plan is absent, and names db:seed', async () => {
    // Renamed rather than deleted: plans.id is referenced ON UPDATE CASCADE, and
    // the finally block restores it, so the database is left as found.
    await admin.$executeRawUnsafe(`UPDATE plans SET id = '${parked}' WHERE id = '${PlanId.BASIC}'`);
    try {
      const service = new PrismaService();
      try {
        await expect(service.onModuleInit()).rejects.toThrow(/BASIC plan is missing.*db:seed/);
      } finally {
        await service.onModuleDestroy();
      }
    } finally {
      await admin.$executeRawUnsafe(`UPDATE plans SET id = '${PlanId.BASIC}' WHERE id = '${parked}'`);
    }
  });

  it('boots once the plan is back', async () => {
    const service = new PrismaService();
    try {
      await expect(service.onModuleInit()).resolves.toBeUndefined();
    } finally {
      await service.onModuleDestroy();
    }
  });
});
