import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  createCategorySchema,
  createItemSchema,
  itemQuerySchema,
  Role,
  updateCategorySchema,
  updateItemSchema,
  type CreateCategoryInput,
  type CreateItemInput,
  type ItemQuery,
  type UpdateCategoryInput,
  type UpdateItemInput,
} from '@raseed/shared';
import { z } from 'zod';
import { AnyTenantRole, Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { CategoriesService } from './categories.service';
import { ItemsService } from './items.service';

const idParam = new ZodValidationPipe(z.string().uuid());

/**
 * Reads are open to every authenticated role (the movement screen needs the picker). Every write is
 * STORES_MANAGER only (HANDOVER sections 4 and 7.1: "one person controls the codes"). There is no
 * delete route: items with movements are deactivated, never deleted.
 */
@Controller('catalog')
export class CatalogController {
  constructor(
    private readonly categories: CategoriesService,
    private readonly items: ItemsService,
  ) {}

  @Get('categories')
  @AnyTenantRole()
  listCategories() {
    return this.categories.list();
  }

  @Post('categories')
  @Roles(Role.STORES_MANAGER)
  createCategory(@Body(new ZodValidationPipe(createCategorySchema)) body: CreateCategoryInput) {
    return this.categories.create(body);
  }

  @Patch('categories/:id')
  @Roles(Role.STORES_MANAGER)
  updateCategory(
    @Param('id', idParam) id: string,
    @Body(new ZodValidationPipe(updateCategorySchema)) body: UpdateCategoryInput,
  ) {
    return this.categories.update(id, body);
  }

  @Get('items')
  @AnyTenantRole()
  listItems(@Query(new ZodValidationPipe(itemQuerySchema)) query: ItemQuery) {
    return this.items.list(query);
  }

  @Get('items/:id')
  @AnyTenantRole()
  getItem(@Param('id', idParam) id: string) {
    return this.items.detail(id);
  }

  @Post('items')
  @Roles(Role.STORES_MANAGER)
  createItem(@Body(new ZodValidationPipe(createItemSchema)) body: CreateItemInput) {
    return this.items.create(body);
  }

  @Patch('items/:id')
  @Roles(Role.STORES_MANAGER)
  updateItem(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(updateItemSchema)) body: UpdateItemInput) {
    return this.items.update(id, body);
  }
}
