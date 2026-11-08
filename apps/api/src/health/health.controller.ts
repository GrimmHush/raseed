import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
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
}
