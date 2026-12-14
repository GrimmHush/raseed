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
const platformUrl = process.env.TEST_PLATFORM_DATABASE_URL as string;

async function bootWith(urls: { database?: string; auth?: string; platform?: string }): Promise<void> {
  const saved = {
    db: process.env.DATABASE_URL,
    auth: process.env.AUTH_DATABASE_URL,
    platform: process.env.PLATFORM_DATABASE_URL,
  };
  process.env.DATABASE_URL = urls.database ?? appUrl;
  process.env.AUTH_DATABASE_URL = urls.auth ?? authUrl;
  process.env.PLATFORM_DATABASE_URL = urls.platform ?? platformUrl;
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
    process.env.PLATFORM_DATABASE_URL = saved.platform;
    resetEnvCache();
  }
}

// Heals a leftover disabled-RLS state first, for the whole file: a killed run of
// the catalog tests below must not leave the test database weakened and fail
// every other test here. Derived from the catalog, like the guard itself.
let admin: PrismaClient;
const restoreRls = async () => {
  const tables = await admin.$queryRaw<{ relname: string }[]>`
    SELECT c.relname::text AS relname
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
      AND (c.relname = 'companies'
           OR EXISTS (SELECT 1 FROM pg_attribute a
                       WHERE a.attrelid = c.oid AND a.attname = 'companyId' AND NOT a.attisdropped))`;
  for (const { relname } of tables) {
    await admin.$executeRawUnsafe(`ALTER TABLE "${relname}" ENABLE ROW LEVEL SECURITY`);
    await admin.$executeRawUnsafe(`ALTER TABLE "${relname}" FORCE ROW LEVEL SECURITY`);
  }
};
beforeAll(async () => {
  admin = new PrismaClient({ datasourceUrl: adminUrl });
  await restoreRls();
});
afterAll(async () => {
  try {
    await restoreRls();
  } finally {
    await admin.$disconnect();
  }
});

