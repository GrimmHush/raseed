import { Body, Controller, Get, HttpCode, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { updateLocaleSchema, type ResendVerificationResult, type UpdateLocaleInput } from '@raseed/shared';
import { AuthService } from '../auth/auth.service';
import { AllowWhenPasswordChangeRequired } from '../auth/decorators/allow-when-password-change-required.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AnyTenantRole } from '../auth/decorators/roles.decorator';
import { AllowWhenReadOnly } from '../billing/subscription-access.decorators';
import { DomainException } from '../common/errors/domain.exception';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { TenantSessionCheck } from '../tenancy/tenant-session-check';
import { ManualTenantTransaction } from '../tenancy/transaction-timeout.decorator';
import { MeService } from './me.service';

@Controller('me')
export class MeController {
  constructor(
    private readonly meService: MeService,
    private readonly auth: AuthService,
  ) {}

  /** What the dashboard loads on boot: identity, company and entitlement summary (`MeService.me`). */
  @Get()
  @AnyTenantRole()
  // M8 Task 9: the app boots on /me, so a user who must change a temporary password still reads it.
  @AllowWhenPasswordChangeRequired()
  me(@CurrentUser('userId') userId: string) {
    return this.meService.me(userId);
  }

  /**
   * M11 Task 4 (gap 9): resends the email-verification link to the signed-in user's current email, replacing every
   * earlier unspent link. 202 {}; 409 EMAIL_NOT_SET (no email), 409 ALREADY_VERIFIED, 429 RATE_LIMITED past 3 an
   * hour per user. Every role.
   *
   * - @AllowWhenReadOnly: a lapsed signup owner's way back to the 7-day trial (Ruling M11-a), and a personal
   *   credential rather than company data, as change-password.
   * - @ManualTenantTransaction: the service checks the session and writes the link in one transaction, then sends
   *   after the commit, as change-password does.
   */
  @Post('verification-email')
  @AnyTenantRole()
  @HttpCode(202)
  @AllowWhenReadOnly()
  @ManualTenantTransaction()
  async resendVerification(@Req() req: Request): Promise<ResendVerificationResult> {
    const auth = req.auth;
    if (!auth) throw DomainException.unauthenticated();
    await this.auth.resendVerification(auth, TenantSessionCheck.contextFor(req, auth));
    return {};
  }

  /** D-049: a personal display setting, not company data, so a read-only company may change it. */
  @Patch('locale')
  @AnyTenantRole()
  @AllowWhenReadOnly()
  // M8 Task 9: the change-password screen has a language switch.
  @AllowWhenPasswordChangeRequired()
  // The pipe sits on the param. ZodValidationPipe skips only `custom` params, so
  // a method-level @UsePipes would be safe here too, but it would also validate any
  // @Query/@Param against the body schema; the per-param form avoids that.
  setLocale(
    @CurrentUser('userId') userId: string,
    @Body(new ZodValidationPipe(updateLocaleSchema)) body: UpdateLocaleInput,
  ) {
    return this.meService.setLocale(userId, body.locale);
  }
}
