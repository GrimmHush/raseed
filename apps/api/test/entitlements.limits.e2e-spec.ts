import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import { ERROR_CODES, PlanId } from '@raseed/shared';
import { randomUUID } from 'node:crypto';
import { EntitlementsModule } from '../src/entitlements/entitlements.module';
import { EntitlementsService } from '../src/entitlements/entitlements.service';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';

/** The counting rules behind the lock (HANDOVER section 5), read from the Plan and Project rows. */
describe('EntitlementsService limits', () => {
  let prisma: PrismaService;
  let entitlements: EntitlementsService;
  let admin: PrismaClient;
  const created: string[] = [];

  const ctx = (companyId: string) => ({
    companyId,
    userId: randomUUID(),
    role: 'MANAGEMENT' as const,
    homeProjectId: null,
  });

  async function makeCompany(planId: string): Promise<string> {
    const id = randomUUID();
    created.push(id);
    await admin.company.create({ data: { id, name: `Limits ${id.slice(0, 4)}` } });
    await admin.subscription.create({
      data: { companyId: id, planId, interval: 'MONTHLY', status: 'ACTIVE', periodEndsAt: new Date(Date.now() + 365 * 86_400_000) },
    });
    return id;
  }
  const makeProject = (companyId: string, extra: { status?: 'ACTIVE' | 'ARCHIVED'; extraSeats?: number } = {}) =>
    admin.project.create({ data: { companyId, name: `P ${randomUUID()}`, ...extra } });
  const makeUser = (companyId: string, homeProjectId: string, active = true) =>
    admin.user.create({
      data: {
        companyId,
        homeProjectId,
        role: 'STOREKEEPER',
        name: 'U',
        email: `${randomUUID()}@limits.test`,
        passwordHash: 'x',
        active,
      },
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule, EntitlementsModule],
    }).compile();
    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    entitlements = moduleRef.get(EntitlementsService);
    admin = new PrismaClient({ datasourceUrl: process.env.ADMIN_DATABASE_URL });
  });

  afterAll(async () => {
    await admin.company.deleteMany({ where: { id: { in: created } } });
    await admin.$disconnect();
    await prisma.onModuleDestroy();
  });

  describe('projects', () => {
    it('allows a first project and refuses a second on BASIC with PLAN_PROJECT_LIMIT', async () => {
      const c = await makeCompany(PlanId.BASIC);
      await expect(prisma.runInTenant(ctx(c), () => entitlements.assertCanAddProject())).resolves.toBeUndefined();
      await makeProject(c);
      await expect(
        prisma.runInTenant(ctx(c), () => entitlements.assertCanAddProject()),
      ).rejects.toMatchObject({ code: ERROR_CODES.PLAN_PROJECT_LIMIT, status: 409 });
    });

    it('archived projects free their slot', async () => {
      const c = await makeCompany(PlanId.BASIC);
      await makeProject(c, { status: 'ARCHIVED' });
      await expect(prisma.runInTenant(ctx(c), () => entitlements.assertCanAddProject())).resolves.toBeUndefined();
      expect(await prisma.runInTenant(ctx(c), () => entitlements.projectUsage())).toEqual({ used: 0, max: 1 });
    });

    it('treats a null maxProjects as unlimited (ENTERPRISE)', async () => {
      const c = await makeCompany(PlanId.ENTERPRISE);
      for (let i = 0; i < 5; i++) await makeProject(c);
      await expect(prisma.runInTenant(ctx(c), () => entitlements.assertCanAddProject())).resolves.toBeUndefined();
      expect(await prisma.runInTenant(ctx(c), () => entitlements.projectUsage())).toEqual({ used: 5, max: null });
    });
  });

  describe('seats', () => {
    it('refuses the fourth active user in a project with SEAT_LIMIT, and counts only active users', async () => {
      const c = await makeCompany(PlanId.BASIC);
      const p = await makeProject(c);
      await makeUser(c, p.id);
      await makeUser(c, p.id);
      await makeUser(c, p.id, false); // deactivated: frees its seat
      await expect(prisma.runInTenant(ctx(c), () => entitlements.assertCanAddSeat(p.id))).resolves.toBeUndefined();
      expect(await prisma.runInTenant(ctx(c), () => entitlements.seatUsage(p.id))).toEqual({ used: 2, total: 3 });
      await makeUser(c, p.id);
      await expect(
        prisma.runInTenant(ctx(c), () => entitlements.assertCanAddSeat(p.id)),
      ).rejects.toMatchObject({ code: ERROR_CODES.SEAT_LIMIT, status: 409 });
    });

    it('adds the project extraSeats to the plan seats, both read from the database', async () => {
      const c = await makeCompany(PlanId.BASIC);
      const p = await makeProject(c, { extraSeats: 2 });
      for (let i = 0; i < 4; i++) await makeUser(c, p.id);
      await expect(prisma.runInTenant(ctx(c), () => entitlements.assertCanAddSeat(p.id))).resolves.toBeUndefined();
      expect(await prisma.runInTenant(ctx(c), () => entitlements.seatUsage(p.id))).toEqual({ used: 4, total: 5 });
      await makeUser(c, p.id);
      await expect(
        prisma.runInTenant(ctx(c), () => entitlements.assertCanAddSeat(p.id)),
      ).rejects.toMatchObject({ code: ERROR_CODES.SEAT_LIMIT });
    });

    it('does not count users of another project against this one', async () => {
      const c = await makeCompany(PlanId.PROFESSIONAL);
      const p1 = await makeProject(c);
      const p2 = await makeProject(c);
      for (let i = 0; i < 3; i++) await makeUser(c, p1.id);
      await expect(prisma.runInTenant(ctx(c), () => entitlements.assertCanAddSeat(p2.id))).resolves.toBeUndefined();
    });

    it('answers NOT_FOUND for a project in another company', async () => {
      const mine = await makeCompany(PlanId.BASIC);
      const theirs = await makeCompany(PlanId.BASIC);
      const foreign = await makeProject(theirs);
      await expect(
        prisma.runInTenant(ctx(mine), () => entitlements.assertCanAddSeat(foreign.id)),
      ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });
    });
  });
});
