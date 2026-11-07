import type { INestApplication, ModuleMetadata } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { seedPlans } from '../../prisma/seed';
import { AppModule } from '../../src/app.module';
import { AllExceptionsFilter } from '../../src/common/errors/all-exceptions.filter';
import { getEnv } from '../../src/config/env';

export interface TestApp {
  app: INestApplication;
  /**
   * Admin-role client (`ADMIN_DATABASE_URL`), for arranging and asserting
   * outside the API's own rules and outside RLS. Fixtures only.
   */
  owner: PrismaClient;
  close: () => Promise<void>;
}

/**
 * `extraImports` registers test-only modules (probe controllers) beside AppModule,
 * so they exist only in the e2e app and never ship.
 */
export async function createTestApp(extraImports: ModuleMetadata['imports'] = []): Promise<TestApp> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule, ...(extraImports ?? [])],
  }).compile();
  const app = moduleRef.createNestApplication();
  // helmet, cookieParser, CORS and the exception filter are repeated from main.ts
  // with the same options, so the e2e suite exercises the real HTTP surface. If
  // you change one in main.ts, change it here (http-security.e2e-spec.ts covers
  // helmet and the CORS allowlist). What deliberately differs: there is no
  // `trust proxy` setting (supertest talks to the socket directly), and no global
  // ValidationPipe (none exists in main.ts either; zod is applied per route).
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({
    origin: getEnv().CORS_ORIGINS,
    credentials: true,
    allowedHeaders: ['content-type', 'authorization', 'x-request-id', 'x-device-id'],
    exposedHeaders: ['x-request-id'],
  });
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.init();

  // ADMIN, not MIGRATION: the migration role is a non-superuser owner and is
  // therefore subject to RLS (Task 4), so it cannot arrange or assert across
  // tenants without a context. The admin role is the provisioning superuser,
  // used only by fixtures -- never by application code.
  const owner = new PrismaClient({ datasourceUrl: process.env.ADMIN_DATABASE_URL });

  // Plans are the platform price list, not tenant data: resetDb leaves them
  // alone, and signup's subscription row has a foreign key into them. Upsert is
  // idempotent, so a fresh test database needs no separate seed step.
  await seedPlans(owner);

  return {
    app,
    owner,
    close: async () => {
      await owner.$disconnect();
      await app.close();
    },
  };
}

/**
 * Truncates tenant tables between tests. Runs on the ADMIN connection -- the
 * app role deliberately holds no TRUNCATE in any environment, and the
 * migration role, being a non-superuser owner since Task 4, is itself subject
 * to RLS. TRUNCATE is table-level and governed by grants, not policies.
 */
export async function resetDb(ctx: TestApp): Promise<void> {
  await ctx.owner.$executeRawUnsafe(
    'TRUNCATE TABLE audit_logs, users, projects, subscriptions, companies CASCADE',
  );
}
