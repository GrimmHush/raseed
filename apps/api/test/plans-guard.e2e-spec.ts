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
    // plan_prices.planId references plans ON UPDATE CASCADE (D-117): a parked plan's price rows were renamed with it.
    await admin.$executeRawUnsafe(
      `DELETE FROM plan_prices WHERE "planId" = '${parked}'
         AND EXISTS (SELECT 1 FROM plans WHERE id = '${PlanId.BASIC}')`,
    );
    await admin.$executeRawUnsafe(
      `DELETE FROM plans WHERE id = '${parked}'
         AND EXISTS (SELECT 1 FROM plans WHERE id = '${PlanId.BASIC}')`,
    );
    await admin.$executeRawUnsafe(`UPDATE plans SET id = '${PlanId.BASIC}' WHERE id = '${parked}'`);
    await unparkPrice();
  };

  // A baseline price parked in the far future by a killed run of the price test below goes back to the epoch.
  const PARKED_AT = '9999-01-01T00:00:00Z';
  const unparkPrice = () =>
    admin.$executeRawUnsafe(
      `UPDATE plan_prices SET "effectiveFrom" = 'epoch' WHERE "planId" = '${PlanId.BASIC}' AND "effectiveFrom" = '${PARKED_AT}'`,
    );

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

  it('boot refuses when BASIC has no price row in effect (M15, D-117), and names db:seed', async () => {
    // The baseline moves to a date far ahead and back, so the database is left as found. Every BASIC row is in the
    // future then: none is in effect now.
    const moved = await admin.$executeRawUnsafe(
      `UPDATE plan_prices SET "effectiveFrom" = '${PARKED_AT}' WHERE "planId" = '${PlanId.BASIC}' AND "effectiveFrom" = 'epoch'`,
    );
    expect(moved).toBe(1);
    try {
      const rows = await admin.$queryRawUnsafe<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM plan_prices WHERE "planId" = '${PlanId.BASIC}' AND "effectiveFrom" <= now()`,
      );
      expect(rows[0]?.n).toBe(0);
      const service = new PrismaService();
      try {
        await expect(service.onModuleInit()).rejects.toThrow(/BASIC plan has no price in effect.*db:seed/);
      } finally {
        await service.onModuleDestroy();
      }
    } finally {
      await unparkPrice();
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
