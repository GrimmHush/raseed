import { Body, Controller, HttpCode, Post, Req, Res, UseGuards, UsePipes } from '@nestjs/common';
import { SkipThrottle, ThrottlerGuard } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  mfaVerifySchema,
  resetPasswordSchema,
  Role,
  signupSchema,
  verifyEmailSchema,
  type ChangePasswordInput,
  type ForgotPasswordInput,
  type LoginInput,
  type MfaVerifyInput,
  type ResetPasswordInput,
  type SignupInput,
  type VerifyEmailInput,
  type VerifyEmailResult,
} from '@raseed/shared';
import { AllowWhenReadOnly } from '../billing/subscription-access.decorators';
import { DomainException } from '../common/errors/domain.exception';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { SKIP_TENANT_THROTTLERS } from '../common/throttle/tenant-throttle';
import { getEnv } from '../config/env';
import { TenantSessionCheck } from '../tenancy/tenant-session-check';
import { ManualTenantTransaction } from '../tenancy/transaction-timeout.decorator';
import { AuthService, type AuthResult, type MfaVerifyResult } from './auth.service';
import { LOGIN_THROTTLER, SIGNUP_THROTTLER, skipAllBut, VERIFY_THROTTLER } from './auth.throttle';
import { AllowWhenPasswordChangeRequired } from './decorators/allow-when-password-change-required.decorator';
import { CurrentUser } from './decorators/current-user.decorator';
import { Public } from './decorators/public.decorator';
import { AnyTenantRole, Roles } from './decorators/roles.decorator';
import { clearRefreshCookies, readRefreshCookie, setRefreshCookies } from './refresh-cookie';
import { assertSameOriginRequest } from './same-origin-check';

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
  @SkipThrottle(skipAllBut(SIGNUP_THROTTLER))
  @UsePipes(new ZodValidationPipe(signupSchema))
  async signup(
    @Body() body: SignupInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    // D-109: signup is the first sign-in; the user agent only feeds the device label on the user row.
    const result = await this.auth.signup(body, { ip: req.ip, requestId: req.requestId, userAgent: req.header('user-agent') });
    this.setRefreshCookie(res, result.refreshToken);
    return this.publicPart(result);
  }

  /** Throttled on the `login` bucket only: HANDOVER section 13's rate-limited login (D-008). */
  @Public()
  @Post('login')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @SkipThrottle(skipAllBut(LOGIN_THROTTLER))
  @UsePipes(new ZodValidationPipe(loginSchema))
  async login(
    @Body() body: LoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    // D-109: the user agent only feeds the coarse device label on the sign-in rows and the user row.
    const result = await this.auth.login(body, { ip: req.ip, requestId: req.requestId, userAgent: req.header('user-agent') });
    this.setRefreshCookie(res, result.refreshToken);
    return this.publicPart(result);
  }

  /**
   * M14 (O1, Ruling M14-g, D-110): the second sign-in step for a user with two-step sign-in on. The body is the
   * challenge from login's 401 MFA_REQUIRED and exactly one of a code and a recovery code. Answers exactly what login
   * answers (and sets the same refresh cookie), plus `recoveryCodesRemaining` after a recovery code.
   *
   * - @Public (no session exists yet), throttled on the `login` bucket like login: every attempt here is a guess.
   * - D-108: it sets the refresh cookie, so a request from another site is refused (403 CSRF_REJECTED) as on refresh
   *   and logout. A cross-site form could otherwise finish a victim's half-done sign-in into the attacker's account
   *   (login CSRF) once it held a challenge; the check costs a same-origin client nothing.
   */
  @Public()
  @Post('mfa/verify')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @SkipThrottle(skipAllBut(LOGIN_THROTTLER))
  @UsePipes(new ZodValidationPipe(mfaVerifySchema))
  async verifyMfa(
    @Body() body: MfaVerifyInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Omit<MfaVerifyResult, 'refreshToken'>> {
    assertSameOriginRequest(req, getEnv().CORS_ORIGINS);
    const result = await this.auth.verifyMfa(body, { ip: req.ip, requestId: req.requestId, userAgent: req.header('user-agent') });
    this.setRefreshCookie(res, result.refreshToken);
    const { refreshToken: _refreshToken, ...rest } = result;
    return rest;
  }

  /**
   * Public because it is reached precisely when the access token has expired,
   * so JwtAuthGuard must not run on it. Authentication is the signed cookie.
   *
   * D-108: a request from another site is refused (403 CSRF_REJECTED) before the cookie is read. The cookie is read
   * under either name (refresh-cookie.ts).
   *
   * Not rate limited (D-085, M14-i): a limit here would sign out whoever shares an IP or an account with a busy tab.
   */
  @Public()
  @SkipThrottle(SKIP_TENANT_THROTTLERS)
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    assertSameOriginRequest(req, getEnv().CORS_ORIGINS);
    const result = await this.auth.refresh(readRefreshCookie(req));
    // Rotated on every refresh so an active session slides forward rather than
    // expiring at a fixed wall-clock time 30 days after login.
    this.setRefreshCookie(res, result.refreshToken);
    return this.publicPart(result);
  }

  /**
   * M8 Task 9 / R10: the signed-in user's own change; the way out of a temporary password. Answers like
   * login (fresh tokens, the refresh cookie for this device); every other device is signed out.
   *
   * - Every role, and allowed while the password must change and while the company is read-only (a
   *   personal credential, not company data).
   * - @ManualTenantTransaction: the service verifies the session, writes in one transaction, then audits
   *   after the commit (D-009), as login does.
   * - Throttled on the `login` bucket (Ruling T9-a): a wrong current password is an online guessing
   *   surface for whoever holds an access token.
   */
  @Post('change-password')
  @HttpCode(200)
  @Roles(Role.STOREKEEPER, Role.ACCOUNTANT, Role.STORES_MANAGER, Role.MANAGEMENT)
  @AllowWhenReadOnly()
  @AllowWhenPasswordChangeRequired()
  @ManualTenantTransaction()
  @UseGuards(ThrottlerGuard)
  @SkipThrottle(skipAllBut(LOGIN_THROTTLER))
  async changePassword(
    @Body(new ZodValidationPipe(changePasswordSchema)) body: ChangePasswordInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const auth = req.auth;
    if (!auth) throw DomainException.unauthenticated();
    const result = await this.auth.changePassword(auth, TenantSessionCheck.contextFor(req, auth), body, req.header('user-agent'));
    this.setRefreshCookie(res, result.refreshToken);
    return this.publicPart(result);
  }

  /**
   * M8 Task 11 (R8, R9): always 202 {}, whether or not the address belongs to an active account and whether
   * or not an email provider is configured; the email itself is sent after the answer.
   *
   * @Public, throttled on the `login` bucket (one bucket for every pre-authentication credential route, as
   * change-password is): each request may send an email and burns one dummy argon2 verify.
   */
  @Public()
  @Post('forgot-password')
  @HttpCode(202)
  @UseGuards(ThrottlerGuard)
  @SkipThrottle(skipAllBut(LOGIN_THROTTLER))
  @UsePipes(new ZodValidationPipe(forgotPasswordSchema))
  async forgotPassword(@Body() body: ForgotPasswordInput, @Req() req: Request): Promise<Record<string, never>> {
    await this.auth.forgotPassword(body, { ip: req.ip, requestId: req.requestId });
    return {};
  }

  /**
   * M8 Task 11 (R10): 204, or 400 RESET_LINK_INVALID for a link that is unknown, used, voided, expired or
   * whose user is deactivated. No tokens are issued: every device, this one too, signs in again with the new
   * password. @Public, on the `login` bucket, so probing for tokens is rate-limited like guessing passwords.
   */
  @Public()
  @Post('reset-password')
  @HttpCode(204)
  @UseGuards(ThrottlerGuard)
  @SkipThrottle(skipAllBut(LOGIN_THROTTLER))
  @UsePipes(new ZodValidationPipe(resetPasswordSchema))
  async resetPassword(@Body() body: ResetPasswordInput, @Req() req: Request): Promise<void> {
    await this.auth.resetPassword(body, { ip: req.ip, requestId: req.requestId });
  }

  /**
   * M11 Task 4 (gap 9, Rulings M11-a, M11-e): spends a verification link and marks its user's email verified; for
   * the company's signup owner, while it has never paid, the trial then ends at creation + 7 days. 200
   * { verified: true, trialRestored } (true only when the trial now runs to a creation + 7 days still ahead), or 400 VERIFICATION_TOKEN_INVALID for a link that is unknown, used, replaced, expired,
   * sent to an address that is no longer the user's, or whose user is deactivated.
   *
   * Mirrors POST /auth/reset-password: @Public (the link is opened on any device, signed in or not), no session
   * issued, and throttled per IP, on its own `verify` bucket so link clicks spend no login budget.
   */
  @Public()
  @Post('verify-email')
  @HttpCode(200)
  @UseGuards(ThrottlerGuard)
  @SkipThrottle(skipAllBut(VERIFY_THROTTLER))
  @UsePipes(new ZodValidationPipe(verifyEmailSchema))
  async verifyEmail(@Body() body: VerifyEmailInput, @Req() req: Request): Promise<VerifyEmailResult> {
    const { trialRestored } = await this.auth.verifyEmail(body, { ip: req.ip, requestId: req.requestId });
    return { verified: true, trialRestored };
  }

  // D-049: a read-only company can still sign out. M8 Task 9: so can a user who must change a password.
  // D-108: refused from another site (403 CSRF_REJECTED), like refresh; clears both cookie names.
  // M14-i (D-111): never refused by the per-user limit either: signing out must always work.
  @SkipThrottle(SKIP_TENANT_THROTTLERS)
  @AllowWhenReadOnly()
  @AllowWhenPasswordChangeRequired()
  @Post('logout')
  @AnyTenantRole()
  @HttpCode(204)
  async logout(
    @CurrentUser('userId') userId: string,
    @CurrentUser('companyId') companyId: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    assertSameOriginRequest(req, getEnv().CORS_ORIGINS);
    await this.auth.logout(userId, companyId);
    // TODO(2027-01-13, D-108): once the dual write in refresh-cookie.ts is gone, clear only the name in use.
    clearRefreshCookies(res, getEnv());
  }

  /** D-108: the name, attributes and the dual write are in refresh-cookie.ts (unit-tested under production). */
  private setRefreshCookie(res: Response, token: string): void {
    setRefreshCookies(res, token, getEnv());
  }

  private publicPart(result: AuthResult): Omit<AuthResult, 'refreshToken'> {
    const { refreshToken: _refreshToken, ...rest } = result;
    return rest;
  }
}
