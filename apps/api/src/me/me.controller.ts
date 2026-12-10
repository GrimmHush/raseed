import { Body, Controller, Get, Patch } from '@nestjs/common';
import { subscriptionWritable, updateLocaleSchema, type MeSubscription, type UpdateLocaleInput } from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { AllowWhenPasswordChangeRequired } from '../auth/decorators/allow-when-password-change-required.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AllowWhenReadOnly } from '../billing/subscription-access.decorators';
import { SubscriptionService, type CurrentSubscription } from '../billing/subscription.service';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.service';

@Controller('me')
export class MeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  /** What the dashboard loads on boot: identity, company and entitlement summary. */
  @Get()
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
    return { ...me, company: { ...me.company, subscription: current ? meSubscription(current) : null } };
  }

  /** D-049: a personal display setting, not company data, so a read-only company may change it. */
  @Patch('locale')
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
