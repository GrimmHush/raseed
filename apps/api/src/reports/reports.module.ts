import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import { ProjectsModule } from '../projects/projects.module';
import { ReportLimits } from './report-limits';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/** Reports (D-030..D-032). PrismaModule is global; nothing here writes. */
@Module({
  imports: [ProjectsModule, PlansModule],
  controllers: [ReportsController],
  providers: [ReportsService, ReportLimits],
  exports: [ReportsService],
})
export class ReportsModule {}
