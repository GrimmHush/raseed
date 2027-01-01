import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { PlanId } from '@raseed/shared';
import { getEnv } from '../config/env';
import { currentTenant, tenantStorage, type TenantContext } from '../tenancy/tenant-context';
import { applyTenantExtension, type TenantDb } from '../tenancy/tenant.extension';
import { isDeadlock } from './deadlock';
import { withUtcSession } from './utc-session';

export { withUtcSession };

/** The request transaction's timeout unless a route sets its own (D-039, @TenantTransactionTimeout). */
export const DEFAULT_TX_TIMEOUT_MS = 15_000;

/** `runInTenant`'s `retryOnDeadlock` ceiling (M17-n): one re-run, never a loop. */
const MAX_DEADLOCK_RETRIES = 1;

/**
 * The Postgres `statement_timeout` value for a transaction of `timeoutMs` (M13-a), for example `'15000ms'`.
 * The server cancels a statement that outlives its transaction instead of leaving it running after the
 * client gave up; the role-level `ALTER ROLE ... SET statement_timeout` is only the backstop for code that
 * does not come through `runInTenant`.
 */
export function statementTimeoutFor(timeoutMs: number): string {
  return `${Math.ceil(timeoutMs)}ms`;
}

/**
 * The `lock_timeout` of such a transaction (M38, D-243): an ordinary request that waits for a lock gives up just before
 * its transaction would die under it, so that it can answer SERVER_BUSY. No sooner: a save behind an import must not fail
 * where it could still have gone through (D-101). A long job (an import, a count being posted) waits as long as it may
 * run: `0` is no limit of its own.
 */
export function lockTimeoutFor(timeoutMs: number): string {
  return timeoutMs > DEFAULT_TX_TIMEOUT_MS ? '0' : `${Math.ceil(Math.max(timeoutMs - 2_000, timeoutMs / 2))}ms`;
}

@Injectable()
export class PrismaService implements OnModuleInit {
  private readonly logger = new Logger(PrismaService.name);

  /** Unscoped app-role client. RLS still applies, so it sees nothing tenant-scoped outside a context. */
  readonly raw: PrismaClient;

  /**
   * CROSS-TENANT. The one object in the codebase that can see across tenants.
   *
   * Pre-authentication client (raseed_auth). Reaches companies/subscriptions/users
   * only, via the auth_bootstrap policies -- see D-003. It runs with no tenant
   * context, so neither the extension nor a scoped RLS setting constrains it.
   * It has two legitimate consumers: AuthService (seven call sites, listed there) and
   * PgThrottlerStorage, the shared rate-limit store (four call sites, on
   * rate_limit_buckets only; Ruling M10-h, D-085).
   *
   * NAMED, NOT SHORTENED. It was `auth` until 2026-11-12. The name is deliberately
   * unique in this codebase and deliberately alarming, for two reasons: it carries
   * the warning to every call site, and it is what lets the lint rule below match
   * on the PROPERTY NAME alone. A rule that matched the object instead could be
   * walked around by aliasing the service, destructuring it, or reading the field
   * off `app.get(PrismaService)`; nothing can avoid naming the property.
   *
   * PrismaModule is @Global(), so this field is in reach of every module that
   * injects PrismaService. The thing that stops another call site is the
   * `no-restricted-syntax` rule in the shared lint config (eslint-shared.cjs), which fails the build
   * on any read of this name outside src/auth/auth.service.ts and
   * src/auth/pg-throttler.storage.ts -- including the
   * three shapes just listed. The four exemptions in THIS file are the ones the
   * declaration cannot avoid (construct, connect, check, disconnect) and are
   * disabled line by line so each stays visible. D-003 is the record.
   */
  readonly unsafeCrossTenantAuth: PrismaClient;

  /**
   * CROSS-TENANT. The second object in the codebase that can see across tenants (D-055).
   *
   * Platform client (raseed_platform), for payment webhooks and the platform-admin console:
   * it must find which company a payment reference belongs to before any tenant is known, and
   * list companies, subscriptions and invoices for the operator. It READS companies,
   * subscriptions, invoices, payments and payment_attempts in every company through the
   * platform_directory policies, reads plans, reads and appends to plan_prices (D-117), and reads and writes only the platform-global
   * payment_events and platform_admins, and reads and appends to platform_audit_logs. It writes no tenant row: a tenant write that a platform
   * action causes goes through BillingService inside runInTenant, as the app role. It runs with
   * no tenant context and no tenancy extension.
   *
   * The same discipline as `unsafeCrossTenantAuth` above, for the same reasons: an alarming name
   * unique in this codebase, banned by property name in eslint-shared.cjs everywhere except
   * src/platform/platform-directory.service.ts (the sole consumer), and four line-level
   * exemptions here that the declaring class cannot avoid: construct, connect, check,
   * disconnect.
   */
  readonly unsafeCrossTenantPlatform: PrismaClient;

