import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import {
  createEditRequestSchema,
  decideEditRequestSchema,
  editRequestListQuerySchema,
  Role,
  type CreateEditRequestInput,
  type DecideEditRequestInput,
  type EditRequestListQuery,
} from '@raseed/shared';
import { z } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { EditRequestsService } from './edit-requests.service';

const idParam = new ZodValidationPipe(z.string().uuid());
const decideBody = new ZodValidationPipe(decideEditRequestSchema);

/** HANDOVER section 7.4: the storekeeper asks, the stores manager decides. */
@Controller('edit-requests')
export class EditRequestsController {
  constructor(private readonly requests: EditRequestsService) {}

  @Post()
  @Roles(Role.STOREKEEPER)
  create(@Body(new ZodValidationPipe(createEditRequestSchema)) body: CreateEditRequestInput) {
    return this.requests.create(body);
  }

  @Get()
  @Roles(Role.STORES_MANAGER, Role.STOREKEEPER)
  list(@Query(new ZodValidationPipe(editRequestListQuerySchema)) query: EditRequestListQuery) {
    return this.requests.list(query);
  }

  /** Declared before any `:id` route so the literal is never read as an id. */
  @Get('pending-count')
  @Roles(Role.STORES_MANAGER)
  pendingCount() {
    return this.requests.pendingCount();
  }

  @Post(':id/approve')
  @Roles(Role.STORES_MANAGER)
  approve(@Param('id', idParam) id: string, @Body(decideBody) body: DecideEditRequestInput) {
    return this.requests.approve(id, body);
  }

  @Post(':id/reject')
  @Roles(Role.STORES_MANAGER)
  reject(@Param('id', idParam) id: string, @Body(decideBody) body: DecideEditRequestInput) {
    return this.requests.reject(id, body);
  }

  @Post(':id/cancel')
  @Roles(Role.STOREKEEPER)
  cancel(@Param('id', idParam) id: string) {
    return this.requests.cancel(id);
  }
}
