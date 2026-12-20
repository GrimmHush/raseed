import { Injectable } from '@nestjs/common';
import { subscriptionWritable, type MeSubscription, type UpdateLocaleInput } from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { SubscriptionService, type CurrentSubscription } from '../billing/subscription.service';
import { Clock } from '../common/clock';
import { getEnv } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { maintenanceNotice } from './maintenance';

/**
 * The signed-in user's own reads and settings behind `GET /me` and `PATCH /me/locale`. Moved out of `MeController`
 * in M18 T5 (D-169), so no controller holds a Prisma client. Every method runs in the request's tenant transaction
 * (`this.prisma.db`, read at call time), exactly as it did in the controller.
 */
@Injectable()
export class MeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly subscriptions: SubscriptionService,
    private readonly auth: AuthService,
    private readonly clock: Clock,
  ) {}

  /** What the dashboard loads on boot: identity, company and entitlement summary. */
  async me(userId: string) {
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
      // M26: the planned-maintenance window, or null. Additive: installed clients read /me loosely.
      maintenance: maintenanceNotice(getEnv(), this.clock.now()),
      company: { ...me.company, subscription: current ? meSubscription(current) : null },
    };
  }

  /** D-049: a personal display setting, not company data. One USER_LOCALE_CHANGED row with the before and after. */
  async setLocale(userId: string, locale: UpdateLocaleInput['locale']) {
    const before = await this.prisma.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { locale: true },
    });
    const after = await this.prisma.db.user.update({
      where: { id: userId },
      data: { locale },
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
