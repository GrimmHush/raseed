import { Injectable } from '@nestjs/common';
import type { BillingInterval, SubscriptionStatus } from '@prisma/client';
import { resolveSubscription, type ResolvedSubscription } from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { PrismaService } from '../prisma/prisma.service';

/** The stored subscription columns `current()` reads. */
export interface SubscriptionRow {
  id: string;
  planId: string;
  interval: BillingInterval;
  status: SubscriptionStatus;
  trialEndsAt: Date | null;
  periodEndsAt: Date | null;
  /** M15 (D-117): the start of the paid period; picks the prices a proration uses. */
  periodStartsAt: Date | null;
  /** M15 fix round 1: the running period's start while `periodStartsAt` is in the future (an early renewal). */
  previousPeriodStartsAt: Date | null;
  graceEndsAt: Date | null;
  cancelledAt: Date | null;
  exportUsed: boolean;
  exportRequestedAt: Date | null;
  extraProjects: number;
}

/** The stored row with the effective status, end and days left at the clock's `now`. */
export type CurrentSubscription = Omit<SubscriptionRow, 'status' | 'graceEndsAt'> & ResolvedSubscription;

const SELECT = {
  id: true,
  planId: true,
  interval: true,
  status: true,
  trialEndsAt: true,
  periodEndsAt: true,
  periodStartsAt: true,
  previousPeriodStartsAt: true,
  graceEndsAt: true,
  cancelledAt: true,
  exportUsed: true,
  exportRequestedAt: true,
  extraProjects: true,
} as const;

const sameInstant = (a: Date | null, b: Date | null) => (a === null || b === null ? a === b : a.getTime() === b.getTime());

@Injectable()
export class SubscriptionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
  ) {}

  /**
   * The company's subscription as it is at `Clock.now()` (D-048), resolved inside the caller's
   * tenant transaction. When the effective status or grace end differs from the stored row, the
   * row is written through and `SUBSCRIPTION_STATUS_CHANGED` is audited with a system actor.
   *
   * No company lock. The write is compare-and-set on the status and period end that were read
   * (A2): if a concurrent payment changed the row first, zero rows match, nothing is audited for
   * the lost write, and the row is re-read and resolved once more. Two requests may both write
   * the same derived value and audit it twice; that is accepted.
   *
   * Null when the company has no subscription row (only hand-made fixtures lack one).
   */
  async current(): Promise<CurrentSubscription | null> {
    for (let attempt = 0; ; attempt++) {
      const row = await this.prisma.db.subscription.findFirst({ select: SELECT });
      if (!row) return null;
      const resolved = resolveSubscription(row, this.clock.now());
      const view: CurrentSubscription = { ...row, ...resolved };
      if (row.status === resolved.status && sameInstant(row.graceEndsAt, resolved.graceEndsAt)) return view;

      const { count } = await this.prisma.db.subscription.updateMany({
        where: { id: row.id, status: row.status, periodEndsAt: row.periodEndsAt },
        data: { status: resolved.status, graceEndsAt: resolved.graceEndsAt },
      });
      if (count === 1) {
        await this.audit.record({
          action: 'SUBSCRIPTION_STATUS_CHANGED',
          entity: 'Subscription',
          entityId: row.id,
          actorId: null,
          before: { status: row.status, graceEndsAt: row.graceEndsAt?.toISOString() ?? null },
          after: { status: resolved.status, graceEndsAt: resolved.graceEndsAt?.toISOString() ?? null, source: 'clock' },
        });
        return view;
      }
      // A concurrent change won. Re-read and resolve at most once; after that, report what the
      // re-read row resolves to without writing it.
      if (attempt >= 1) return view;
    }
  }
}