  constructor() {
    const env = getEnv();
    // Every client opens its sessions in UTC (C2, D-119); runInTenant also sets it per transaction.
    this.raw = new PrismaClient({ datasourceUrl: withUtcSession(env.DATABASE_URL) });
    // eslint-disable-next-line no-restricted-syntax -- the declaring class constructs it
    this.unsafeCrossTenantAuth = new PrismaClient({ datasourceUrl: withUtcSession(env.AUTH_DATABASE_URL) });
    // eslint-disable-next-line no-restricted-syntax -- the declaring class constructs it (D-055)
    this.unsafeCrossTenantPlatform = new PrismaClient({ datasourceUrl: withUtcSession(env.PLATFORM_DATABASE_URL) });
  }

  async onModuleInit(): Promise<void> {
    // eslint-disable-next-line no-restricted-syntax -- the declaring class owns its connection
    await Promise.all([this.raw.$connect(), this.unsafeCrossTenantAuth.$connect()]);
    // eslint-disable-next-line no-restricted-syntax -- the declaring class owns its connection (D-055)
    await this.unsafeCrossTenantPlatform.$connect();
    await this.assertCannotBypassRls();
    await this.assertPlansSeeded();
    await this.logSessionTimeZones();
  }

  /**
   * C2 (D-119): one boot line with each client's session zone, so a deploy log shows what the database handed out.
   * Logged, never refused: production's server default is unverified, and both layers set UTC regardless. A failure
   * to read it is logged too and does not stop boot.
   */
  private async logSessionTimeZones(): Promise<void> {
    const logger = new Logger(PrismaService.name);
    const zoneOf = async (client: PrismaClient): Promise<string> => {
      try {
        return (await client.$queryRaw<{ TimeZone: string }[]>`SHOW TimeZone`)[0]?.TimeZone ?? 'unknown';
      } catch (error) {
        return `unreadable (${error instanceof Error ? error.message : String(error)})`;
      }
    };
    const zones = [
      `DATABASE_URL=${await zoneOf(this.raw)}`,
      // eslint-disable-next-line no-restricted-syntax -- the boot log reports this connection too
      `AUTH_DATABASE_URL=${await zoneOf(this.unsafeCrossTenantAuth)}`,
      // eslint-disable-next-line no-restricted-syntax -- the boot log reports this connection too (D-055)
      `PLATFORM_DATABASE_URL=${await zoneOf(this.unsafeCrossTenantPlatform)}`,
    ];
    logger.log(`database session TimeZone: ${zones.join(', ')}`);
  }

  /**
   * Refuses to start when a connection can bypass Row Level Security. A URL
   * pointing at a privileged role is a silent security downgrade -- the app
   * behaves perfectly while tenants see each other -- so this fails loudly.
   *
   * Enforced, for ALL THREE connections -- the request connection (DATABASE_URL),
   * the pre-authentication connection (AUTH_DATABASE_URL) and the platform
   * connection (PLATFORM_DATABASE_URL, D-055):
   *   1. the role is not a superuser;
   *   2. it is not, and is not a member of, a BYPASSRLS role (pg_roles'
   *      rolbypassrls misses inherited BYPASSRLS, so membership is checked);
   *   3. it does not own, or belong to the owner of, any tenant table (an
   *      owner can ALTER TABLE ... NO FORCE ROW LEVEL SECURITY), the tables
   *      being derived from the catalog.
   *   3b. every tenant table has RLS enabled AND forced, read from the catalog
   *      so it holds on an empty database, where a row count proves nothing.
   * And for DATABASE_URL only:
   *   4. with no tenant context it sees zero rows of `companies`. (The two
   *      cross-tenant clients are exempt: they legitimately see companies.)
   *
   * Fail-closed: any error in a check aborts boot, and only an explicit safe
   * answer passes. Deliberately has no override environment variable -- an
   * escape hatch here becomes the production configuration the first time it
   * blocks a deploy.
   */
  private async assertCannotBypassRls(): Promise<void> {
    await this.assertConstrained(this.raw, 'DATABASE_URL', true);
    // eslint-disable-next-line no-restricted-syntax -- the boot guard must check this connection too
    await this.assertConstrained(this.unsafeCrossTenantAuth, 'AUTH_DATABASE_URL', false);
    // eslint-disable-next-line no-restricted-syntax -- the boot guard must check this connection too (D-055)
    await this.assertConstrained(this.unsafeCrossTenantPlatform, 'PLATFORM_DATABASE_URL', false);
  }

