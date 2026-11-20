import { Module } from '@nestjs/common';
import { EditRequestsModule } from '../edit-requests/edit-requests.module';
import { PlansModule } from '../plans/plans.module';
import { ProjectsModule } from '../projects/projects.module';
import { AlertsClock } from './alerts.clock';
import { AlertsController } from './alerts.controller';
import { AlertsService } from './alerts.service';

/** Derived alerts (D-027). PrismaModule is global; nothing here writes. */
@Module({
  imports: [ProjectsModule, PlansModule, EditRequestsModule],
  controllers: [AlertsController],
  providers: [AlertsService, AlertsClock],
  exports: [AlertsService],
})
export class AlertsModule {}
