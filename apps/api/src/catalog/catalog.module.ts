import { Module } from '@nestjs/common';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module';
import { ProjectsModule } from '../projects/projects.module';
import { CatalogController } from './catalog.controller';
import { CategoriesService } from './categories.service';
import { ItemsService } from './items.service';

/** Exports ItemsService for the movement module, which needs to read items, and both services for the imports (D-041). */
@Module({
  imports: [CustomFieldsModule, ProjectsModule],
  controllers: [CatalogController],
  providers: [CategoriesService, ItemsService],
  exports: [ItemsService, CategoriesService],
})
export class CatalogModule {}
