import { Controller, Get } from '@nestjs/common';
import { Role, type DashboardResponse } from '@raseed/shared';
import { Roles } from '../auth/decorators/roles.decorator';
import { DashboardService } from './dashboard.service';

/** HANDOVER 8.3: company-wide figures, for MANAGEMENT and STORES_MANAGER only. The route takes no input. */
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @Roles(Role.MANAGEMENT, Role.STORES_MANAGER)
  get(): Promise<DashboardResponse> {
    return this.dashboard.get();
  }
}
