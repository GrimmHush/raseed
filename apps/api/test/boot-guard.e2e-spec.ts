import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { resetEnvCache } from '../src/config/env';
import { PrismaService } from '../src/prisma/prisma.service';

// The guard must refuse to boot on any connection able to bypass RLS. A guard
// whose failure path has never run is a guard nobody has seen work, so these
// tests point PrismaService at connections that SHOULD be refused.
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL as string;
const appUrl = process.env.TEST_DATABASE_URL as string;

async function bootWith(databaseUrl: string): Promise<void> {
  const saved = process.env.DATABASE_URL;
  process.env.DATABASE_URL = databaseUrl;
  resetEnvCache();
  const service = new PrismaService();
  try {
    await service.onModuleInit();
  } finally {
    await service.onModuleDestroy();
    process.env.DATABASE_URL = saved;
    resetEnvCache();
  }
}

describe('RLS-bypass boot guard', () => {
  it('boots on the constrained app role', async () => {
    await expect(bootWith(appUrl)).resolves.toBeUndefined();
  });

  it('refuses to boot on a superuser connection', async () => {
    await expect(bootWith(adminUrl)).rejects.toThrow(/cannot bypass Row Level Security/);
  });

  describe('inherited BYPASSRLS (invisible to pg_roles.rolbypassrls on the member)', () => {
    const suffix = randomUUID().slice(0, 8);
    const parent = `bypass_parent_${suffix}`;
    const child = `bypass_child_${suffix}`;
    let admin: PrismaClient;

    beforeAll(async () => {
      admin = new PrismaClient({ datasourceUrl: adminUrl });
      await admin.$executeRawUnsafe(`CREATE ROLE ${parent} NOLOGIN BYPASSRLS`);
      await admin.$executeRawUnsafe(`CREATE ROLE ${child} LOGIN PASSWORD 'pw' NOSUPERUSER NOBYPASSRLS IN ROLE ${parent}`);
      await admin.$executeRawUnsafe(`GRANT CONNECT ON DATABASE "${new URL(adminUrl).pathname.slice(1)}" TO ${child}`);
      await admin.$executeRawUnsafe(`GRANT SELECT ON companies TO ${child}`);
    });

    afterAll(async () => {
      await admin.$executeRawUnsafe(`REVOKE ALL ON companies FROM ${child}`);
      await admin.$executeRawUnsafe(`REVOKE CONNECT ON DATABASE "${new URL(adminUrl).pathname.slice(1)}" FROM ${child}`);
      await admin.$executeRawUnsafe(`DROP ROLE ${child}`);
      await admin.$executeRawUnsafe(`DROP ROLE ${parent}`);
      await admin.$disconnect();
    });

    it('refuses to boot even on an empty database, where a row count alone proves nothing', async () => {
      const url = new URL(adminUrl);
      url.username = child;
      url.password = 'pw';
      const rows = await admin.$queryRaw<{ rolbypassrls: boolean }[]>`
        SELECT rolbypassrls FROM pg_roles WHERE rolname = ${child}`;
      expect(rows[0]?.rolbypassrls).toBe(false); // the attribute check would pass this role
      await expect(bootWith(url.toString())).rejects.toThrow(/cannot bypass Row Level Security/);
    });
  });
});
