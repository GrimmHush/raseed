import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module';
import { BillingModule } from '../billing/billing.module';
import { CatalogModule } from '../catalog/catalog.module';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module';
import { MovementsModule } from '../movements/movements.module';
import { PlansModule } from '../plans/plans.module';
import { ProjectListsModule } from '../project-lists/project-lists.module';
import { ProjectsModule } from '../projects/projects.module';
import { ValuationModule } from '../valuation/valuation.module';
import { ImportsController } from './imports.controller';
import { ImportUndoService } from './import-undo.service';
import { ImportsService } from './imports.service';
import { AssetsImportPipeline } from './pipeline/assets.pipeline';
import { ItemsImportPipeline } from './pipeline/items.pipeline';
import { MovementsImportPipeline } from './pipeline/movements.pipeline';
import { OpeningBalancesImportPipeline } from './pipeline/opening-balances.pipeline';
import { PlanLinesImportPipeline } from './pipeline/plan-lines.pipeline';
import { ImportPipelineRegistry } from './pipeline/registry';

/**
 * D-039. Each pipeline registers itself with ImportPipelineRegistry on module init (D-041: one per
 * ImportKind).
 */
@Module({
  imports: [BillingModule, ProjectsModule, CustomFieldsModule, CatalogModule, AssetsModule, PlansModule, ProjectListsModule, MovementsModule, ValuationModule],
  controllers: [ImportsController],
  providers: [ImportsService, ImportUndoService, ImportPipelineRegistry, ItemsImportPipeline, AssetsImportPipeline, PlanLinesImportPipeline, MovementsImportPipeline, OpeningBalancesImportPipeline],
  exports: [ImportPipelineRegistry],
})
export class ImportsModule {}
