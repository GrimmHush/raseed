import { Body, Controller, HttpCode, Post, Req, Res, UseGuards, UsePipes } from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { loginSchema, signupSchema, type LoginInput, type SignupInput } from '@raseed/shared';
import { AllowWhenReadOnly } from '../billing/subscription-access.decorators';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { getEnv } from '../config/env';
import { AuthService, type AuthResult } from './auth.service';
import { LOGIN_THROTTLER, PUBLIC_THROTTLER, SIGNUP_THROTTLER } from './auth.throttle';
import { CurrentUser } from './decorators/current-user.decorator';
import { Public } from './decorators/public.decorator';

const REFRESH_COOKIE = 'raseed_rt';
/** Must be '/' (see setRefreshCookie and D-006); shared so set and clear cannot drift. */
const REFRESH_COOKIE_PATH = '/';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /**
   * Throttled on the `signup` bucket only (D-008). The guard runs before the
   * validation pipe and before the tenant interceptor, so a refused request
   * neither hashes a password nor opens a transaction.
   */
  @Public()
  @Post('signup')
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ [LOGIN_THROTTLER]: true, [PUBLIC_THROTTLER]: true })
  @UsePipes(new ZodValidationPipe(signupSchema))
  async signup(
    @Body() body: SignupInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.signup(body, { ip: req.ip, requestId: req.requestId });
    this.setRefreshCookie(res, result.refreshToken);
    return this.publicPart(result);
  }

  /** Throttled on the `login` bucket only: HANDOVER section 13's rate-limited login (D-008). */
  @Public()
  @Post('login')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @SkipThrottle({ [SIGNUP_THROTTLER]: true, [PUBLIC_THROTTLER]: true })
  @UsePipes(new ZodValidationPipe(loginSchema))
  async login(
    @Body() body: LoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.login(body, { ip: req.ip, requestId: req.requestId });
    this.setRefreshCookie(res, result.refreshToken);
    return this.publicPart(result);
  }

  /**
   * Public because it is reached precisely when the access token has expired,
   * so JwtAuthGuard must not run on it. Authentication is the signed cookie.
   */
  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.refresh(req.cookies?.[REFRESH_COOKIE] as string | undefined);
    // Rotated on every refresh so an active session slides forward rather than
    // expiring at a fixed wall-clock time 30 days after login.
    this.setRefreshCookie(res, result.refreshToken);
    return this.publicPart(result);
  }

  // D-049: a read-only company can still sign out.
  @AllowWhenReadOnly()
  @Post('logout')
  @HttpCode(204)
  async logout(
    @CurrentUser('userId') userId: string,
    @CurrentUser('companyId') companyId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.logout(userId, companyId);
    res.clearCookie(REFRESH_COOKIE, { path: REFRESH_COOKIE_PATH });
  }

  private setRefreshCookie(res: Response, token: string): void {
    const env = getEnv();
    res.cookie(REFRESH_COOKIE, token, {
      httpOnly: true,
      // CSRF: SameSite=Lax IS the CSRF control for /auth/refresh (docs/DECISIONS.md
      // D-006). Changing this to 'none', or adding any cross-site non-GET flow,
      // requires a CSRF token in the same change.
      // Lax, not Strict: the PWA is navigated to from the installed icon and a
      // Strict cookie is withheld on that first cross-site navigation.
      sameSite: 'lax',
      secure: env.NODE_ENV === 'production',
      // Path is '/', not '/auth': the browser requests /api/auth/refresh (the proxy
      // strips /api only on the outbound hop), so a '/auth' cookie never matches
      // under RFC 6265 and is never sent. See docs/DECISIONS.md D-006. setRefreshCookie
      // and clearCookie must use the same path or logout will not clear it.
      path: REFRESH_COOKIE_PATH,
      maxAge: env.JWT_REFRESH_TTL * 1000,
    });
  }

  private publicPart(result: AuthResult): Omit<AuthResult, 'refreshToken'> {
    const { refreshToken: _refreshToken, ...rest } = result;
    return rest;
  }
}
