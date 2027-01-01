import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module';
import { PlansModule } from '../plans/plans.module';
import { ProjectListsModule } from '../project-lists/project-lists.module';
import { ProjectsModule } from '../projects/projects.module';
import { PdfModule } from '../reports/pdf/pdf.module';
import { SyncLedgerModule } from '../sync/sync-ledger.module';
import { ValuationModule } from '../valuation/valuation.module';
import { ItemCardController } from './item-card.controller';
import { ItemCardService } from './item-card.service';
import { MovementListService } from './movement-list.service';
import { MovementsController } from './movements.controller';
import { CorrectionsService } from './corrections.service';
import { MovementsService } from './movements.service';

/** AuditModule and PrismaModule are global, so they are not imported here. */
@Module({
  imports: [CustomFieldsModule, ProjectsModule, ProjectListsModule, PlansModule, CatalogModule, ValuationModule, PdfModule, SyncLedgerModule],
  controllers: [MovementsController, ItemCardController],
  providers: [MovementsService, ItemCardService, MovementListService, CorrectionsService],
  exports: [CorrectionsService, MovementsService],
})
export class MovementsModule {}
