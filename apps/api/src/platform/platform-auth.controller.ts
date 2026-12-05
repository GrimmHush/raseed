import { Body, Controller, HttpCode, Post, Req, UseGuards, UsePipes } from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import { platformLoginSchema, type PlatformLoginInput } from '@raseed/shared';
import { PUBLIC_THROTTLER, SIGNUP_THROTTLER } from '../auth/auth.throttle';
import { Public } from '../auth/decorators/public.decorator';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { PlatformService } from './platform.service';

/**
 * D-053: platform-admin sign-in. `@Public()` (no tenant token, no tenant transaction) and NOT under
 * `@PlatformAuth()`, which guards everything else on /platform. No refresh route: the token lives one hour.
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
}
