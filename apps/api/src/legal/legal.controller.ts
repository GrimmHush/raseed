import { Controller, Get } from '@nestjs/common';
import type { LegalStatus } from '@raseed/shared';
import { AnyTenantRole } from '../auth/decorators/roles.decorator';
import { LegalService } from './legal.service';

/**
 * M17 (O2): the terms status every signed-in user's app reads. The banner and the blocking dialog are for managers
 * (the web decides who sees them); the other roles read it so the app knows nothing is asked of them.
 */
@Controller('legal')
export class LegalController {
  constructor(private readonly legal: LegalService) {}

  @Get('status')
  @AnyTenantRole()
  status(): Promise<LegalStatus> {
    return this.legal.status();
  }
}
