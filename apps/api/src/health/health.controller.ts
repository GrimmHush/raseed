import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { PrismaService } from '../prisma/prisma.service';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @Get()
  async check(): Promise<{ status: 'ok'; db: 'up' }> {
    // Uses the unscoped client deliberately: SELECT 1 touches no tenant table,
    // so it needs no tenant context and must answer before login.
    await this.prisma.raw.$queryRaw`SELECT 1`;
    return { status: 'ok', db: 'up' };
  }
}
