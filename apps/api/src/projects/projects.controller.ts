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
import { PaddleSubscriptionService } from '../billing/paddle-subscription.service';
import { AllowWhenReadOnly } from '../billing/subscription-access.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { RetryOnDeadlock } from '../tenancy/transaction-timeout.decorator';
import { ProjectsService } from './projects.service';

const idParam = new ZodValidationPipe(z.string().uuid());

@Controller('projects')
export class ProjectsController {
  constructor(
    private readonly projects: ProjectsService,
    private readonly card: PaddleSubscriptionService,
  ) {}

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
  async update(
    @Param('id', idParam) id: string,
    @Body(new ZodValidationPipe(updateProjectSchema)) body: UpdateProjectInput,
  ) {
    const project = await this.projects.update(id, body);
    return body.extraSeats === undefined ? project : this.card.afterLowering(project);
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
  async archive(@Param('id', idParam) id: string) {
    return this.card.afterLowering(await this.projects.archive(id));
  }

  /** D-238: an archived project back in use. Not allowed while read-only: unlike archiving, it adds usage. */
  @Post(':id/restore')
  @Roles(Role.MANAGEMENT)
  @HttpCode(201)
  @RetryOnDeadlock()
  restore(@Param('id', idParam) id: string) {
    return this.projects.restore(id);
  }
}
