import { Body, Controller, Get, HttpCode, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import {
  subscriptionWritable,
  updateLocaleSchema,
  type MeSubscription,
  type ResendVerificationResult,
  type UpdateLocaleInput,
} from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { AllowWhenPasswordChangeRequired } from '../auth/decorators/allow-when-password-change-required.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AnyTenantRole } from '../auth/decorators/roles.decorator';
import { AllowWhenReadOnly } from '../billing/subscription-access.decorators';
import { SubscriptionService, type CurrentSubscription } from '../billing/subscription.service';
import { DomainException } from '../common/errors/domain.exception';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';
import { TenantSessionCheck } from '../tenancy/tenant-session-check';
import { ManualTenantTransaction } from '../tenancy/transaction-timeout.decorator';

@Controller('me')
export class MeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly subscriptions: SubscriptionService,
    private readonly auth: AuthService,
  ) {}

  /** What the dashboard loads on boot: identity, company and entitlement summary. */
  @Get()
  @AnyTenantRole()
  // M8 Task 9: the app boots on /me, so a user who must change a temporary password still reads it.
  @AllowWhenPasswordChangeRequired()
  async me(@CurrentUser('userId') userId: string) {
    // D-048: the subscription as it is now. This writes an expired trial or a lapsed period
    // through to the row first; the resolved view, not the stored row, is what /me reports (D-049).
    const current = await this.subscriptions.current();
    // passwordHash and sessionVersion are absent from the select, so they
    // cannot leak through this endpoint.
    const me = await this.prisma.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        role: true,
        locale: true,
        homeProjectId: true,
        // M8 Task 9: the web routes to the change-password screen while this is true.
        mustChangePassword: true,
        // M11 Task 4: reported as `emailVerified`, never as the instant.
        emailVerifiedAt: true,
        // M14 (D-110): reported as `mfaEnrolled`; the secret and the codes stay in user_mfa.
        mfaEnabled: true,
        company: {
          select: {
            id: true,
            name: true,
            defaultLocale: true,
            // The back-dating limit, so a date input can bound itself. A courtesy: the movement service still refuses (section 4).
            backdateLimitDays: true,
            // D-024: the zone the server counts days in, so the web card dates rows the way the API filters them.
            timezone: true,
            // M8 R7: the label amounts carry; billing stays KES.
            currency: true,
          },
        },
      },
    });
    const { emailVerifiedAt, mfaEnabled, ...user } = me;
    // Controller Ruling R3: the banner's key, from the resolved subscription /me reports.
    const trialVerification = await this.auth.trialVerification(this.prisma.db, userId, current);
    return {
      ...user,
      emailVerified: emailVerifiedAt !== null,
      mfaEnrolled: mfaEnabled,
      trialVerification,
      company: { ...me.company, subscription: current ? meSubscription(current) : null },
    };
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
  async setLocale(
    @CurrentUser('userId') userId: string,
    @Body(new ZodValidationPipe(updateLocaleSchema)) body: UpdateLocaleInput,
  ) {
    const before = await this.prisma.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { locale: true },
    });
    const after = await this.prisma.db.user.update({
      where: { id: userId },
      data: { locale: body.locale },
      select: { id: true, locale: true },
    });
    await this.audit.record({
      action: 'USER_LOCALE_CHANGED',
      entity: 'User',
      entityId: userId,
      before,
      after: { locale: after.locale },
    });
    return after;
  }
}

/** Exactly the `meSubscriptionSchema` keys (D-049): the row's id, cancellation and export state stay server-side. */
function meSubscription(c: CurrentSubscription): Omit<MeSubscription, 'trialEndsAt' | 'periodEndsAt' | 'graceEndsAt'> & {
  trialEndsAt: Date | null;
  periodEndsAt: Date | null;
  graceEndsAt: Date | null;
} {
  return {
    status: c.status,
    planId: c.planId as MeSubscription['planId'],
    interval: c.interval,
    trialEndsAt: c.trialEndsAt,
    periodEndsAt: c.periodEndsAt,
    graceEndsAt: c.graceEndsAt,
    daysLeft: c.daysLeft,
    writable: subscriptionWritable(c.status),
  };
}
