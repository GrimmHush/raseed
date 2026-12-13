import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { createProjectListEntrySchema, Role, type CreateProjectListEntryInput } from '@raseed/shared';
import { z } from 'zod';
import { AnyTenantRole, Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { ProjectListsService } from './project-lists.service';

const idParam = new ZodValidationPipe(z.string().uuid());

@Controller('projects/:projectId/lists')
export class ProjectListsController {
  constructor(private readonly lists: ProjectListsService) {}

  /** Every role; the service scopes it to the caller's project. */
  @Get()
  @AnyTenantRole()
  list(@Param('projectId', idParam) projectId: string) {
    return this.lists.list(projectId);
  }

  @Post()
  @Roles(Role.STORES_MANAGER)
  add(
    @Param('projectId', idParam) projectId: string,
    @Body(new ZodValidationPipe(createProjectListEntrySchema)) body: CreateProjectListEntryInput,
  ) {
    return this.lists.add(projectId, body);
  }

  @Delete(':id')
  @Roles(Role.STORES_MANAGER)
  @HttpCode(204)
  remove(@Param('projectId', idParam) projectId: string, @Param('id', idParam) id: string) {
    return this.lists.remove(projectId, id);
  }
}
