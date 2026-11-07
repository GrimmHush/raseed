import type { INestApplication, ModuleMetadata } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import { seedPlans } from '../../prisma/seed';
import { AppModule } from '../../src/app.module';
import { AllExceptionsFilter } from '../../src/common/errors/all-exceptions.filter';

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
  app.use(cookieParser());
  // Mirrors main.ts: no global ValidationPipe, zod per route instead.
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
