import { Controller, Get, HttpCode, Module, Post } from '@nestjs/common';
import { Role } from '@raseed/shared';
import { AuditService } from '../../src/audit/audit.service';
import { Public } from '../../src/auth/decorators/public.decorator';
import { AnyTenantRole, Roles } from '../../src/auth/decorators/roles.decorator';
import { PrismaService } from '../../src/prisma/prisma.service';
import { currentTenant } from '../../src/tenancy/tenant-context';
import { RetryOnDeadlock } from '../../src/tenancy/transaction-timeout.decorator';

/** Observations a probe route leaves for the test to assert on. */
export const probeState = {
  auditRowsVisibleInsideTx: -1,
  /** One entry per run of the deadlock probe: its transaction id and its `tenantStorage` client (M18, D-171). */
  deadlockRuns: [] as { txid: string; db: unknown }[],
};

/**
 * Test-only routes, registered by createTestApp(extraImports) and never by
 * AppModule, so they cannot ship. They run through the real global guards,
 * Reflector and interceptor.
 */
@Controller('__probe')
export class ProbeController {
  constructor(
    private readonly audit: AuditService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('roles')
  @Roles(Role.MANAGEMENT, Role.STORES_MANAGER)
  restricted() {
    return { ok: true };
  }

  /** No @Roles and not @Public: what a forgotten decorator looks like. RolesGuard must refuse it (M14-h). */
  @Get('undeclared')
  undeclared() {
    return { ok: true };
  }

  /** A public route that fails unexpectedly, for the request-log check (security-headers e2e). */
  @Public()
  @Post('boom')
  boom() {
    throw new Error('probe: deliberate 500');
  }

  /** A 500 whose message carries a connection string, for the Sentry scrub check. */
  @Public()
  @Post('boom-with-secret')
  boomWithSecret() {
    throw new Error('could not connect to postgres://raseed_app:pw@host/db');
  }

  /** A 500 shaped like a Prisma validation error: its message prints the call with a name and a phone. */
  @Public()
  @Post('boom-prisma')
  boomPrisma() {
    class PrismaClientValidationError extends Error {
      override name = 'PrismaClientValidationError';
    }
    throw new PrismaClientValidationError(
      'Invalid `prisma.customer.create()` invocation: data: { name: "Wanjiru Kamau", phone: "+254712345678" }',
    );
  }

  /** Writes an audit row, proves it is visible in the transaction, then fails. */
  @Post('audit-then-throw')
  @AnyTenantRole()
  async auditThenThrow() {
    await this.audit.record({ action: 'PROBE_ROLLBACK', entity: 'Probe' });
    probeState.auditRowsVisibleInsideTx = await this.prisma.db.auditLog.count({
      where: { action: 'PROBE_ROLLBACK' },
    });
    throw new Error('probe: deliberate failure after the audit write');
  }

  /**
   * M18 (D-171): the `@RetryOnDeadlock()` mechanism. Records its run, takes the company lock, writes a PROBE_RETRY audit
   * row, then locks the caller's user row: a test that holds that row and then asks for the company row makes this run
   * the deadlock's victim after it has written. Unlike the lock-path cases (which park at their first audit INSERT), the
   * probe's audit row IS written by attempt 1 before it parks, so its count of one shows that write rolled back.
   * `deadlock-no-retry` is the same body without the flag.
   */
  @Post('deadlock-retry')
  @HttpCode(200)
  @AnyTenantRole()
  @RetryOnDeadlock()
  deadlockRetry() {
    return this.deadlockProbe();
  }

  @Post('deadlock-no-retry')
  @HttpCode(200)
  @AnyTenantRole()
  deadlockNoRetry() {
    return this.deadlockProbe();
  }

  private async deadlockProbe() {
    const { companyId, userId, db } = currentTenant();
    const [row] = await this.prisma.db.$queryRaw<{ txid: string }[]>`SELECT txid_current()::text AS txid`;
    probeState.deadlockRuns.push({ txid: row!.txid, db });
    await this.prisma.db.$queryRaw`SELECT "id" FROM "companies" WHERE "id" = ${companyId}::uuid FOR NO KEY UPDATE`;
    await this.audit.record({ action: 'PROBE_RETRY', entity: 'Probe' });
    await this.prisma.db.$queryRaw`SELECT "id" FROM "users" WHERE "id" = ${userId}::uuid FOR UPDATE`;
    return { runs: probeState.deadlockRuns.length };
  }
}

@Module({ controllers: [ProbeController] })
export class ProbeModule {}
