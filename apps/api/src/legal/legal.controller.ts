import { Controller, Get, Header, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import {
  Role,
  isTermsVersion,
  toTermsVersion,
  type LegalStatus,
  type TermsCurrent,
  type TermsCurrentMeta,
  type TermsVersion,
  type TermsVersionList,
} from '@raseed/shared';
import { PUBLIC_THROTTLER, skipAllBut } from '../auth/auth.throttle';
import { AnyTenantRole, Roles } from '../auth/decorators/roles.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { LegalVersionsProvider } from '../auth/legal-versions';
import { AllowWhenReadOnly } from '../billing/subscription-access.decorators';
import { DomainException } from '../common/errors/domain.exception';
import { LegalService } from './legal.service';

/**
 * M17c (T3, C6, C7): the terms status every signed-in user's app may read. The banner is for managers (the web decides
 * who sees it); nothing is asked of anyone, since acceptance is by continued use (T6).
 *
 * M17c (T2, C3): the published Terms versions, public (no session: the signup form, and `/terms/{version}` for anyone
 * holding the link), on the `public` throttle bucket as `GET /public/plans` (D-064). `terms_versions` holds no tenant
 * data. `terms/current` is declared before `terms/:version`, and no well-formed version can be the word `current`.
 */
@Controller('legal')
export class LegalController {
  constructor(
    private readonly legal: LegalService,
    private readonly versions: LegalVersionsProvider,
  ) {}

  @Get('status')
  @AnyTenantRole()
  status(): Promise<LegalStatus> {
    return this.legal.status();
  }

  /**
   * M17c Task 3 (T3, C6): the banner was shown to the caller (the web posts this once per page load at most). MANAGEMENT
   * only, the banner's audience. `@AllowWhenReadOnly()`: a personal UI record, not company data (D-049, as
   * `PATCH /me/locale`), so a READ_ONLY company's manager, who still sees the banner, is not refused on every page load.
   */
  @Post('banner-seen')
  @HttpCode(204)
  @Roles(Role.MANAGEMENT)
  @AllowWhenReadOnly()
  async bannerSeen(): Promise<void> {
    await this.legal.recordBanner('seen');
  }

  /** M17c Task 3 (T3, C6): the caller dismissed the current version's banner; stored per user and version, so it holds on every device. */
  @Post('banner-dismiss')
  @HttpCode(204)
  @Roles(Role.MANAGEMENT)
  @AllowWhenReadOnly()
  async bannerDismiss(): Promise<void> {
    await this.legal.recordBanner('dismiss');
  }

  /** M17c Task 3: every published version's label and dates, newest first, no texts: the public `/terms` page's list. */
  @Public()
  @Get('terms')
  @Header('Cache-Control', 'public, max-age=60')
  @UseGuards(ThrottlerGuard)
  @SkipThrottle(skipAllBut(PUBLIC_THROTTLER))
  async termsList(): Promise<TermsVersionList> {
    const rows = await this.versions.listMeta();
    return {
      versions: rows.map((row) => ({
        version: row.version,
        publishedAt: row.publishedAt.toISOString(),
        effectiveAt: row.effectiveAt.toISOString(),
        isMaterial: row.isMaterial,
      })),
    };
  }

  /** The latest published version, `{ current: null }` while none is. */
  @Public()
  @Get('terms/current')
  @UseGuards(ThrottlerGuard)
  @SkipThrottle(skipAllBut(PUBLIC_THROTTLER))
  async currentTerms(): Promise<TermsCurrent> {
    const row = await this.versions.latest();
    return { current: row === null ? null : toTermsVersion(row) };
  }

  /**
   * Fix round 1 (M8): the latest version's label and dates, no texts: what the signup form reads on every visit. The
   * same for everyone and no session data, so cacheable for a minute (M13's no-store default is for per-user data); a
   * version the CLI publishes shows within that minute. Two path segments, so `terms/:version` never matches it.
   */
  @Public()
  @Get('terms/current/meta')
  @Header('Cache-Control', 'public, max-age=60')
  @UseGuards(ThrottlerGuard)
  @SkipThrottle(skipAllBut(PUBLIC_THROTTLER))
  async currentTermsMeta(): Promise<TermsCurrentMeta> {
    const row = await this.versions.latestMeta();
    return {
      current:
        row === null ? null : { version: row.version, publishedAt: row.publishedAt.toISOString(), effectiveAt: row.effectiveAt.toISOString(), isMaterial: row.isMaterial },
    };
  }

  /** One version by its label (old versions stay readable, T2). 404 NOT_FOUND for any other value. */
  @Public()
  @Get('terms/:version')
  @UseGuards(ThrottlerGuard)
  @SkipThrottle(skipAllBut(PUBLIC_THROTTLER))
  async terms(@Param('version') version: string): Promise<TermsVersion> {
    const row = isTermsVersion(version) ? await this.versions.find(version) : null;
    if (row === null) throw DomainException.notFound('TermsVersion');
    return toTermsVersion(row);
  }
}
