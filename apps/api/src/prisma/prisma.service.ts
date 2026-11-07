import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { getEnv } from '../config/env';
import { currentTenant, tenantStorage, type TenantContext } from '../tenancy/tenant-context';
import { applyTenantExtension, type TenantDb } from '../tenancy/tenant.extension';

@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  /** Unscoped app-role client. RLS still applies, so it sees nothing tenant-scoped outside a context. */
  readonly raw: PrismaClient;

  /**
   * CROSS-TENANT. The one object in the codebase that can see across tenants.
   *
   * Pre-authentication client (raseed_auth). Reaches companies/subscriptions/users
   * only, via the auth_bootstrap policies -- see D-003. It runs with no tenant
   * context, so neither the extension nor a scoped RLS setting constrains it.
   * AuthService (Task 7) is the sole legitimate consumer, for exactly two
   * pre-authentication operations; nothing else may touch it.
   */
  readonly auth: PrismaClient;

  constructor() {
    const env = getEnv();
    this.raw = new PrismaClient({ datasourceUrl: env.DATABASE_URL });
    this.auth = new PrismaClient({ datasourceUrl: env.AUTH_DATABASE_URL });
  }

  async onModuleInit(): Promise<void> {
    await Promise.all([this.raw.$connect(), this.auth.$connect()]);
    await this.assertCannotBypassRls();
  }

  /**
   * Refuses to start when the request-serving connection can bypass Row Level
   * Security. A DATABASE_URL pointing at a privileged role is a silent
   * security downgrade -- the app behaves perfectly while tenants see each
   * other -- so this is the one place it must fail loudly.
   *
   * Not attribute-based: inherited BYPASSRLS does not show up in
   * pg_roles.rolbypassrls for the member role. So it checks role membership
   * and also what the connection can actually read. Fail-closed: any error in the check itself aborts boot.
   * Deliberately has no override environment variable -- an escape hatch here
   * becomes the production configuration the first time it blocks a deploy.
   */
  private async assertCannotBypassRls(): Promise<void> {
    try {
      const su = await this.raw.$queryRaw<{ is_superuser: string }[]>`
        SELECT current_setting('is_superuser') AS is_superuser`;
      // Fail-closed: anything other than an explicit 'off' is treated as unsafe.
      if (su[0]?.is_superuser !== 'off') throw new Error('connection is a superuser or its status is unknown');

      // Membership-aware catalog check. pg_roles.rolbypassrls on the member row
      // misses inherited BYPASSRLS, but pg_has_role(..., 'MEMBER') is true for
      // the role itself and every role it belongs to (inherit or not). This is
      // what catches a bypass role on an EMPTY database, where the row count
      // below is vacuously zero (a fresh deploy).
      const via = await this.raw.$queryRaw<{ bypass: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM pg_roles r
          WHERE r.rolbypassrls AND pg_has_role(current_user, r.oid, 'MEMBER')
        ) AS bypass`;
      if (via[0]?.bypass !== false) throw new Error('connection holds, or belongs to a role holding, BYPASSRLS');

      // Behavioural check: with no tenant context set, a correctly-constrained
      // role sees nothing, whatever the catalog says.
      // Only an explicit zero passes; a missing row or any other count aborts.
      const seen = await this.raw.$queryRaw<{ visible: bigint }[]>`
        SELECT count(*) AS visible FROM companies`;
      if (seen[0]?.visible !== 0n) {
        throw new Error(`${String(seen[0]?.visible)} rows visible with no tenant context`);
      }
    } catch (error) {
      throw new Error(
        `DATABASE_URL must point at a role that cannot bypass Row Level Security. ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([this.raw.$disconnect(), this.auth.$disconnect()]);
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
   */
  async runInTenant<T>(
    partial: Omit<TenantContext, 'db'>,
    fn: (db: TenantDb) => Promise<T>,
  ): Promise<T> {
    // Extend first, then open the transaction on the extended client, so every
    // model call made through `tx` carries the tenancy rewrite.
    const scoped = applyTenantExtension(this.raw, partial.companyId);
    return scoped.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_company_id', ${partial.companyId}, true)`;
      const db = tx as TenantDb;
      return tenantStorage.run({ ...partial, db }, () => fn(db));
    });
  }
}
