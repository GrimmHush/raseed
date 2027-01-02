import { Body, Controller, Get, HttpStatus, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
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

  /** D-246: an optional `clientCommandId` makes it idempotent. One sent again is answered 200 with the asset as it is now. */
  @Post()
  @Roles(Role.STORES_MANAGER)
  async create(@Body(new ZodValidationPipe(createAssetSchema)) body: CreateAssetInput, @Res({ passthrough: true }) res: Response) {
    const { replayed, result } = await this.assets.create(body);
    if (replayed) res.status(HttpStatus.OK);
    return result;
  }

  @Patch(':id')
  @Roles(Role.STORES_MANAGER)
  update(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(updateAssetSchema)) body: UpdateAssetInput) {
    return this.assets.update(id, body);
  }

  /** Idempotent as `create` is. */
  @Post(':id/assign')
  @Roles(Role.STORES_MANAGER)
  async assign(
    @Param('id', idParam) id: string,
    @Body(new ZodValidationPipe(assignAssetSchema)) body: AssignAssetInput,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { replayed, result } = await this.assets.assign(id, body);
    if (replayed) res.status(HttpStatus.OK);
    return result;
  }

  @Post('assignments/:id/return')
  @Roles(Role.STORES_MANAGER)
  returnAssignment(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(returnAssetSchema)) body: ReturnAssetInput) {
    return this.assets.returnAssignment(id, body);
  }
}
