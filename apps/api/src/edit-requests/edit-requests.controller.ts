import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  createEditRequestSchema,
  decideEditRequestSchema,
  editRequestListQuerySchema,
  editRequestsSeenSchema,
  Role,
  type CreateEditRequestInput,
  type DecideEditRequestInput,
  type EditRequestListQuery,
  type EditRequestsSeenInput,
} from '@raseed/shared';
import { z } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator';
import { AllowWhenReadOnly } from '../billing/subscription-access.decorators';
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

  /** The storekeeper's screen showed these answers. `@AllowWhenReadOnly()`: a personal UI record (D-049, as `/legal/banner-seen`). */
  @Post('seen')
  @HttpCode(204)
  @Roles(Role.STOREKEEPER)
  @AllowWhenReadOnly()
  async seen(@Body(new ZodValidationPipe(editRequestsSeenSchema)) body: EditRequestsSeenInput): Promise<void> {
    await this.requests.markSeen(body.ids);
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
