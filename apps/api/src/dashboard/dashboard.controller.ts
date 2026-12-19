import { Controller, Get, Query } from '@nestjs/common';
import { dashboardQuerySchema, Role, type DashboardQuery, type DashboardResponse } from '@raseed/shared';
import { Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { DashboardService } from './dashboard.service';

/** HANDOVER 8.3: company-wide figures, for MANAGEMENT and STORES_MANAGER only. The route takes an optional movers window (`from` and `to`, both or neither; M23 T9). */
@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  @Roles(Role.MANAGEMENT, Role.STORES_MANAGER)
  get(@Query(new ZodValidationPipe(dashboardQuerySchema)) query: DashboardQuery): Promise<DashboardResponse> {
    return this.dashboard.get(query);
  }
}
