import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  assignAssetSchema,
  createAssetSchema,
  pageQuerySchema,
  returnAssetSchema,
  Role,
  updateAssetSchema,
  type AssignAssetInput,
  type CreateAssetInput,
  type PageQuery,
  type ReturnAssetInput,
  type UpdateAssetInput,
} from '@raseed/shared';
import { z } from 'zod';
import { AnyTenantRole, Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { AssetsService } from './assets.service';

const idParam = new ZodValidationPipe(z.string().uuid());

/**
 * HANDOVER 7.7 and 4: only the stores manager writes; every role reads (D-028). What a STOREKEEPER or ACCOUNTANT
 * reads is scoped to their home project's assignments in the service (O4, D-107).
 */
@Controller('assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  /** M15 Task 13 (C12, D-129): `?limit=` or `?cursor=` asks for `{ assets, nextCursor }`, newest first; neither, the bare array. */
  @Get()
  @AnyTenantRole()
  list(@Query(new ZodValidationPipe(pageQuerySchema)) query: PageQuery) {
    return this.assets.list(query);
  }

  @Get(':id')
  @AnyTenantRole()
  get(@Param('id', idParam) id: string) {
    return this.assets.get(id);
  }

  @Post()
  @Roles(Role.STORES_MANAGER)
  create(@Body(new ZodValidationPipe(createAssetSchema)) body: CreateAssetInput) {
    return this.assets.create(body);
  }

  @Patch(':id')
  @Roles(Role.STORES_MANAGER)
  update(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(updateAssetSchema)) body: UpdateAssetInput) {
    return this.assets.update(id, body);
  }

  @Post(':id/assign')
  @Roles(Role.STORES_MANAGER)
  assign(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(assignAssetSchema)) body: AssignAssetInput) {
    return this.assets.assign(id, body);
  }

  @Post('assignments/:id/return')
  @Roles(Role.STORES_MANAGER)
  returnAssignment(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(returnAssetSchema)) body: ReturnAssetInput) {
    return this.assets.returnAssignment(id, body);
  }
}
