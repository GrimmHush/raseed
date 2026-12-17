import { Injectable, Logger } from '@nestjs/common';
import { resolveSubscription } from '@raseed/shared';
import { Clock } from '../common/clock';
import { PrismaService } from '../prisma/prisma.service';
import type { TenantContext } from '../tenancy/tenant-context';

/**
 * How long the published versions are cached in-process: a version `legal:publish` adds from another process is seen
 * within this long. "In effect" is computed from the cached list at each request's app clock, so it needs no re-read
 * when a version's effectiveAt passes.
 */
export const CONTINUED_USE_CACHE_MS = 60_000;

/** The memo's bound: past it, it is cleared (each user then costs one more ON CONFLICT no-op, nothing more). */
export const CONTINUED_USE_MEMO_MAX = 100_000;

/** `terms_acceptances.ip` is VARCHAR(64), as signup caps it. */
export const CONTINUED_USE_IP_MAX = 64;

/**
 * M17c (T6, C5): acceptance by continued use. On each user's first authenticated request at or after a version's
 * `effectiveAt`, one `terms_acceptances` row: method CONTINUED_USE, the version, the user and company, the app clock's
 * now and the request IP (the legal record).
 *
 * Called by TenantTransactionInterceptor only (authenticated tenant requests whose session check passed; public,
 * platform and jobs routes carry no tenant token and never reach it), after the request's own transaction settled, in a
 * short transaction of its own: an insert inside the request's transaction would hold the unique-key lock for the whole
 * handler, and roll back with a handler's 4xx.
 *
 * Cost: the version list is cached (CONTINUED_USE_CACHE_MS, the empty list too), and (user, version) pairs already
 * written are memoised in-process once the insert has committed. A memoised request does no database work at all. The
 * insert is `ON CONFLICT ("userId", "version") DO NOTHING`, so two concurrent first requests (or two processes, or a
 * SIGNUP row already there) leave exactly one row, never an error. A failure is logged and not memoised, so the next
 * request tries again; it never fails the request.
 *
 * Leaving is not use (controller ruling Q1): no row is written while the company has a scheduled cancel (`cancelsAt` set
 * and not yet passed) or is CANCELLED (stored, or a cancelsAt that has passed). A READ_ONLY company still gets its row.
 * A skip is not memoised, so a company that resumes is recorded on its next request.
 *
 * The version in effect is the latest published version whose effectiveAt has come (versions only increase and never
 * take effect before an earlier one, `termsVersionProblems`). While a newer version is pending, the one before it is the
 * version in effect.
 */
@Injectable()
export class ContinuedUseService {
  private readonly logger = new Logger('ContinuedUse');
  private cache: { readAt: number; versions: { version: string; effectiveAt: number }[] } | null = null;
  private readonly written = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
  ) {}

  /** Records the caller's continued use, at most once per user and version per process. Never throws. */
  async record(ctx: Omit<TenantContext, 'db'>): Promise<void> {
    const userId = ctx.userId;
    if (!userId) return;
    try {
      const now = this.clock.now();
      const version = await this.inEffect(now.getTime());
      if (version === null) return;
      const key = `${userId}|${version}`;
      if (this.written.has(key)) return;
      const ip = ctx.ip ? ctx.ip.slice(0, CONTINUED_USE_IP_MAX) : null;
      const wrote = await this.prisma.runInTenant(ctx, async (db) => {
        const sub = await db.subscription.findFirst({
          select: { status: true, trialEndsAt: true, periodEndsAt: true, graceEndsAt: true, cancelsAt: true },
        });
        if (sub && (resolveSubscription(sub, now).status === 'CANCELLED' || (sub.cancelsAt !== null && sub.cancelsAt.getTime() > now.getTime()))) {
          return false;
        }
        await db.$executeRaw`
          INSERT INTO "terms_acceptances" ("id", "companyId", "userId", "version", "method", "acceptedAt", "ip")
          VALUES (gen_random_uuid(), ${ctx.companyId}::uuid, ${userId}::uuid, ${version}, 'CONTINUED_USE', ${now}::timestamptz, ${ip})
          ON CONFLICT ("userId", "version") DO NOTHING`;
        return true;
      });
      if (!wrote) return;
      this.remember(key);
    } catch (err) {
      this.logger.warn(`continued-use acceptance not recorded company=${ctx.companyId} user=${userId} reason=${err instanceof Error ? err.name : 'error'}`);
    }
  }

  /** Memoises a written (user, version); the memo is cleared once it holds CONTINUED_USE_MEMO_MAX keys. */
  private remember(key: string): void {
    if (this.written.size >= CONTINUED_USE_MEMO_MAX) this.written.clear();
    this.written.add(key);
  }

  /** For tests: forget the cached versions and the memo (resetDb truncates both tables under a living app). */
  reset(): void {
    this.cache = null;
    this.written.clear();
  }

  private async inEffect(now: number): Promise<string | null> {
    if (this.cache === null || Date.now() - this.cache.readAt >= CONTINUED_USE_CACHE_MS) {
      const rows = await this.prisma.raw.termsVersion.findMany({ select: { version: true, effectiveAt: true }, orderBy: { version: 'desc' } });
      this.cache = { readAt: Date.now(), versions: rows.map((r) => ({ version: r.version, effectiveAt: r.effectiveAt.getTime() })) };
    }
    return this.cache.versions.find((v) => v.effectiveAt <= now)?.version ?? null;
  }
}