describe('RLS-bypass boot guard', () => {
  it('boots on the constrained app, auth and platform roles', async () => {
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

  describe('PLATFORM_DATABASE_URL (D-055)', () => {
    // Like the auth connection, the platform connection legitimately sees companies, so only
    // the superuser, BYPASSRLS, ownership and catalog halves run for it.
    it('refuses a superuser connection', async () => {
      await expect(bootWith({ platform: adminUrl })).rejects.toThrow(/PLATFORM_DATABASE_URL.*is a superuser/);
    });

    it('refuses the schema owner', async () => {
      await expect(bootWith({ platform: ownerUrl })).rejects.toThrow(/PLATFORM_DATABASE_URL.*owns tenant tables/);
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

    it('refuses the member role on PLATFORM_DATABASE_URL too', async () => {
      await expect(bootWith({ platform: childUrl })).rejects.toThrow(/PLATFORM_DATABASE_URL.*BYPASSRLS/);
    });
  });

  describe('catalog check: RLS must be enabled and forced on every tenant table', () => {
    // With the tenant tables empty, the "zero rows visible" half of the guard is
    // vacuously satisfied, so only the catalog check can notice that RLS is off.
    // That is the state the guard used to boot in.
    beforeEach(async () => {
      await admin.$executeRawUnsafe(
        'TRUNCATE TABLE audit_logs, movements, item_balances, items, categories, users, projects, subscriptions, companies CASCADE',
      );
    });

    it('control: boots on the correctly configured, empty database', async () => {
      // Without this, the refusals below could pass by the guard always throwing.
      await expect(bootWith({})).resolves.toBeUndefined();
    });

    // DATABASE_URL is checked first and the same catalog query serves
    // AUTH_DATABASE_URL, so the auth connection's catalog check cannot be reached
    // in isolation through bootWith; one refusal test covers the shared code.
    it('refuses, naming companies, when RLS is disabled on an empty companies table', async () => {
      expect(await admin.company.count()).toBe(0);
      try {
        await admin.$executeRawUnsafe('ALTER TABLE companies DISABLE ROW LEVEL SECURITY');
        // Must be the catalog message naming the table, not the shared outer wrapper alone.
        await expect(bootWith({})).rejects.toThrow(/DATABASE_URL.*not enabled and forced on: companies/);
      } finally {
        await restoreRls();
      }
    });

    it('refuses when RLS is enabled but not forced, naming the table', async () => {
      try {
        await admin.$executeRawUnsafe('ALTER TABLE users NO FORCE ROW LEVEL SECURITY');
        await expect(bootWith({})).rejects.toThrow(/not enabled and forced on: users/);
      } finally {
        await restoreRls();
      }
    });

    it('boots again once RLS is restored', async () => {
      await expect(bootWith({})).resolves.toBeUndefined();
    });
  });
});

/**
 * M8 Task 11 (R9): the email provider is checked when the environment is parsed, which main.ts does
 * before the app is created. Production refuses the fake provider (as D-052/D-058 refuse fake payments),
 * and `resend` without its key refuses to boot anywhere.
 */
describe('email provider boot guard (M8 Task 11)', () => {
  const bootEnv = (overrides: Record<string, string | undefined>): (() => unknown) => () => {
    const saved: Record<string, string | undefined> = {};
    for (const key of Object.keys(overrides)) saved[key] = process.env[key];
    try {
      for (const [key, value] of Object.entries(overrides)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      resetEnvCache();
      return new PrismaService();
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      resetEnvCache();
    }
  };

  it('control: the suite environment (EMAIL_PROVIDER=fake under NODE_ENV=test) boots', () => {
    expect(bootEnv({})).not.toThrow();
  });

  it('refuses NODE_ENV=production with EMAIL_PROVIDER=fake, naming EMAIL_PROVIDER', () => {
    expect(bootEnv({ NODE_ENV: 'production', EMAIL_PROVIDER: 'fake' })).toThrow(/EMAIL_PROVIDER: fake is refused/);
  });

  it('refuses EMAIL_PROVIDER=resend without RESEND_API_KEY', () => {
    expect(bootEnv({ EMAIL_PROVIDER: 'resend', RESEND_API_KEY: undefined, EMAIL_FROM: 'no-reply@raseed.example' })).toThrow(
      /RESEND_API_KEY: required when EMAIL_PROVIDER=resend/,
    );
  });
});

/**
 * M9 (checklist 16): error tracking is env-gated. Unset must leave production booting exactly as before
 * (no new D-058 failure); a malformed DSN must stop the boot with a message that names it.
 */
describe('error tracking boot guard (M9)', () => {
  const bootEnv = (overrides: Record<string, string | undefined>): (() => unknown) => () => {
    const saved: Record<string, string | undefined> = {};
    for (const key of Object.keys(overrides)) saved[key] = process.env[key];
    try {
      for (const [key, value] of Object.entries(overrides)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      resetEnvCache();
      return new PrismaService();
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      resetEnvCache();
    }
  };
  // A production environment that is otherwise valid, with no SENTRY_* variable.
  const production = {
    NODE_ENV: 'production',
    TRUST_PROXY: '3',
    PUBLIC_WEB_URL: 'https://app.raseed.example',
    CORS_ORIGINS: 'https://app.raseed.example',
    DATABASE_URL: `${appUrl}${appUrl.includes('?') ? '&' : '?'}connection_limit=5`,
    JWT_ACCESS_SECRET: 'a'.repeat(40),
    JWT_REFRESH_SECRET: 'b'.repeat(40),
    PLATFORM_JWT_SECRET: 'c'.repeat(40),
    PLATFORM_MFA_KEY: Buffer.alloc(32, 7).toString('base64'),
    TENANT_MFA_KEY: Buffer.alloc(32, 9).toString('base64'),
    TENANT_MFA_KEY_PREVIOUS: undefined,
    PAYMENT_PROVIDER: undefined,
    FAKE_PAYMENT_SECRET: undefined,
    EMAIL_PROVIDER: undefined,
    SENTRY_DSN: undefined,
    SENTRY_ENVIRONMENT: undefined,
  };

  it('production boots with SENTRY_* unset', () => {
    expect(bootEnv(production)).not.toThrow();
  });

  it('M14 (D-110): refuses production without TENANT_MFA_KEY, naming it; and with the published dev key', () => {
    expect(bootEnv({ ...production, TENANT_MFA_KEY: undefined })).toThrow(/TENANT_MFA_KEY: required in production/);
    expect(bootEnv({ ...production, TENANT_MFA_KEY: Buffer.from('raseed-dev-only-tenant-mfa-key-0').toString('base64') })).toThrow(/TENANT_MFA_KEY: .*dev-only/);
  });

  it('production boots with a well-formed SENTRY_DSN', () => {
    expect(bootEnv({ ...production, SENTRY_DSN: 'https://abc123@o0.ingest.de.sentry.io/4500' })).not.toThrow();
  });

  it('refuses a malformed SENTRY_DSN, naming it and the expected shape', () => {
    expect(bootEnv({ ...production, SENTRY_DSN: 'not-a-dsn' })).toThrow(
      /SENTRY_DSN: must look like https:\/\/<public-key>@<host>\/<project-id>/,
    );
  });

  it('refuses a well-formed SENTRY_DSN outside the EU region (D-079)', () => {
    expect(bootEnv({ ...production, SENTRY_DSN: 'https://abc123@o0.ingest.us.sentry.io/4500' })).toThrow(
      /SENTRY_DSN: must be an EU-region DSN/,
    );
  });
});
