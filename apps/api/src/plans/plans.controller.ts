import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  createPlanLineSchema,
  planProjectQuerySchema,
  Role,
  updatePlanLineSchema,
  type CreatePlanLineInput,
  type PlanProjectQuery,
  type UpdatePlanLineInput,
} from '@raseed/shared';
import { z } from 'zod';
import { AnyTenantRole, Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PlansService } from './plans.service';

const idParam = new ZodValidationPipe(z.string().uuid());
const projectQuery = new ZodValidationPipe(planProjectQuerySchema);

/** HANDOVER 7.6: the stores manager plans; every role reads, scoped in the service by the project asked for. */
@Controller('plans')
export class PlansController {
  constructor(private readonly plans: PlansService) {}

  @Get()
  @AnyTenantRole()
  list(@Query(projectQuery) query: PlanProjectQuery) {
    return this.plans.list(query.projectId);
  }

  @Get('vs-actual')
  @AnyTenantRole()
  vsActual(@Query(projectQuery) query: PlanProjectQuery) {
    return this.plans.vsActual(query.projectId);
  }

  @Post()
  @Roles(Role.STORES_MANAGER)
  create(@Body(new ZodValidationPipe(createPlanLineSchema)) body: CreatePlanLineInput) {
    return this.plans.create(body);
  }

  @Patch(':id')
  @Roles(Role.STORES_MANAGER)
  update(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(updatePlanLineSchema)) body: UpdatePlanLineInput) {
    return this.plans.update(id, body);
  }

  @Delete(':id')
  @Roles(Role.STORES_MANAGER)
  @HttpCode(204)
  remove(@Param('id', idParam) id: string) {
    return this.plans.remove(id);
  }
}
