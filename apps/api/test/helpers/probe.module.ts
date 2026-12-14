import { Controller, Get, Module, Post } from '@nestjs/common';
import { Role } from '@raseed/shared';
import { AuditService } from '../../src/audit/audit.service';
import { Public } from '../../src/auth/decorators/public.decorator';
import { AnyTenantRole, Roles } from '../../src/auth/decorators/roles.decorator';
import { PrismaService } from '../../src/prisma/prisma.service';

/** Observations a probe route leaves for the test to assert on. */
export const probeState = { auditRowsVisibleInsideTx: -1 };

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
}

@Module({ controllers: [ProbeController] })
export class ProbeModule {}
