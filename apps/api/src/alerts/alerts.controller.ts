import { Controller, Get } from '@nestjs/common';
import { AnyTenantRole } from '../auth/decorators/roles.decorator';
import { AlertsService } from './alerts.service';

/** HANDOVER 7.8: every role reads its alerts, scoped in the service to the caller's projects. The route takes no input. */
@Controller('alerts')
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get()
  @AnyTenantRole()
  list() {
    return this.alerts.list();
  }
}
