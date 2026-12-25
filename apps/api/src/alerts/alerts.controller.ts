import { Controller, Get, Query } from '@nestjs/common';
import { alertsQuerySchema, type AlertsQuery } from '@raseed/shared';
import { AnyTenantRole } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { AlertsService } from './alerts.service';

/** HANDOVER 7.8: every role reads its alerts, scoped in the service to the caller's projects. `only=counts` leaves the list empty (D-210). */
@Controller('alerts')
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get()
  @AnyTenantRole()
  async list(@Query(new ZodValidationPipe(alertsQuerySchema)) { only }: AlertsQuery) {
    const { alerts, counts, urgent } = await this.alerts.list();
    return { alerts: only === 'counts' ? [] : alerts, counts, urgent };
  }
}
