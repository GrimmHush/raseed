import { Body, Controller, Get, HttpCode, HttpStatus, Patch, Post, type ArgumentMetadata } from '@nestjs/common';
import { ERROR_CODES, Role, termsAcceptanceSchema, updateCompanySchema, type LegalStatus, type TermsAcceptanceInput, type UpdateCompanyInput } from '@raseed/shared';
import { AnyTenantRole, Roles } from '../auth/decorators/roles.decorator';
import { AllowWhenReadOnly } from '../billing/subscription-access.decorators';
import { DomainException } from '../common/errors/domain.exception';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { LegalService } from '../legal/legal.service';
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
    const result = updateCompanySchema.safeParse(value);
    if (result.success) return result.data;
    const unknownZone = result.error.issues.some((issue) => issue.path[0] === 'timezone' && issue.code === 'custom');
    if (unknownZone) {
      throw new DomainException(ERROR_CODES.INVALID_TIMEZONE, HttpStatus.UNPROCESSABLE_ENTITY, { field: 'timezone' });
    }
    throw result.error;
  }
}

@Controller('company')
export class CompanyController {
  constructor(
    private readonly company: CompanyService,
    private readonly legal: LegalService,
  ) {}

  /** Every role: the day settings shape what each of them sees. */
  @Get()
  @AnyTenantRole()
  get() {
    return this.company.get();
  }

  /** Company settings are MANAGEMENT's (HANDOVER section 4). */
  @Patch()
  @Roles(Role.MANAGEMENT)
  update(@Body(new UpdateCompanyPipe()) body: UpdateCompanyInput) {
    return this.company.update(body);
  }

  /**
   * M17 (O2, M17-l): a manager accepts the current Terms and Privacy versions for the company, with the authority tick
   * and a typed capacity. `@AllowWhenReadOnly()`: a lapsed company's manager may still accept (it is a statement, not
   * company data), as it may pay or cancel. 409 TERMS_NOT_PUBLISHED while nothing is published.
   */
  @Post('terms-acceptance')
  @HttpCode(200)
  @Roles(Role.MANAGEMENT)
  @AllowWhenReadOnly()
  acceptTerms(@Body(new ZodValidationPipe(termsAcceptanceSchema)) body: TermsAcceptanceInput): Promise<LegalStatus> {
    return this.legal.accept(body);
  }
}
