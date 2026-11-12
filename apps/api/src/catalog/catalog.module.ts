import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller';
import { CategoriesService } from './categories.service';
import { ItemsService } from './items.service';

/** Exports ItemsService for the movement module, which needs to read items. */
@Module({
  controllers: [CatalogController],
  providers: [CategoriesService, ItemsService],
  exports: [ItemsService],
})
export class CatalogModule {}
