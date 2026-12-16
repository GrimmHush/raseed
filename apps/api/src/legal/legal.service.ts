import { Injectable } from '@nestjs/common';
import { bannerWindow, cancelScheduled, legalStatus, type LegalStatus } from '@raseed/shared';
import { LegalVersionsProvider } from '../auth/legal-versions';
import { Clock } from '../common/clock';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant, requireUserId } from '../tenancy/tenant-context';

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

  /**
   * M17c Task 3 (T3, C6): `POST /legal/banner-seen` and `POST /legal/banner-dismiss`, the caller's impression or dismissal
   * of the current version's banner, in `terms_banner_states` (one row per user and version). The version is the latest
   * published one, as `status()` answers it; the client sends nothing. A no-op while dormant or outside the banner window
   * (`bannerWindow`, at the app clock): there is no banner to see or dismiss.
   *
   * One statement, `INSERT … ON CONFLICT ("userId","version") DO UPDATE`, so concurrent calls never lose a count and never
   * fail on the unique key. The app role may update only `lastSeenAt`, `seenCount` and `dismissedAt` (the grants):
   * `firstSeenAt` is the first call's. An impression adds one to `seenCount` and moves `lastSeenAt`; a dismissal keeps the
   * first `dismissedAt` and leaves the count alone (a dismissal with no impression before it writes the row as seen once).
   */
  async recordBanner(kind: 'seen' | 'dismiss'): Promise<void> {
    const latest = await this.legal.latestMeta();
    if (latest === null) return;
    const now = this.clock.now();
    if (!bannerWindow(latest, now).open) return;
    const { companyId } = currentTenant();
    const userId = requireUserId();
    if (kind === 'seen') {
      await this.prisma.db.$executeRaw`
        INSERT INTO "terms_banner_states" ("id", "companyId", "userId", "version", "firstSeenAt", "lastSeenAt", "seenCount", "dismissedAt")
        VALUES (gen_random_uuid(), ${companyId}::uuid, ${userId}::uuid, ${latest.version}, ${now}::timestamptz, ${now}::timestamptz, 1, NULL)
        ON CONFLICT ("userId", "version") DO UPDATE
          SET "seenCount" = "terms_banner_states"."seenCount" + 1, "lastSeenAt" = EXCLUDED."lastSeenAt"`;
    } else {
      await this.prisma.db.$executeRaw`
        INSERT INTO "terms_banner_states" ("id", "companyId", "userId", "version", "firstSeenAt", "lastSeenAt", "seenCount", "dismissedAt")
        VALUES (gen_random_uuid(), ${companyId}::uuid, ${userId}::uuid, ${latest.version}, ${now}::timestamptz, ${now}::timestamptz, 1, ${now}::timestamptz)
        ON CONFLICT ("userId", "version") DO UPDATE
          SET "dismissedAt" = COALESCE("terms_banner_states"."dismissedAt", EXCLUDED."dismissedAt")`;
    }
  }
}
