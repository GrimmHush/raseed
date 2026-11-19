import { Controller, Get, Query } from '@nestjs/common';
import { Role, auditListQuerySchema, type AuditListQuery } from '@raseed/shared';
import { Roles } from '../auth/decorators/roles.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { AuditService } from './audit.service';

/** MANAGEMENT only (D-023): the trail exposes users, settings and billing. */
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @Roles(Role.MANAGEMENT)
  list(@Query(new ZodValidationPipe(auditListQuerySchema)) query: AuditListQuery) {
    return this.audit.list(query);
  }
}