  /**
   * Signup creates a subscription on the BASIC plan, and subscriptions.planId has
   * a foreign key into `plans`. `db:deploy` migrates without seeding, so on a
   * fresh database signup would fail as an unexplained 500. Fail at boot instead,
   * and say what to run. Fail-closed: any error also aborts boot.
   *
   * M15 (D-117): every quote reads `plan_prices`, so BASIC must also have a price row
   * in effect now (`effectiveFrom <= now()`); the seed writes the epoch baseline.
   */
  private async assertPlansSeeded(): Promise<void> {
    const plan = PlanId.BASIC;
    let found: number;
    let priced: number;
    try {
      const rows = await this.raw.$queryRaw<{ n: number; priced: number }[]>`
        SELECT (SELECT count(*)::int FROM plans WHERE id = ${plan}) AS n,
               (SELECT count(*)::int FROM plan_prices WHERE "planId" = ${plan} AND "effectiveFrom" <= now()) AS priced`;
      found = rows[0]?.n ?? 0;
      priced = rows[0]?.priced ?? 0;
    } catch (error) {
      throw new Error(
        `could not verify that the ${plan} plan exists: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (found !== 1) {
      throw new Error(`the ${plan} plan is missing from the plans table; run \`pnpm --filter @raseed/api db:seed\``);
    }
    if (priced < 1) {
      throw new Error(`the ${plan} plan has no price in effect in plan_prices; run \`pnpm --filter @raseed/api db:seed\``);
    }
  }

