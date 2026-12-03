import { Module } from '@nestjs/common';
import { AssetsModule } from '../assets/assets.module';
import { CatalogModule } from '../catalog/catalog.module';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module';
import { PlansModule } from '../plans/plans.module';
import { ProjectListsModule } from '../project-lists/project-lists.module';
import { ProjectsModule } from '../projects/projects.module';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';
import { AssetsImportPipeline } from './pipeline/assets.pipeline';
import { ItemsImportPipeline } from './pipeline/items.pipeline';
import { PlanLinesImportPipeline } from './pipeline/plan-lines.pipeline';
import { ImportPipelineRegistry } from './pipeline/registry';

/**
 * D-039. Each pipeline registers itself with ImportPipelineRegistry on module init (D-041: ITEMS,
 * ASSETS, PLAN_LINES here; Task 4 adds OPENING_BALANCES and MOVEMENTS).
 */
@Module({
  imports: [ProjectsModule, CustomFieldsModule, CatalogModule, AssetsModule, PlansModule, ProjectListsModule],
  controllers: [ImportsController],
  providers: [ImportsService, ImportPipelineRegistry, ItemsImportPipeline, AssetsImportPipeline, PlanLinesImportPipeline],
  exports: [ImportPipelineRegistry],
})
export class ImportsModule {}
