import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import type { ArgumentMetadata } from '@nestjs/common';
import {
  createUserSchema,
  ERROR_CODES,
  Role,
  updateUserSchema,
  type CreateUserInput,
  type UpdateUserInput,
} from '@raseed/shared';
import { z } from 'zod';
import { Roles } from '../auth/decorators/roles.decorator';
import { DomainException } from '../common/errors/domain.exception';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { UsersService } from './users.service';

const idParam = new ZodValidationPipe(z.string().uuid());
const projectQuery = new ZodValidationPipe(z.string().uuid().optional());

/**
 * A missing homeProjectId gets its own code (Q1: every seat belongs to a project) rather
 * than the generic VALIDATION_FAILED the schema alone would give.
 */
class CreateUserPipe extends ZodValidationPipe<CreateUserInput> {
  constructor() {
    super(createUserSchema);
  }

  override transform(value: unknown, metadata?: ArgumentMetadata): CreateUserInput {
    const home = (value as { homeProjectId?: unknown } | null)?.homeProjectId;
    if (home === undefined || home === null || home === '') {
      throw new DomainException(ERROR_CODES.HOME_PROJECT_REQUIRED, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    return super.transform(value, metadata);
  }
}

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Post()
  @Roles(Role.MANAGEMENT)
  create(@Body(new CreateUserPipe()) body: CreateUserInput) {
    return this.users.create(body);
  }

  /** STORES_MANAGER may read the list (section 4); only MANAGEMENT manages. */
  @Get()
  @Roles(Role.MANAGEMENT, Role.STORES_MANAGER)
  list(@Query('projectId', projectQuery) projectId?: string) {
    return this.users.list(projectId);
  }

  @Patch(':id')
  @Roles(Role.MANAGEMENT)
  update(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(updateUserSchema)) body: UpdateUserInput) {
    return this.users.update(id, body);
  }

  @Post(':id/deactivate')
  @Roles(Role.MANAGEMENT)
  @HttpCode(201)
  deactivate(@Param('id', idParam) id: string) {
    return this.users.deactivate(id);
  }

  /** M8 Task 9 (R8): a new temporary password, shown once; the user must change it at the next sign-in. */
  @Post(':id/reset-password')
  @Roles(Role.MANAGEMENT)
  @HttpCode(201)
  resetPassword(@Param('id', idParam) id: string) {
    return this.users.resetPassword(id);
  }

  @Post(':id/reactivate')
  @Roles(Role.MANAGEMENT)
  @HttpCode(201)
  reactivate(@Param('id', idParam) id: string) {
    return this.users.reactivate(id);
  }
}
