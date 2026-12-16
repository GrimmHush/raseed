import { Injectable } from '@nestjs/common';
import { cancelScheduled, legalStatus, type LegalStatus } from '@raseed/shared';
import { LegalVersionsProvider } from '../auth/legal-versions';
import { Clock } from '../common/clock';
import { PrismaService } from '../prisma/prisma.service';
import { requireUserId } from '../tenancy/tenant-context';

/**
 * M17c (T3 to T6, C5 to C7): the terms status. Acceptance is by continued use (`ContinuedUseService`), so there is no
 * accept route, no click-through and no gating: this only answers what the banner needs. Dormant while no
 * `terms_versions` row exists (C3).
 */
@Injectable()
export class LegalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly legal: LegalVersionsProvider,
  ) {}

  /**
   * `GET /legal/status`: the latest published version, its banner window, whether the caller dismissed that version's
   * banner (`terms_banner_states`, per user and version), and the company's scheduled cancel at the app clock.
   */
  async status(): Promise<LegalStatus> {
    const db = this.prisma.db;
    const now = this.clock.now();
    const latest = await this.legal.latest();
    const sub = await db.subscription.findFirst({ select: { status: true, trialEndsAt: true, periodEndsAt: true, graceEndsAt: true, cancelsAt: true } });
    const cancelsAt = sub && sub.cancelsAt && cancelScheduled(sub, now) ? sub.cancelsAt : null;
    if (latest === null) return legalStatus(null, false, cancelsAt);
    const state = await db.termsBannerState.findFirst({ where: { userId: requireUserId(), version: latest.version }, select: { dismissedAt: true } });
    return legalStatus(latest, state?.dismissedAt != null, cancelsAt);
  }
}
