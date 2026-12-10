import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';

/** M8: the plan rows the release seed writes (extra-project price, USD reference prices, Enterprise cap). */
describe('plan seed (M8)', () => {
  let admin: PrismaClient;

  beforeAll(() => {
    config({ path: `${__dirname}/../../../.env` });
    admin = new PrismaClient({ datasourceUrl: process.env.TEST_ADMIN_DATABASE_URL });
  });

  afterAll(async () => {
    await admin.$disconnect();
  });

  it('ENTERPRISE is capped at 5 projects with the extra-project and USD prices', async () => {
    const plan = await admin.plan.findUniqueOrThrow({ where: { id: 'ENTERPRISE' } });
    expect(plan).toMatchObject({
      maxProjects: 5,
      extraProjectPriceKes: 5000,
      monthlyPriceUsd: 230,
      annualPriceUsd: 2300,
      extraSeatPriceUsd: 15,
      extraProjectPriceUsd: 40,
    });
  });

  it('BASIC and PROFESSIONAL keep their limits and offer extra projects too', async () => {
    const basic = await admin.plan.findUniqueOrThrow({ where: { id: 'BASIC' } });
    const pro = await admin.plan.findUniqueOrThrow({ where: { id: 'PROFESSIONAL' } });
    expect(basic).toMatchObject({ maxProjects: 1, extraProjectPriceKes: 5000, extraProjectPriceUsd: 40, monthlyPriceUsd: 75, annualPriceUsd: 750 });
    expect(pro).toMatchObject({ maxProjects: 3, extraProjectPriceKes: 5000, extraProjectPriceUsd: 40, monthlyPriceUsd: 140, annualPriceUsd: 1400 });
  });
});
