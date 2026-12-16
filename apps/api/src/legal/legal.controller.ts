import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import { isTermsVersion, toTermsVersion, type LegalStatus, type TermsCurrent, type TermsVersion } from '@raseed/shared';
import { PUBLIC_THROTTLER, skipAllBut } from '../auth/auth.throttle';
import { AnyTenantRole } from '../auth/decorators/roles.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { LegalVersionsProvider } from '../auth/legal-versions';
import { DomainException } from '../common/errors/domain.exception';
import { LegalService } from './legal.service';

/**
 * M17 (O2): the terms status every signed-in user's app reads. The banner and the blocking dialog are for managers
 * (the web decides who sees them); the other roles read it so the app knows nothing is asked of them.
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

  /** The latest published version, `{ current: null }` while none is. */
  @Public()
  @Get('terms/current')
  @UseGuards(ThrottlerGuard)
  @SkipThrottle(skipAllBut(PUBLIC_THROTTLER))
  async currentTerms(): Promise<TermsCurrent> {
    const row = await this.versions.latest();
    return { current: row === null ? null : toTermsVersion(row) };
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
