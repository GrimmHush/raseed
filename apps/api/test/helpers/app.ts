import type { INestApplication, ModuleMetadata } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Logger, PARAMS_PROVIDER_TOKEN } from 'nestjs-pino';
import type { DestinationStream } from 'pino';
import { getStorageToken, type ThrottlerStorageService } from '@nestjs/throttler';
import { PrismaClient } from '@prisma/client';
import { seedPlans } from '../../prisma/seed';
import { AppModule } from '../../src/app.module';
import { Clock } from '../../src/common/clock';
import { configureApp } from '../../src/common/configure-app';
import { buildPinoHttpOptions } from '../../src/common/logging/pino-options';
import { getEnv } from '../../src/config/env';
import { FakeClock } from './clock';

export interface TestApp {
  app: INestApplication;
  /**
   * Admin-role client (`ADMIN_DATABASE_URL`), for arranging and asserting
   * outside the API's own rules and outside RLS. Fixtures only.
   */
  owner: PrismaClient;
  /**
   * The app's `Clock` (D-048). Follows the wall clock until a test sets or advances it;
   * `resetDb` puts it back.
   */
  clock: FakeClock;
  close: () => Promise<void>;
}

/**
 * `extraImports` registers test-only modules (probe controllers) beside AppModule,
 * so they exist only in the e2e app and never ship.
 *
 * `logStream` captures the structured log (M9): the app then logs at `info` into it, instead of the
 * silent default under NODE_ENV=test.
 */
export async function createTestApp(
  extraImports: ModuleMetadata['imports'] = [],
  logStream?: DestinationStream,
): Promise<TestApp> {
  const clock = new FakeClock();
  let builder = Test.createTestingModule({
    imports: [AppModule, ...(extraImports ?? [])],
  })
    .overrideProvider(Clock)
    .useValue(clock);
  if (logStream) {
    builder = builder
      .overrideProvider(PARAMS_PROVIDER_TOKEN)
      .useValue(buildPinoHttpOptions({ NODE_ENV: getEnv().NODE_ENV, LOG_LEVEL: 'info' }, logStream));
  }
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication();
  // As main.ts does: the exception filter's Nest Logger writes through pino.
  app.useLogger(app.get(Logger));
  // The same HTTP surface main.ts serves. It has no `trust proxy` (supertest talks
  // to the socket directly) and no global ValidationPipe (zod is applied per route).
  configureApp(app);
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
    clock,
    close: async () => {
      await owner.$disconnect();
      await app.close();
    },
  };
}

/**
 * Empties the auth rate-limit buckets for this app (docs/DECISIONS.md D-008).
 *
 * The escape hatch for a suite that logs in more often than the configured limit
 * allows: the guard stays on and keeps counting, the tally just starts again. Each
 * createTestApp() gets its own in-memory ThrottlerStorageService, so counts do not
 * leak between suites; this is for repeated logins WITHIN one suite.
 *
 * Reaches into the default store's `storage` Map, which @nestjs/throttler exposes
 * as a public getter. Pending decrement timers are left alone: they look the key up
 * again and tolerate finding nothing.
 */
export function resetThrottle(ctx: TestApp): void {
  (ctx.app.get<ThrottlerStorageService>(getStorageToken())).storage.clear();
}

/**
 * Truncates tenant tables between tests. Runs on the ADMIN connection -- the
 * app role deliberately holds no TRUNCATE in any environment, and the
 * migration role, being a non-superuser owner since Task 4, is itself subject
 * to RLS. TRUNCATE is table-level and governed by grants, not policies.
 */
export async function resetDb(ctx: TestApp): Promise<void> {
  ctx.clock.reset();
  // payment_events and platform_admins are platform-global: the cascade from companies does not
  // reach them, so they are named here.
  await ctx.owner.$executeRawUnsafe(
    'TRUNCATE TABLE password_reset_tokens, payment_attempts, payments, invoices, payment_events, platform_admins, audit_logs, sync_commands, import_jobs, field_definitions, asset_assignments, assets, project_item_settings, plan_lines, project_list_entries, edit_requests, movements, transfer_lines, transfers, item_balances, items, categories, users, projects, subscriptions, companies CASCADE',
  );
}
