import { Body, Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  mfaDisableSchema,
  mfaEnrollConfirmSchema,
  mfaRecoveryCodesSchema,
  type MfaDisableInput,
  type MfaDisableResult,
  type MfaEnrollConfirmInput,
  type MfaEnrollStartResult,
  type MfaRecoveryCodesInput,
  type MfaRecoveryCodesResult,
} from '@raseed/shared';
import { LOGIN_THROTTLER, skipAllBut } from '../auth/auth.throttle';
import { AnyTenantRole } from '../auth/decorators/roles.decorator';
import { MfaService, type MfaRequestContext } from '../auth/mfa.service';
import { AllowWhenReadOnly } from '../billing/subscription-access.decorators';
import { DomainException } from '../common/errors/domain.exception';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { TenantSessionCheck } from '../tenancy/tenant-session-check';
import { ManualTenantTransaction } from '../tenancy/transaction-timeout.decorator';

/**
 * M14 (O1, Ruling M14-g, D-110): the signed-in user's own two-step sign-in. Every tenant role; optional.
 *
 * - @AllowWhenReadOnly: a personal credential, not company data (as change-password and the verification email).
 * - NOT @AllowWhenPasswordChangeRequired: outside the password gate's four routes, so a user still on a temporary
 *   password changes it first (403 PASSWORD_CHANGE_REQUIRED).
 * - @ManualTenantTransaction: MfaService checks the session and writes in its own transaction, so a refused code can
 *   roll back and still be audited.
 * - The login throttler (per IP), on top of the per-account budget every code-checking route spends (R10).
 */
@Controller('me/mfa')
@AnyTenantRole()
@AllowWhenReadOnly()
@ManualTenantTransaction()
@UseGuards(ThrottlerGuard)
@SkipThrottle(skipAllBut(LOGIN_THROTTLER))
export class MeMfaController {
  constructor(private readonly mfa: MfaService) {}

  /** 200 `{secret, otpauthUri}`; 409 MFA_ALREADY_ENROLLED. No body. */
  @Post('enroll/start')
  @HttpCode(200)
  async enrollStart(@Req() req: Request): Promise<MfaEnrollStartResult> {
    const [auth, context] = requestContext(req);
    return this.mfa.enrollStart(auth, context);
  }

  /** Body `{currentPassword, code}`. 200 `{recoveryCodes}` (ten, shown once); 401 WRONG_CURRENT_PASSWORD / MFA_INVALID_CODE; 409 MFA_NOT_ENROLLED / MFA_ALREADY_ENROLLED. */
  @Post('enroll/confirm')
  @HttpCode(200)
  async enrollConfirm(
    @Body(new ZodValidationPipe(mfaEnrollConfirmSchema)) body: MfaEnrollConfirmInput,
    @Req() req: Request,
  ): Promise<MfaRecoveryCodesResult> {
    const [auth, context] = requestContext(req);
    return this.mfa.enrollConfirm(auth, context, body);
  }

  /** 200 `{}`; 401 WRONG_CURRENT_PASSWORD / MFA_INVALID_CODE; 409 MFA_NOT_ENROLLED. */
  @Post('disable')
  @HttpCode(200)
  async disable(@Body(new ZodValidationPipe(mfaDisableSchema)) body: MfaDisableInput, @Req() req: Request): Promise<MfaDisableResult> {
    const [auth, context] = requestContext(req);
    await this.mfa.disable(auth, context, body);
    return {};
  }

  /** 200 `{recoveryCodes}` (ten new ones; every earlier one is void); 401 MFA_INVALID_CODE; 409 MFA_NOT_ENROLLED. */
  @Post('recovery-codes')
  @HttpCode(200)
  async regenerate(
    @Body(new ZodValidationPipe(mfaRecoveryCodesSchema)) body: MfaRecoveryCodesInput,
    @Req() req: Request,
  ): Promise<MfaRecoveryCodesResult> {
    const [auth, context] = requestContext(req);
    return this.mfa.regenerateRecoveryCodes(auth, context, body);
  }
}

function requestContext(req: Request): [NonNullable<Request['auth']>, MfaRequestContext] {
  const auth = req.auth;
  if (!auth) throw DomainException.unauthenticated();
  return [auth, { ...TenantSessionCheck.contextFor(req, auth), userAgent: req.header('user-agent') }];
}