  private async assertConstrained(
    client: PrismaClient,
    label: string,
    checkRowCount: boolean,
  ): Promise<void> {
    try {
      const su = await client.$queryRaw<{ is_superuser: string }[]>`
        SELECT current_setting('is_superuser') AS is_superuser`;
      // Anything other than an explicit 'off' is treated as unsafe.
      if (su[0]?.is_superuser !== 'off') throw new Error('connection is a superuser or its status is unknown');

      // pg_has_role(..., 'MEMBER') is true for the role itself and every role
      // it belongs to (inherit or not). This also catches a bypass role on an
      // EMPTY database, where a row count is vacuously zero.
      const via = await client.$queryRaw<{ bypass: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM pg_roles r
          WHERE r.rolbypassrls AND pg_has_role(current_user, r.oid, 'MEMBER')
        ) AS bypass`;
      if (via[0]?.bypass !== false) throw new Error('connection holds, or belongs to a role holding, BYPASSRLS');

      // Tenant tables from the catalog: `companies` plus anything with a companyId column.
      const owned = await client.$queryRaw<{ total: number; owned: string[] }[]>`
        SELECT count(*)::int AS total,
               coalesce(array_agg(c.relname::text) FILTER (
                 WHERE pg_has_role(current_user, c.relowner, 'MEMBER')), '{}') AS owned
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p')
          AND (c.relname = 'companies'
               OR EXISTS (SELECT 1 FROM pg_attribute a
                           WHERE a.attrelid = c.oid AND a.attname = 'companyId' AND NOT a.attisdropped))`;
      const row = owned[0];
      if (!row || row.total < 1) throw new Error('no tenant tables found; has the schema been migrated?');
      if (row.owned.length > 0) throw new Error(`connection owns tenant tables (${row.owned.join(', ')})`);

      // Catalog check, independent of row counts: with no rows the behavioural
      // check below is vacuously zero, so a table whose RLS was switched off
      // would pass it. The list comes from the catalog (every table with a
      // companyId column, plus companies), so a table added later is covered
      // without anyone remembering to register it here.
      const unprotected = await client.$queryRaw<{ relname: string }[]>`
        SELECT c.relname::text AS relname
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relkind IN ('r', 'p')
          AND (c.relname = 'companies'
               OR EXISTS (SELECT 1 FROM pg_attribute a
                           WHERE a.attrelid = c.oid AND a.attname = 'companyId' AND NOT a.attisdropped))
          AND NOT (c.relrowsecurity AND c.relforcerowsecurity)
        ORDER BY c.relname`;
      if (unprotected.length > 0) {
        throw new Error(
          `Row Level Security is not enabled and forced on: ${unprotected.map((r) => r.relname).join(', ')}`,
        );
      }

      if (checkRowCount) {
        // Behavioural check: with no tenant context a correctly-constrained
        // role sees nothing. Only an explicit zero passes.
        const seen = await client.$queryRaw<{ visible: bigint }[]>`
          SELECT count(*) AS visible FROM companies`;
        if (seen[0]?.visible !== 0n) {
          throw new Error(`${String(seen[0]?.visible)} rows visible with no tenant context`);
        }
      }
    } catch (error) {
      throw new Error(
        `${label} must point at a role that cannot bypass Row Level Security. ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
  /**
   * Closes the three pools. Not a Nest hook (M16-j, D-109): in Nest 10 `onModuleDestroy` runs BEFORE the HTTP server
   * stops and drains, which cut the transactions of requests still in flight. AppShutdown (src/app-shutdown.ts) calls
   * this from `onApplicationShutdown`, after the server has closed and after the sign-in drain; a CLI or a test that
   * builds a PrismaService by hand calls it itself.
   */
  async close(): Promise<void> {
    await Promise.all([
      this.raw.$disconnect(),
      // eslint-disable-next-line no-restricted-syntax -- the declaring class closes its connection
      this.unsafeCrossTenantAuth.$disconnect(),
      // eslint-disable-next-line no-restricted-syntax -- the declaring class closes its connection (D-055)
      this.unsafeCrossTenantPlatform.$disconnect(),
    ]);
  }

  /** The current request's scoped client. Throws TENANT_CONTEXT_MISSING outside a tenant context. */
  get db(): TenantDb {
    return currentTenant().db;
  }

  /**
   * Opens one interactive transaction for the request, sets the RLS GUC on it,
   * and publishes the scoped client on AsyncLocalStorage for the duration.
   *
   * set_config's third argument (`true`) makes the setting transaction-local.
   * With `false` it would persist on the pooled connection and hand the next
   * request another tenant's context -- the single most dangerous bug available
   * in this design, covered by a test in rls.e2e-spec.ts.
   *
   * CONCURRENCY CEILING: each in-flight request holds one pooled connection for
   * its whole duration, so concurrent requests cannot exceed the Prisma pool
   * size (`connection_limit`), and overflow FAILS (P2028 after maxWait) rather
   * than queues. Size connection_limit to expected concurrency. Long report and
   * PDF endpoints (M3) must not run inside this interceptor-held transaction.
   *
   * `opts.timeoutMs` replaces the 15 s default for one transaction (D-039): the import upload
   * (60 s) and commit (120 s). Each such transaction holds its connection that long.
   *
   * `opts.retryOnDeadlock` (M17-n; at most 1, a larger value counts as 1, anything else as 0): a transaction that dies of a deadlock
   * (`isDeadlock`: 40P01 / P2034) is rolled back and `fn` runs again from the start, in a new transaction. Any other
   * error is thrown at once. Pass it only where `fn` has NO effect outside its transaction (no email, no provider or
   * other HTTP call, no write on another connection, no outer state a second run would double): everything such a
   * caller does outside is done after this returns, so it happens once, for the run that committed. A route held by
   * TenantTransactionInterceptor opts in with `@RetryOnDeadlock()` (M18, D-171): there `fn` is the session check and the
   * whole handler, so the same rule binds the handler, and what it does after the commit goes through `AfterCommitEffect`.
   */
  async runInTenant<T>(
    partial: Omit<TenantContext, 'db'>,
    fn: (db: TenantDb) => Promise<T>,
    opts?: { timeoutMs?: number; retryOnDeadlock?: number },
  ): Promise<T> {
    // Final review M5: a comparison, so NaN (or anything below 1) is no retry rather than a loop that never ends.
    const retries = (opts?.retryOnDeadlock ?? 0) >= 1 ? MAX_DEADLOCK_RETRIES : 0;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.transactionOnce(partial, fn, opts?.timeoutMs ?? DEFAULT_TX_TIMEOUT_MS);
      } catch (error) {
        if (attempt >= retries || !isDeadlock(error)) throw error;
        // Ids only; the error itself surfaces if the second run fails too.
        this.logger.warn(`tenant transaction deadlock, retrying once company=${partial.companyId} requestId=${partial.requestId ?? 'none'}`);
      }
    }
  }

  /** One tenant transaction: `runInTenant` without the retry. */
  private transactionOnce<T>(partial: Omit<TenantContext, 'db'>, fn: (db: TenantDb) => Promise<T>, timeoutMs: number): Promise<T> {
    // Extend first, then open the transaction on the extended client, so every
    // model call made through `tx` carries the tenancy rewrite.
    const scoped = applyTenantExtension(this.raw, partial.companyId);
    return scoped.$transaction(
      async (tx) => {
        // One round trip. All four are transaction-local (is_local = true): they end with the transaction and never
        // leak to the next one on this pooled connection. statement_timeout is the transaction's own (M13-a); the
        // TimeZone makes every ledger write's DEFAULT CURRENT_TIMESTAMP and now() UTC, whatever the session's
        // default (C2, D-119; withUtcSession covers the work outside a transaction).
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${partial.companyId}, true), set_config('statement_timeout', ${statementTimeoutFor(timeoutMs)}, true), set_config('lock_timeout', ${lockTimeoutFor(timeoutMs)}, true), set_config('TimeZone', 'UTC', true)`;
        const db = tx as TenantDb;
        return tenantStorage.run({ ...partial, db }, () => fn(db));
      },
      { maxWait: 5_000, timeout: timeoutMs },
    );
  }
}
