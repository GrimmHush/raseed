import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

/** The management dashboard (D-034). PrismaModule is global; nothing here writes. */
@Module({
  imports: [AlertsModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
