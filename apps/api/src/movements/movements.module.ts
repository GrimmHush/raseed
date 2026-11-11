import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { ProjectsModule } from '../projects/projects.module';
import { ValuationModule } from '../valuation/valuation.module';
import { MovementsController } from './movements.controller';
import { MovementsService } from './movements.service';

/** AuditModule and PrismaModule are global, so they are not imported here. */
@Module({
  imports: [ProjectsModule, CatalogModule, ValuationModule],
  controllers: [MovementsController],
  providers: [MovementsService],
})
export class MovementsModule {}
