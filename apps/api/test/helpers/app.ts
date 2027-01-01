import type { INestApplication, ModuleMetadata } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Logger, PARAMS_PROVIDER_TOKEN } from 'nestjs-pino';
import type { DestinationStream } from 'pino';
import { PrismaClient } from '@prisma/client';
import { seedPlans } from '../../prisma/seed';
import { AppModule } from '../../src/app.module';
import { AuthService } from '../../src/auth/auth.service';
import { Clock } from '../../src/common/clock';
import { configureApp } from '../../src/common/configure-app';
import { buildPinoHttpOptions } from '../../src/common/logging/pino-options';
import { getEnv } from '../../src/config/env';
import { ContinuedUseService } from '../../src/legal/continued-use.service';
import { FakeClock } from './clock';
import { installErrorContract } from './error-contract';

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
  // M15 (D-127): first, so it sees every error response, a body parser's refusal included. Test-only.
  installErrorContract(app);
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
  // alone, and signup's subscription row has a foreign key into them. The seed is
  // create-only (D-117), so a fresh test database needs no separate seed step.
  await seedPlans(owner);

  return {
    app,
    owner,
    clock,
    close: async () => {
      // D-109: the sign-in rows written after an answer land before the pool closes.
      await app.get(AuthService).settled();
      await owner.$disconnect();
      await app.close();
    },
  };
}

/**
 * Empties the rate-limit buckets (docs/DECISIONS.md D-008, D-085).
 *
 * The escape hatch for a suite that logs in more often than the configured limit
 * allows: the guard stays on and keeps counting, the tally just starts again.
 *
 * The buckets live in `rate_limit_buckets`, shared by every app on the test database
 * (that is the point of the store), so this empties them for every app at once, and
 * resetDb() empties them too. Truncated on the admin connection: raseed_auth, the
 * store's role, holds no TRUNCATE. AWAIT it, or the next request races the truncate.
 */
export async function resetThrottle(ctx: TestApp): Promise<void> {
  await ctx.owner.$executeRawUnsafe('TRUNCATE TABLE rate_limit_buckets');
}

/**
 * Truncates tenant tables between tests. Runs on the ADMIN connection -- the
 * app role deliberately holds no TRUNCATE in any environment, and the
 * migration role, being a non-superuser owner since Task 4, is itself subject
 * to RLS. TRUNCATE is table-level and governed by grants, not policies.
 */
export async function resetDb(ctx: TestApp): Promise<void> {
  // D-109: a failed sign-in's audit row is written after the answer; let the last test's land before the TRUNCATE,
  // so it can neither fail on a vanished company nor appear in the next test.
  await ctx.app.get(AuthService).settled();
  ctx.clock.reset();
  // M17c (T6): the continued-use cache and memo describe rows the TRUNCATE below removes.
  ctx.app.get(ContinuedUseService).reset();
  // payment_events, platform_admins, platform_audit_logs, rate_limit_buckets and terms_versions are platform-global: the
  // cascade from companies does not reach them, so they are named here. terms_versions (M17c, C3) above all: a version
  // left by one test would switch the signup checkbox on for every later one.
  await ctx.owner.$executeRawUnsafe(
    'TRUNCATE TABLE provider_adjustments, provider_transactions, provider_subscriptions, company_activity_weeks, company_milestones, payment_refunds, terms_email_sends, terms_banner_states, terms_acceptances, terms_versions, billing_notices, platform_audit_logs, rate_limit_buckets, password_reset_tokens, email_verification_tokens, user_mfa, payment_attempt_outcomes, payment_attempts, payments, invoices, payment_events, platform_admins, audit_logs, sync_commands, import_jobs, field_definitions, asset_assignments, assets, project_item_settings, plan_lines, project_list_entries, edit_requests, ledger_checkpoints, stock_count_lines, stock_counts, movements, transfer_lines, transfers, item_balances, items, categories, users, projects, subscriptions, companies CASCADE',
  );
  // plan_prices is the platform price list (D-117): a test's scheduled price rows go, the epoch baselines stay. After
  // the TRUNCATE, so no billing_notices row still names a deleted price.
  await ctx.owner.$executeRawUnsafe(`DELETE FROM plan_prices WHERE "effectiveFrom" > 'epoch'`);
}
