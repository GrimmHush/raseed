import { Body, Controller, HttpCode, Post, Req, Res, UsePipes } from '@nestjs/common';
import type { Request, Response } from 'express';
import { loginSchema, signupSchema, type LoginInput, type SignupInput } from '@raseed/shared';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { getEnv } from '../config/env';
import { AuthService, type AuthResult } from './auth.service';
import { CurrentUser } from './decorators/current-user.decorator';
import { Public } from './decorators/public.decorator';

const REFRESH_COOKIE = 'raseed_rt';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('signup')
  @UsePipes(new ZodValidationPipe(signupSchema))
  async signup(@Body() body: SignupInput, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.signup(body);
    this.setRefreshCookie(res, result.refreshToken);
    return this.publicPart(result);
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @UsePipes(new ZodValidationPipe(loginSchema))
  async login(@Body() body: LoginInput, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.login(body);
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

  @Post('logout')
  @HttpCode(204)
  async logout(
    @CurrentUser('userId') userId: string,
    @CurrentUser('companyId') companyId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.logout(userId, companyId);
    res.clearCookie(REFRESH_COOKIE, { path: '/auth' });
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
      // Scoped to /auth so no other endpoint ever receives it, which keeps the
      // CSRF surface to the refresh route alone.
      path: '/auth',
      maxAge: env.JWT_REFRESH_TTL * 1000,
    });
  }

  private publicPart(result: AuthResult): Omit<AuthResult, 'refreshToken'> {
    const { refreshToken: _refreshToken, ...rest } = result;
    return rest;
  }
}
