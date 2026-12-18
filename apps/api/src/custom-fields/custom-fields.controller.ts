import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import {
  createFieldDefinitionSchema,
  fieldDefinitionQuerySchema,
  Role,
  updateFieldDefinitionSchema,
  type CreateFieldDefinitionInput,
  type FieldDefinitionQuery,
  type UpdateFieldDefinitionInput,
} from '@raseed/shared';
import { z } from 'zod';
import { AnyTenantRole, Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { RetryOnDeadlock } from '../tenancy/transaction-timeout.decorator';
import { CustomFieldsService } from './custom-fields.service';

const idParam = new ZodValidationPipe(z.string().uuid());

/** D-035: every role reads the definitions (entry screens need them); only MANAGEMENT writes (Settings, 8.13). */
@Controller('custom-fields')
export class CustomFieldsController {
  constructor(private readonly fields: CustomFieldsService) {}

  @Get()
  @AnyTenantRole()
  list(@Query(new ZodValidationPipe(fieldDefinitionQuerySchema)) query: FieldDefinitionQuery) {
    return this.fields.list(query.entity);
  }

  @Post()
  @Roles(Role.MANAGEMENT)
  @RetryOnDeadlock()
  create(@Body(new ZodValidationPipe(createFieldDefinitionSchema)) body: CreateFieldDefinitionInput) {
    return this.fields.create(body);
  }

  @Patch(':id')
  @Roles(Role.MANAGEMENT)
  update(
    @Param('id', idParam) id: string,
    @Body(new ZodValidationPipe(updateFieldDefinitionSchema)) body: UpdateFieldDefinitionInput,
  ) {
    return this.fields.update(id, body);
  }
}
