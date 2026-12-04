import { Body, Controller, Get, Patch } from '@nestjs/common';
import { updateLocaleSchema, type UpdateLocaleInput } from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { SubscriptionService } from '../billing/subscription.service';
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
  async me(@CurrentUser('userId') userId: string) {
    // D-048: the subscription as it is now. This writes an expired trial or a lapsed period
    // through to the row first, and its effective status is what /me reports.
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
        company: {
          select: {
            id: true,
            name: true,
            defaultLocale: true,
            // The back-dating limit, so a date input can bound itself. A courtesy: the movement service still refuses (section 4).
            backdateLimitDays: true,
            // D-024: the zone the server counts days in, so the web card dates rows the way the API filters them.
            timezone: true,
            subscription: {
              select: { status: true, planId: true, trialEndsAt: true, periodEndsAt: true },
            },
          },
        },
      },
    });
    // Normally the write-through already updated the row read above; this covers a write that
    // lost its compare-and-set twice, so the response is never staler than the clock.
    if (current && me.company.subscription) me.company.subscription.status = current.status;
    return me;
  }

  @Patch('locale')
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
