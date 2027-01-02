import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { MovementsModule } from '../movements/movements.module';
import { ProjectsModule } from '../projects/projects.module';
import { PdfModule } from '../reports/pdf/pdf.module';
import { ValuationModule } from '../valuation/valuation.module';
import { StockCountsController } from './stock-counts.controller';
import { StockCountsService } from './stock-counts.service';

/** Stock counts (M38, D-243). AuditModule and PrismaModule are global. */
@Module({
  imports: [CatalogModule, MovementsModule, ProjectsModule, ValuationModule, PdfModule],
  controllers: [StockCountsController],
  providers: [StockCountsService],
})
export class StockCountsModule {}
