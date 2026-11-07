import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { resetEnvCache } from '../src/config/env';
import { PrismaService } from '../src/prisma/prisma.service';

// The guard must refuse to boot on any connection able to bypass RLS. A guard
// whose failure path has never run is a guard nobody has seen work, so these
// tests point PrismaService at connections that SHOULD be refused, and assert
// the specific inner cause -- the outer wrapper message is shared by every
// failure, including incidental ones.
const adminUrl = process.env.TEST_ADMIN_DATABASE_URL as string;
const ownerUrl = process.env.TEST_MIGRATION_DATABASE_URL as string;
const appUrl = process.env.TEST_DATABASE_URL as string;
const authUrl = process.env.TEST_AUTH_DATABASE_URL as string;

async function bootWith(urls: { database?: string; auth?: string }): Promise<void> {
  const saved = { db: process.env.DATABASE_URL, auth: process.env.AUTH_DATABASE_URL };
  process.env.DATABASE_URL = urls.database ?? appUrl;
  process.env.AUTH_DATABASE_URL = urls.auth ?? authUrl;
  resetEnvCache();
  try {
    const service = new PrismaService();
    try {
      await service.onModuleInit();
    } finally {
      await service.onModuleDestroy();
    }
  } finally {
    process.env.DATABASE_URL = saved.db;
    process.env.AUTH_DATABASE_URL = saved.auth;
    resetEnvCache();
  }
}

describe('RLS-bypass boot guard', () => {
  it('boots on the constrained app and auth roles', async () => {
    await expect(bootWith({})).resolves.toBeUndefined();
  });

  describe('DATABASE_URL', () => {
    it('refuses a superuser connection', async () => {
      await expect(bootWith({ database: adminUrl })).rejects.toThrow(/DATABASE_URL.*is a superuser/);
    });

    it('refuses the schema owner, which can ALTER TABLE ... NO FORCE ROW LEVEL SECURITY', async () => {
      await expect(bootWith({ database: ownerUrl })).rejects.toThrow(/DATABASE_URL.*owns tenant tables/);
    });
  });

  describe('AUTH_DATABASE_URL', () => {
    // The auth connection legitimately sees companies, so the row-count half is
    // skipped for it -- these prove the other halves still run there.
    it('refuses a superuser connection', async () => {
      await expect(bootWith({ auth: adminUrl })).rejects.toThrow(/AUTH_DATABASE_URL.*is a superuser/);
    });

    it('refuses the schema owner', async () => {
      await expect(bootWith({ auth: ownerUrl })).rejects.toThrow(/AUTH_DATABASE_URL.*owns tenant tables/);
    });
  });

  describe('inherited BYPASSRLS (invisible to pg_roles.rolbypassrls on the member)', () => {
    const suffix = randomUUID().slice(0, 8);
    const parent = `bypass_parent_${suffix}`;
    const child = `bypass_child_${suffix}`;
    const dbName = new URL(adminUrl).pathname.slice(1);
    let admin: PrismaClient;
    let childUrl: string;

    const dropRoles = async () => {
      // Idempotent, so a crashed earlier run cannot wedge this one.
      await admin.$executeRawUnsafe(`DROP OWNED BY ${child}`).catch(() => undefined);
      await admin.$executeRawUnsafe(`DROP ROLE IF EXISTS ${child}`);
      await admin.$executeRawUnsafe(`DROP ROLE IF EXISTS ${parent}`);
    };

    beforeAll(async () => {
      admin = new PrismaClient({ datasourceUrl: adminUrl });
      await dropRoles();
      await admin.$executeRawUnsafe(`CREATE ROLE ${parent} NOLOGIN BYPASSRLS`);
      await admin.$executeRawUnsafe(
        `CREATE ROLE ${child} LOGIN PASSWORD 'pw' NOSUPERUSER NOBYPASSRLS IN ROLE ${parent}`,
      );
      await admin.$executeRawUnsafe(`GRANT CONNECT ON DATABASE "${dbName}" TO ${child}`);
      await admin.$executeRawUnsafe(`GRANT SELECT ON companies TO ${child}`);
      const url = new URL(adminUrl);
      url.username = child;
      url.password = 'pw';
      childUrl = url.toString();
    });

    afterAll(async () => {
      try {
        await dropRoles();
      } finally {
        await admin.$disconnect();
      }
    });

    // Named for what it establishes: the catalog-membership check catches this
    // role. It does not itself prove the database is empty, so no claim is made
    // that a row count would have missed it here; the reviewer verified that
    // separately by emptying `companies`.
    it('refuses the member role on DATABASE_URL by role membership, though its own rolbypassrls is false', async () => {
      const rows = await admin.$queryRaw<{ rolbypassrls: boolean }[]>`
        SELECT rolbypassrls FROM pg_roles WHERE rolname = ${child}`;
      expect(rows[0]?.rolbypassrls).toBe(false); // an attribute-only check would pass this role
      await expect(bootWith({ database: childUrl })).rejects.toThrow(/DATABASE_URL.*BYPASSRLS/);
    });

    it('refuses the member role on AUTH_DATABASE_URL too', async () => {
      await expect(bootWith({ auth: childUrl })).rejects.toThrow(/AUTH_DATABASE_URL.*BYPASSRLS/);
    });
  });
});
