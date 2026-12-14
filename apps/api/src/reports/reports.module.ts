import { AssetsModule } from '../assets/assets.module';
import { Module } from '@nestjs/common';
import { PlansModule } from '../plans/plans.module';
import { ProjectsModule } from '../projects/projects.module';
import { PdfModule } from './pdf/pdf.module';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/** Reports (D-030..D-032). PrismaModule is global; the only write is the export audit row (O7, D-130). */
@Module({
  imports: [ProjectsModule, PlansModule, PdfModule, AssetsModule],
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
