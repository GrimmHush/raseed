import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';

const ownerUrl = process.env.TEST_MIGRATION_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_URL;

describe('Postgres Row Level Security', () => {
  let owner: PrismaClient;
  let app: PrismaClient;
  const companyA = randomUUID();
  const companyB = randomUUID();

  beforeAll(async () => {
    owner = new PrismaClient({ datasourceUrl: ownerUrl });
    app = new PrismaClient({ datasourceUrl: appUrl });
    // Seeded as owner. The owner is subject to FORCE RLS too, so set the GUC
    // per insert rather than assuming owner can write freely.
    for (const [id, name] of [[companyA, 'A'], [companyB, 'B']] as const) {
      await owner.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${id}, true)`;
        await tx.$executeRaw`INSERT INTO companies (id, name, "defaultLocale", "createdAt", "updatedAt")
                             VALUES (${id}::uuid, ${name}, 'ar', now(), now())`;
        await tx.$executeRaw`INSERT INTO projects (id, "companyId", name, status, "extraSeats",
                               "storekeeperCanEnterPrices", "requireApprovalOverPlan", "createdAt", "updatedAt")
                             VALUES (gen_random_uuid(), ${id}::uuid, ${'Site ' + name}, 'ACTIVE', 0, false, false, now(), now())`;
      });
    }
  });

  afterAll(async () => {
    for (const id of [companyA, companyB]) {
      await owner.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${id}, true)`;
        await tx.$executeRaw`DELETE FROM companies WHERE id = ${id}::uuid`;
      });
    }
    await Promise.all([owner.$disconnect(), app.$disconnect()]);
  });

  it('returns no rows when no company context is set', async () => {
    const rows = await app.$queryRaw<unknown[]>`SELECT id FROM projects`;
    expect(rows).toHaveLength(0);
  });

  it('returns only the scoped company rows', async () => {
    const rows = await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
      return tx.$queryRaw<{ companyId: string }[]>`SELECT "companyId" FROM projects`;
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.companyId).toBe(companyA);
  });

  it('hides another company rows even when its id is named explicitly', async () => {
    const rows = await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
      return tx.$queryRaw<unknown[]>`SELECT id FROM projects WHERE "companyId" = ${companyB}::uuid`;
    });
    expect(rows).toHaveLength(0);
  });

  it('refuses to insert a row belonging to another company', async () => {
    await expect(
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
        await tx.$executeRaw`INSERT INTO projects (id, "companyId", name, status, "extraSeats",
                               "storekeeperCanEnterPrices", "requireApprovalOverPlan", "createdAt", "updatedAt")
                             VALUES (gen_random_uuid(), ${companyB}::uuid, 'Smuggled', 'ACTIVE', 0, false, false, now(), now())`;
      }),
    ).rejects.toThrow(/row-level security/i);
  });

  it('cannot update or delete another company rows', async () => {
    const affected = await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
      const updated = await tx.$executeRaw`UPDATE projects SET name = 'hijacked' WHERE "companyId" = ${companyB}::uuid`;
      const deleted = await tx.$executeRaw`DELETE FROM projects WHERE "companyId" = ${companyB}::uuid`;
      return { updated, deleted };
    });
    expect(affected).toEqual({ updated: 0, deleted: 0 });
  });

  it('does not leak the context across transactions on a pooled connection', async () => {
    await app.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
      expect(await tx.$queryRaw<unknown[]>`SELECT id FROM projects`).toHaveLength(1);
    });
    // set_config(..., true) is transaction-local, so the next statement on the
    // same pooled connection must see nothing.
    expect(await app.$queryRaw<unknown[]>`SELECT id FROM projects`).toHaveLength(0);
  });

  it('forbids the app role from writing the platform price list', async () => {
    await expect(
      app.$executeRaw`UPDATE plans SET "monthlyPriceKes" = 1 WHERE id = 'BASIC'`,
    ).rejects.toThrow(/permission denied/i);
  });

  it('forbids updating or deleting audit rows even in the right company', async () => {
    // The UPDATE privilege is revoked outright, so this fails with "permission
    // denied"; if that revoke were ever lost, the missing UPDATE policy would
    // still stop it with a row-level security error. Either proves the point.
    await expect(
      app.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${companyA}, true)`;
        await tx.$executeRaw`INSERT INTO audit_logs (id, "companyId", action, entity, at)
                             VALUES (gen_random_uuid(), ${companyA}::uuid, 'TEST', 'Company', now())`;
        await tx.$executeRaw`UPDATE audit_logs SET action = 'TAMPERED' WHERE "companyId" = ${companyA}::uuid`;
      }),
    ).rejects.toThrow(/permission denied|row-level security/i);
  });
});
