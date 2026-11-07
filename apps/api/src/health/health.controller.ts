import { Controller, Get } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';

@Controller('health')
export class HealthController {
  // No PrismaService dependency: that module arrives in Task 6, which extends
  // this handler with the db probe. Task 5 has to boot on its own.
  @Public()
  @Get()
  check(): { status: 'ok' } {
    return { status: 'ok' };
  }
}
