import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  createProjectSchema,
  Role,
  updateProjectSchema,
  type CreateProjectInput,
  type UpdateProjectInput,
} from '@raseed/shared';
import { z } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ProjectsService } from './projects.service';

const idParam = new ZodValidationPipe(z.string().uuid());

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Post()
  @Roles(Role.MANAGEMENT)
  create(@Body(new ZodValidationPipe(createProjectSchema)) body: CreateProjectInput) {
    return this.projects.create(body);
  }

  /** Any role; the service scopes the result to the caller's reach. */
  @Get()
  list() {
    return this.projects.list();
  }

  @Get(':id')
  get(@Param('id', idParam) id: string) {
    return this.projects.get(id);
  }

  /** MANAGEMENT may change anything; STORES_MANAGER only the two settings (the service enforces the split). */
  @Patch(':id')
  @Roles(Role.MANAGEMENT, Role.STORES_MANAGER)
  update(
    @Param('id', idParam) id: string,
    @Body(new ZodValidationPipe(updateProjectSchema)) body: UpdateProjectInput,
  ) {
    return this.projects.update(id, body);
  }

  @Post(':id/archive')
  @Roles(Role.MANAGEMENT)
  @HttpCode(201)
  archive(@Param('id', idParam) id: string) {
    return this.projects.archive(id);
  }
}
