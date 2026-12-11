import { Body, Controller, HttpCode, Post, Req, UseGuards, UsePipes } from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  platformLoginSchema,
  platformMfaEnrollConfirmSchema,
  platformMfaEnrollStartSchema,
  platformMfaVerifySchema,
  type PlatformLoginInput,
  type PlatformMfaEnrollConfirmInput,
  type PlatformMfaEnrollStartInput,
  type PlatformMfaVerifyInput,
} from '@raseed/shared';
import { PUBLIC_THROTTLER, SIGNUP_THROTTLER } from '../auth/auth.throttle';
import { Public } from '../auth/decorators/public.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PlatformService } from './platform.service';

/**
 * D-053: platform-admin sign-in. `@Public()` (no tenant token, no tenant transaction) and NOT under
 * `@PlatformAuth()`, which guards everything else on /platform. No refresh route: the token lives one hour.
 *
 * M10 gap 7: two steps. `login` checks the password and answers with a five-minute MFA token; the full token
 * comes only from `mfa/verify` (a code or a recovery code) or, for an admin with no authenticator yet,
 * `mfa/enroll/start` then `mfa/enroll/confirm`. Every route here is throttled the same way, and every code
 * guess spends the admin's per-account budget (AccountLockService, scope `platform`) shared with the password.
 */
@Controller('platform/auth')
export class PlatformAuthController {
  constructor(private readonly platform: PlatformService) {}

  /**
   * Throttled like tenant login (D-008): the same `login` bucket configuration (AUTH_LOGIN_RATE_LIMIT per
   * AUTH_LOGIN_RATE_TTL per client IP), counted for this route on its own key. The guard runs before the
   * validation pipe, so a refused request hashes nothing.
   */
  @Public()
  @Post('login')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ [SIGNUP_THROTTLER]: true, [PUBLIC_THROTTLER]: true })
  @UsePipes(new ZodValidationPipe(platformLoginSchema))
  login(@Body() body: PlatformLoginInput, @Req() req: Request) {
    return this.platform.login(body, { ip: req.ip, requestId: req.requestId });
  }

  /** M10 gap 7: a new authenticator secret for an admin who has none (an enrol-stage MFA token). */
  @Public()
  @Post('mfa/enroll/start')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ [SIGNUP_THROTTLER]: true, [PUBLIC_THROTTLER]: true })
  @UsePipes(new ZodValidationPipe(platformMfaEnrollStartSchema))
  enrollStart(@Body() body: PlatformMfaEnrollStartInput) {
    return this.platform.enrollStart(body);
  }

  /** M10 gap 7: the first code; answers with the full token and the ten recovery codes, shown once. */
  @Public()
  @Post('mfa/enroll/confirm')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ [SIGNUP_THROTTLER]: true, [PUBLIC_THROTTLER]: true })
  @UsePipes(new ZodValidationPipe(platformMfaEnrollConfirmSchema))
  enrollConfirm(@Body() body: PlatformMfaEnrollConfirmInput, @Req() req: Request) {
    return this.platform.enrollConfirm(body, { ip: req.ip, requestId: req.requestId });
  }

  /** M10 gap 7: a code or a recovery code (exactly one) for an enrolled admin; answers with the full token. */
  @Public()
  @Post('mfa/verify')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ [SIGNUP_THROTTLER]: true, [PUBLIC_THROTTLER]: true })
  @UsePipes(new ZodValidationPipe(platformMfaVerifySchema))
  verify(@Body() body: PlatformMfaVerifyInput, @Req() req: Request) {
    return this.platform.verifyMfa(body, { ip: req.ip, requestId: req.requestId });
  }
}
