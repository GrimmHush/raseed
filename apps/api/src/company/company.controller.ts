import { Body, Controller, Get, HttpStatus, Patch, type ArgumentMetadata } from '@nestjs/common';
import { ERROR_CODES, Role, updateCompanySchema, type UpdateCompanyInput } from '@raseed/shared';
import { z } from 'zod';
import { AnyTenantRole, Roles } from '../auth/decorators/roles.decorator';
import { DomainException } from '../common/errors/domain.exception';
import { cleanText } from '../common/pipes/clean-text';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { RetryOnDeadlock } from '../tenancy/transaction-timeout.decorator';
import { CompanyService } from './company.service';

/**
 * `updateCompanySchema`, with one refusal given its own code: a timezone the runtime's zone
 * database does not know is INVALID_TIMEZONE, so the settings screen can say which field and
 * why. Every other failure stays VALIDATION_FAILED through the global filter.
 */
export class UpdateCompanyPipe extends ZodValidationPipe<UpdateCompanyInput> {
  constructor() {
    super(updateCompanySchema);
  }

  override transform(value: unknown, metadata?: ArgumentMetadata): UpdateCompanyInput {
    if (metadata && metadata.type === 'custom') return value as UpdateCompanyInput;
    const result = updateCompanySchema.safeParse(cleanText(value));
    if (result.success) return result.data;
    const unknownZone = result.error.issues.some((issue) => issue.path[0] === 'timezone' && issue.code === 'custom');
    if (unknownZone) {
      throw new DomainException(ERROR_CODES.INVALID_TIMEZONE, HttpStatus.UNPROCESSABLE_ENTITY, { field: 'timezone' });
    }
    throw result.error;
  }
}

const itemCodesSchema = z.object({ autoItemCodes: z.boolean() });

@Controller('company')
export class CompanyController {
  constructor(private readonly company: CompanyService) {}

  /** Every role: the day settings shape what each of them sees. */
  @Get()
  @AnyTenantRole()
  get() {
    return this.company.get();
  }

  /** Company settings are MANAGEMENT's (HANDOVER section 4). */
  @Patch()
  @Roles(Role.MANAGEMENT)
  @RetryOnDeadlock()
  update(@Body(new UpdateCompanyPipe()) body: UpdateCompanyInput) {
    return this.company.update(body);
  }

  /** M37 (D-235): the one setting that is the stores manager's too, who adds the items it gives codes to. */
  @Patch('item-codes')
  @Roles(Role.MANAGEMENT, Role.STORES_MANAGER)
  setItemCodes(@Body(new ZodValidationPipe(itemCodesSchema)) body: z.infer<typeof itemCodesSchema>) {
    return this.company.update({ autoItemCodes: body.autoItemCodes });
  }
}
