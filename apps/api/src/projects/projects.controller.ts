import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  createProjectSchema,
  Role,
  updateProjectSchema,
  type CreateProjectInput,
  type UpdateProjectInput,
} from '@raseed/shared';
import { z } from 'zod';
import { AnyTenantRole, Roles } from '../auth/decorators/roles.decorator';
import { AllowWhenReadOnly } from '../billing/subscription-access.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { RetryOnDeadlock } from '../tenancy/transaction-timeout.decorator';
import { ProjectsService } from './projects.service';

const idParam = new ZodValidationPipe(z.string().uuid());

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Post()
  @Roles(Role.MANAGEMENT)
  @RetryOnDeadlock()
  create(@Body(new ZodValidationPipe(createProjectSchema)) body: CreateProjectInput) {
    return this.projects.create(body);
  }

  /** Any role; the service scopes the result to the caller's reach. */
  @Get()
  @AnyTenantRole()
  list() {
    return this.projects.list();
  }

  @Get(':id')
  @AnyTenantRole()
  get(@Param('id', idParam) id: string) {
    return this.projects.get(id);
  }

  /** MANAGEMENT may change anything; STORES_MANAGER only the two settings (the service enforces the split). */
  @Patch(':id')
  @Roles(Role.MANAGEMENT, Role.STORES_MANAGER)
  @RetryOnDeadlock()
  update(
    @Param('id', idParam) id: string,
    @Body(new ZodValidationPipe(updateProjectSchema)) body: UpdateProjectInput,
  ) {
    return this.projects.update(id, body);
  }

  /**
   * D-049 exemption (I2, final M6 review): a READ_ONLY or CANCELLED company renewing on a smaller plan is
   * told to archive projects first (PLAN_DOWNGRADE_BLOCKED). Archiving only reduces usage and never
   * deletes data, so the read-only gate lets it through. Still MANAGEMENT only.
   */
  @Post(':id/archive')
  @Roles(Role.MANAGEMENT)
  @AllowWhenReadOnly()
  @HttpCode(201)
  @RetryOnDeadlock()
  archive(@Param('id', idParam) id: string) {
    return this.projects.archive(id);
  }
}
