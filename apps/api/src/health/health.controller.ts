import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/decorators/public.decorator';
import { SKIP_TENANT_THROTTLERS } from '../common/throttle/tenant-throttle';
import { getEnv } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';

export interface HealthResponse {
  status: 'ok';
  db: 'up';
  /**
   * The database NAME, never a URL, host or credential. Outside production only:
   * the browser e2e suite asks a server it did not start which database it is
   * on, so it can refuse to run against the dev database (e2e/assert-test-database.ts).
   */
  database?: string;
}

/** How long /health/ready waits for the database before answering 503. */
export const READINESS_DB_TIMEOUT_MS = 2000;

export interface LivenessResponse {
  status: 'ok';
}

export type ReadinessResponse = { status: 'ok'; db: 'up' } | { status: 'unavailable'; db: 'down' };

// M14-i (D-111): never rate limited; a platform probe must not be refused.
@SkipThrottle(SKIP_TENANT_THROTTLERS)
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  async check(): Promise<HealthResponse> {
    // Uses the unscoped client deliberately: this touches no tenant table, so it
    // needs no tenant context and must answer before login. One query in every
    // environment, so production runs the same SQL the tests do; only the
    // response field is gated.
    const [row] = await this.prisma.raw.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
    if (getEnv().NODE_ENV === 'production') return { status: 'ok', db: 'up' };
    return { status: 'ok', db: 'up', database: row?.name };
  }

  /** Liveness: the process is up and serving. Touches nothing else, so a database outage never restarts it. */
  @Public()
  @Get('live')
  live(): LivenessResponse {
    return { status: 'ok' };
  }

  /**
   * Readiness: can the process reach its database within READINESS_DB_TIMEOUT_MS. A failure is an expected
   * condition for a monitor, not a server error, so the 503 is set on the response directly instead of thrown:
   * AllExceptionsFilter would rewrite the body to an error code and log it at error level. The underlying
   * error is deliberately dropped (it may carry a connection string).
   */
  @Public()
  @Get('ready')
  async ready(@Res({ passthrough: true }) res: { status: (code: number) => unknown }): Promise<ReadinessResponse> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('readiness timeout')), READINESS_DB_TIMEOUT_MS);
    });
    try {
      await Promise.race([this.prisma.raw.$queryRaw`SELECT 1`, timeout]);
      return { status: 'ok', db: 'up' };
    } catch {
      res.status(HttpStatus.SERVICE_UNAVAILABLE);
      return { status: 'unavailable', db: 'down' };
    } finally {
      clearTimeout(timer);
    }
  }
}
