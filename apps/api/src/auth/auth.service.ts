import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { Prisma, type User } from '@prisma/client';
import {
  DAY_MS,
  type CurrencyValue,
  EMAIL_VERIFICATION_LINK_HOURS,
  countryForTimezone,
  DEFAULT_TIMEZONE,
  emailIdentityKey,
  ERROR_CODES,
  PlanId,
  resolveSubscription,
  Role,
  TRIAL_DAYS,
  UNVERIFIED_TRIAL_DAYS,
  type ChangePasswordInput,
  type ForgotPasswordInput,
  type LoginInput,
  type MfaVerifyInput,
  type ResetPasswordInput,
  type RoleValue,
  type SignupInput,
  type TrialVerification,
  type VerifyEmailInput,
  type MfaVerifyResult as SharedMfaVerifyResult,
} from '@raseed/shared';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AuditService, type AuditEntry } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { DomainException } from '../common/errors/domain.exception';
import { safeTrace } from '../common/errors/safe-error';
import { encryptKeyedSecret } from '../common/mfa/mfa-crypto';
import { hashRecoveryCode } from '../common/mfa/recovery-codes';
import { verifyTotp } from '../common/mfa/totp';
import { getEnv } from '../config/env';
import { isDisposableEmail } from './disposable-email';
import { LegalVersionsProvider } from './legal-versions';
import type { EmailMessage, EmailProvider } from '../email/email-provider';
import { BreachedPasswordRegistry } from './breached-password/breached-password.registry';
import { EmailRegistry } from '../email/email.registry';
import {
  accountLockedEmail,
  emailChangedNoticeEmail,
  passwordChangedEmail,
  passwordResetEmail,
  RESET_LINK_MINUTES,
  INVITE_LINK_HOURS,
  inviteEmail,
  verifyEmailEmail,
  welcomeEmail,
} from '../email/templates';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenantOrNull, type TenantContext } from '../tenancy/tenant-context';
import { TenantSessionCheck } from '../tenancy/tenant-session-check';
import { AccountLockService, isFirstLockout } from './account-lock.service';
import { deviceLabel } from './device-label';
import { PasswordService } from './password.service';
import { PgThrottlerStorage } from './pg-throttler.storage';
import { claimTotpStep, mfaCodeInvalid, mfaTokenInvalid, readTenantSecret, spendRecoveryCode, tenantMfaKeys } from './tenant-mfa';
import { TokenService, type AccessPayload, type MfaChallengePayload, type RefreshPayload } from './token.service';
import type { TenantDb } from '../tenancy/tenant.extension';

export interface AuthResult {
  accessToken: string;
  refreshToken: string;
  /** `mustChangePassword` (M8 Task 9): a temporary password; every route but four answers PASSWORD_CHANGE_REQUIRED until it changes. */
  /** `emailVerified` (M11 Task 4): the address was proven; false until a signup owner opens the verification link. */
  user: { id: string; name: string; role: RoleValue; locale: string; homeProjectId: string | null; mustChangePassword: boolean; emailVerified: boolean };
  /** `timezone` (D-024): the company zone the web dates the card in, as the API filters it. */
  company: { id: string; name: string; defaultLocale: string; timezone: string; currency: CurrencyValue };
}

/**
 * What the request knows that a pre-authentication service cannot read for itself:
 * there is no tenant context on signup or login, so the controller passes these in
 * for the audit row (HANDOVER section 13 requires `ip` on every row). Optional, so
 * a direct caller -- a unit test, or users.e2e-spec calling logout() -- still works.
 */
export interface AuthRequestMeta {
  ip?: string;
  requestId?: string;
  /** The User-Agent header, read only for the coarse device label of sign-in and lockout rows (deviceLabel, D-109). */
  userAgent?: string;
}

/** M18 (carry D2): the two sends of an email change: the notice to the old address and the link to the new one. */
export type EmailChangeSend = 'notice' | 'verification';

/**
 * M18 (carry D2): thrown by the closure `prepareEmailChangeMail` returns when a send failed, after every send was
 * tried. `failed` names the sends that did not go out, in send order; `errorClasses` holds each one's error class, at
 * the same index; `sent` names the sends given to the provider (none is tried without an old address or a link). Its
 * message names sends only, never an address, so a caller may log it.
 */
export class EmailChangeMailError extends Error {
  constructor(
    readonly failed: readonly EmailChangeSend[],
    readonly errorClasses: readonly string[],
    readonly sent: readonly EmailChangeSend[],
  ) {
    super(`email-change mail not sent: ${failed.join(', ')}`);
    this.name = 'EmailChangeMailError';
  }
}

/**
 * What to log for a failed email-change send: the error class (M16-i, a message may quote an address). For an
 * EmailChangeMailError, each failed send with its class, e.g. "verification TypeError".
 */
export function emailChangeErrorClass(error: unknown): string {
  if (error instanceof EmailChangeMailError) return error.failed.map((send, i) => `${send} ${error.errorClasses[i]}`).join(', ');
  return error instanceof Error ? error.name : 'error';
}

/** The account a sign-in attempt names: what login's lookup returns, without the company. */
export type LoginCandidate = Pick<User, 'id' | 'companyId' | 'role' | 'homeProjectId' | 'email' | 'locale' | 'active'>;

/** What a completed sign-in issues tokens from: the bound user row and its company. */
type SignedInUser = User & { company: { id: string; name: string; defaultLocale: string; timezone: string; currency: string } };

/** The columns every completed sign-in writes beside the sessionVersion bump (D-109): the device binding and the last sign-in. */
type SessionColumns = ReturnType<typeof lastSignInColumns> & { activeDeviceId: string };

/** M14 (D-110): `POST /auth/mfa/verify`'s answer: a login's, plus how many recovery codes are left when one was spent. */
export type MfaVerifyResult = SharedMfaVerifyResult<AuthResult>;

/** Thrown inside the verify transaction when the code (or recovery code) is refused there, so the caller audits it. */
class MfaCodeRefused extends Error {}

/** users."lastLoginIp" is VARCHAR(64); an IPv6 address with a zone fits, and nothing longer can fail the login. */
const LAST_LOGIN_IP_MAX = 64;

/**
 * O2/O6 (D-109): the user-row columns a sign-in writes (signup and login alike), in the same write as the session
 * binding, so they are as reliable as the sign-in itself. Bounded to their columns, so no header can fail it.
 */
function lastSignInColumns(deviceId: string, device: string | null, meta: AuthRequestMeta) {
  return {
    lastLoginAt: new Date(),
    lastLoginDeviceId: deviceId,
    lastLoginDevice: device,
    lastLoginIp: meta.ip?.slice(0, LAST_LOGIN_IP_MAX) ?? null,
  } satisfies Prisma.UserUncheckedUpdateInput;
}

/** How long shutdown waits for the sign-in rows still being written (D-109) before it closes the pools anyway. */
export const SHUTDOWN_DRAIN_MS = 3_000;

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Globals: 32 random bytes in the link, SHA-256 hex in the table, 30 minutes, single use. */
const RESET_TOKEN_BYTES = 32;
const RESET_LINK_MS = RESET_LINK_MINUTES * 60 * 1000;
/** M27 (D-198, plan ruling 7): an invite is a reset link that lives 72 hours instead of 30 minutes. */
const INVITE_LINK_MS = INVITE_LINK_HOURS * 3_600_000;
const sha256Hex = (value: string): string => createHash('sha256').update(value, 'utf8').digest('hex');
const resetLinkInvalid = () => new DomainException(ERROR_CODES.RESET_LINK_INVALID, HttpStatus.BAD_REQUEST);

/** M11 Task 4 (Ruling M11-e): 32 random bytes in the link, SHA-256 hex in the table, 48 hours, single use. */
const VERIFY_LINK_MS = EMAIL_VERIFICATION_LINK_HOURS * 3_600_000;
/** One code, one body, for every refused verification link. */
const verificationTokenInvalid = () => new DomainException(ERROR_CODES.VERIFICATION_TOKEN_INVALID, HttpStatus.BAD_REQUEST);
/** The resend limit: 3 an hour per user, counted in the shared rate-limit store (D-085) under the user's id. */
const RESEND_LIMIT = 3;
const RESEND_WINDOW_MS = 3_600_000;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly email: EmailRegistry,
    private readonly accountLock: AccountLockService,
    private readonly breached: BreachedPasswordRegistry,
    private readonly rateLimits: PgThrottlerStorage,
    private readonly legal: LegalVersionsProvider,
  ) {}

  private readonly logger = new Logger(AuthService.name);

  /**
   * D-109: the sign-in audit rows started after an answer (a refused login's, a lockout's) and not awaited by it.
   * Kept only so `settled` can wait for them; each one already swallows its own failure (auditAuthEvent).
   */
  private readonly background = new Set<Promise<void>>();

  /** Starts `work` without awaiting it: the answer's timing must not depend on whether an account was found. */
  private inBackground(work: Promise<void>): void {
    this.background.add(work);
    const done = () => {
      this.background.delete(work);
    };
    work.then(done, done);
  }

  /** Resolves once every row started by `inBackground` has been written or has failed. Tests wait on it. */
  async settled(): Promise<void> {
    while (this.background.size > 0) await Promise.allSettled([...this.background]);
  }

  /**
   * D-109: on shutdown, lets the sign-in rows still in flight land before the database pools close, waiting at most
   * SHUTDOWN_DRAIN_MS so a stuck write cannot hang the shutdown (a row lost then is D-009's accepted cost). Not a Nest
   * hook: AppShutdown (src/app-shutdown.ts, M16-j) calls it after the HTTP server has drained, so it also waits for the
   * rows of the last requests, and before it closes the pools.
   */
  async drain(): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, SHUTDOWN_DRAIN_MS);
    });
    try {
      await Promise.race([this.settled(), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * M10 gap 10 (Ruling M10-f): refuses a chosen password found in a known breach, 400 PASSWORD_BREACHED.
   * Called after schema validation and before hashing; fail-open (the checker answers false when it cannot
   * ask). Never called from login.
   */
  private async assertNotBreached(password: string): Promise<void> {
    if (await this.breached.checker().isBreached(password)) {
      throw new DomainException(ERROR_CODES.PASSWORD_BREACHED, HttpStatus.BAD_REQUEST);
    }
  }

  /**
   * Creates company + trial subscription + first MANAGEMENT user (HANDOVER section 8.1).
   *
   * prisma.unsafeCrossTenantAuth (the raseed_auth role, D-003) has SEVEN call
   * sites in this file, each marked "cross-tenant call N of 7": signup's
   * transaction (1), login's lookup (2), the two probes in assertContactFree
   * (3, 4), forgot-password's user lookup by email (5), reset-password's token
   * lookup by digest (6) and verify-email's token lookup by digest (7, M11). The
   * probes are one helper (findTakenContact), also used after a P2002. 5, 6 and 7
   * are reads only (raseed_auth holds SELECT alone on password_reset_tokens, and
   * SELECT and INSERT on email_verification_tokens, the INSERT for the first link
   * signup writes inside call 1). Everything else here uses runInTenant.
   *
   * This file is one of the TWO places that name may be read (the other is
   * src/auth/pg-throttler.storage.ts, the rate-limit store, on its own table only;
   * Ruling M10-h): apps/api/eslint.config.mjs lifts its `no-restricted-syntax` ban
   * in those two files and nowhere else, and the rule matches the property name
   * wherever it appears, so no amount of aliasing or destructuring gets another
   * call site past `pnpm lint` in a third file.
   * Adding one HERE still costs nothing but a reviewer's attention -- keep the
   * count in this comment honest.
   *
   * Call 1 of 7: no tenant context can exist before the company row does.
   * Because this client has no tenancy extension, companyId is passed explicitly
   * on each insert.
   */
  async signup(input: SignupInput, meta: AuthRequestMeta = {}): Promise<AuthResult> {
    // D-095: a throwaway domain is refused first, before the breach check and the hash. It is about the
    // address's domain, not whether an account exists, so answering early reveals nothing and saves the CPU.
    if (isDisposableEmail(input.email)) {
      throw new DomainException(ERROR_CODES.DISPOSABLE_EMAIL, HttpStatus.BAD_REQUEST);
    }
    // M16-g (O2), M17c (T1, C3): while a Terms version is published (the latest `terms_versions` row), the owner
    // accepts exactly it. About the body alone, so it is answered before the breach check and the hash, and reveals
    // nothing. While none is, acceptTerms and the versions are ignored and nothing is recorded.
    const legal = await this.legal.current();
    if (legal && !(input.acceptTerms === true && input.termsVersion === legal.terms && input.privacyVersion === legal.privacy)) {
      throw new DomainException(ERROR_CODES.TERMS_NOT_ACCEPTED, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    await this.assertNotBreached(input.password);
    // Hash BEFORE the contact pre-check. A taken address returns early, so if the
    // hash came after it, response time alone (~4 ms taken vs ~25 ms free) would
    // reveal whether an address is registered. Both arms must pay the same cost;
    // the wasted hash on a duplicate is the point.
    const passwordHash = await this.passwords.hash(input.password);

    // Emails and phones are globally unique, so a taken address may belong to
    // ANOTHER company. Both cases yield the same EMAIL_TAKEN / PHONE_TAKEN:
    // nothing here, or in translateUniqueViolation, may tell them apart.
    // D-095: a variant of a taken mailbox (a plus-tag, Gmail dots, googlemail.com) passes this literal check
    // and is stopped by the UNIQUE companies."signupEmailKey" inside the transaction, translated to the same
    // EMAIL_TAKEN. Both arms have already paid the hash, so that path reveals nothing the literal one does not.
    await this.assertContactFree(input.email, input.phone);

    // D-048: exact milliseconds from the injectable clock, so a test can move past the trial end. M11 Task 4
    // (Ruling M11-a): 3 days until the signup email is verified, which restores creation + TRIAL_DAYS. The
    // company's createdAt is the same instant, so "creation + 7 days" is exact on every clock.
    const now = this.clock.now();
    const trialEndsAt = new Date(now.getTime() + UNVERIFIED_TRIAL_DAYS * DAY_MS);
    // The verification link (M11 Task 4, Ruling M11-e), written in the signup transaction so a committed
    // signup has an email (D-094), so it always has one; sent after the commit, never awaited. A signup
    // while no email provider is configured gets none.
    const provider = this.email.provider();
    const verifyToken = provider ? randomBytes(RESET_TOKEN_BYTES).toString('base64url') : null;
    // Signup implies a login on this device. The client sends no device id on
    // signup, so bind to a generated one; the row and the tokens must agree on
    // it, or the first refresh would read as a replaced session.
    const deviceId = `signup-${randomUUID()}`;
    const sessionVersion = 1;

    try {
      // cross-tenant call 1 of 7 (signup transaction; INSERT only).
      const { company, user } = await this.prisma.unsafeCrossTenantAuth.$transaction(async (tx) => {
        const company = await tx.company.create({
          // D-095: the UNIQUE key is the gate against one mailbox starting a trial per address variant.
          // M15 (C18, D-123): the country follows the company zone, both from one constant (Africa/Nairobi -> KE).
          data: {
            name: input.companyName,
            defaultLocale: input.locale,
            signupEmailKey: emailIdentityKey(input.email),
            timezone: DEFAULT_TIMEZONE,
            country: countryForTimezone(DEFAULT_TIMEZONE),
            createdAt: now,
            signupSource: input.signupSource ?? null,
          },
        });
        await tx.subscription.create({
          data: {
            companyId: company.id,
            // Starts on BASIC: the trial grants full features, and the plan only
            // begins to bite at the first paid period (HANDOVER section 6).
            planId: PlanId.BASIC,
            interval: 'MONTHLY',
            status: 'TRIALING',
            trialEndsAt,
          },
        });
        const user = await tx.user.create({
          data: {
            companyId: company.id,
            // No project exists yet, so the first user has no home project.
            // See Q1 in docs/DECISIONS.md.
            homeProjectId: null,
            role: Role.MANAGEMENT,
            name: input.name,
            email: input.email,
            phone: input.phone ?? null,
            passwordHash,
            locale: input.locale,
            sessionVersion,
            activeDeviceId: deviceId,
            // D-109: signup is the first sign-in, so it records the same last sign-in columns as login.
            ...lastSignInColumns(deviceId, deviceLabel(meta.userAgent), meta),
            // The clock's instant, as the company's: the signup owner is the company's earliest-created
            // MANAGEMENT user (see restoreTrial), and a pinned test clock must not reorder that.
            createdAt: now,
            // M16-g: the versions accepted, at the company's createdAt. Users a manager creates later are
            // covered by this acceptance and keep these NULL. raseed_auth's table-level INSERT on users covers
            // the columns (20261107054430_m0_rls; checked in 20261215190000_m16_legal_acceptance).
            ...(legal ? { termsVersion: legal.terms, privacyVersion: legal.privacy, termsAcceptedAt: now } : {}),
          },
        });
        if (legal) {
          // M17c (T1, C5): the clickwrap record: the version, the user, the time and the IP. raseed_auth holds INSERT
          // only (policy auth_bootstrap, 20261216120000_m17c_terms_refunds), so createMany: no RETURNING to read back.
          await tx.termsAcceptance.createMany({
            data: [{ companyId: company.id, userId: user.id, version: legal.terms, method: 'SIGNUP', acceptedAt: now, ip: meta.ip?.slice(0, LAST_LOGIN_IP_MAX) ?? null }],
          });
        }
        if (verifyToken) {
          await tx.emailVerificationToken.create({
            data: {
              companyId: company.id,
              userId: user.id,
              tokenHash: sha256Hex(verifyToken),
              email: input.email,
              createdAt: now,
              expiresAt: new Date(now.getTime() + VERIFY_LINK_MS),
            },
          });
        }
        return { company, user };
      });

      // D-009: the audit row is written AFTER the auth transaction, from a tenant
      // context opened as the company that now exists. One row covers the three
      // creates (company, subscription, first user); `after` carries the ids so
      // account creation is reconstructable from it. Best-effort -- see
      // auditAuthEvent.
      await this.auditAuthEvent(
        {
          companyId: company.id,
          userId: user.id,
          role: Role.MANAGEMENT,
          homeProjectId: null,
          deviceId,
          requestId: meta.requestId,
          ip: meta.ip,
        },
        {
          action: 'COMPANY_CREATED',
          entity: 'Company',
          entityId: company.id,
          after: {
            companyId: company.id,
            userId: user.id,
            role: Role.MANAGEMENT,
            planId: PlanId.BASIC,
            subscriptionStatus: 'TRIALING',
            trialEndsAt: trialEndsAt.toISOString(),
          },
        },
      );
      if (legal) {
        // M16-g: its own row so the acceptance shows by name in the audit log. Best-effort like the one above:
        // the users columns are the record; this is its trail.
        await this.auditAuthEvent(
          { companyId: company.id, userId: user.id, role: Role.MANAGEMENT, homeProjectId: null, deviceId, requestId: meta.requestId, ip: meta.ip },
          {
            action: 'TERMS_ACCEPTED',
            entity: 'User',
            entityId: user.id,
            after: { termsVersion: legal.terms, privacyVersion: legal.privacy, acceptedAt: now.toISOString() },
          },
        );
      }

      if (verifyToken && provider) {
        this.deliver(provider, { to: input.email, ...verifyEmailEmail(user.locale, this.verifyLink(verifyToken)) }, 'email verification', user.id, meta);
      }

      return this.issue(company, user, deviceId, sessionVersion);
    } catch (error) {
      throw await this.translateUniqueViolation(error, input);
    }
  }

  async login(input: LoginInput, meta: AuthRequestMeta = {}): Promise<AuthResult> {
    // cross-tenant call 2 of 7: the login form has no company selector, so the
    // account must be found across every tenant. This read is the only thing the
    // client does here; the write below is tenant-scoped.
    const isEmail = input.identifier.includes('@');
    const found = await this.prisma.unsafeCrossTenantAuth.user.findFirst({
      where: isEmail ? { email: input.identifier } : { phone: input.identifier },
      include: { company: true },
    });
    const device = deviceLabel(meta.userAgent);

    // M10-d / R6: the per-account limit. The attempt is reserved atomically before any verify, so a
    // concurrent burst cannot outrun the count, and a locked identifier answers the same 429 in the same
    // time whether or not it names an account. One user's email and phone share one key.
    const lockKey = this.accountLock.keyFor('user', found?.id ?? null, input.identifier);
    try {
      await this.accountLock.reserveAttempt(lockKey);
    } catch (error) {
      // O2 (D-109): the refusal that trips the lock, once per window, emails the user and writes the lock row.
      // Started, never awaited, so the 429 leaves at once and in the same time for a known and an unknown identifier.
      if (found && isFirstLockout(error)) this.onAccountLockedSafely(found, input.deviceId, device, meta);
      throw error;
    }

    if (!found) {
      // Burn comparable CPU so a missing account is not detectable by timing.
      await this.passwords.dummyVerify(input.password);
      throw DomainException.unauthenticated(ERROR_CODES.INVALID_CREDENTIALS);
    }

    const ok = await this.passwords.verify(found.passwordHash, input.password);
    if (!ok) {
      this.loginRefused(found, ERROR_CODES.INVALID_CREDENTIALS, input.deviceId, device, meta);
      throw DomainException.unauthenticated(ERROR_CODES.INVALID_CREDENTIALS);
    }

    // Checked after the password so an attacker cannot learn which accounts
    // exist but are deactivated. The reserved attempt stays counted (R6).
    if (!found.active) {
      this.loginRefused(found, ERROR_CODES.ACCOUNT_INACTIVE, input.deviceId, device, meta);
      throw DomainException.unauthenticated(ERROR_CODES.ACCOUNT_INACTIVE);
    }

    // M14-a (D-113): the password is right and the account may sign in, so a hash weaker than the current argon2
    // cost is replaced now, once, for both the plain sign-in and the password step of an enrolled user. Only here:
    // an unknown account, a wrong password and a deactivated account never reach it, so their timing is unchanged.
    await this.upgradePasswordHash(found, input.password, meta.requestId);

    // M14 (O1, D-110): two-step sign-in. The password alone does NOT sign in an enrolled user: apart from the hash
    // upgrade above (which leaves sessionVersion alone, so the challenge below stays valid) nothing is written
    // here (no sessionVersion bump, no device binding, no lock clear, no USER_LOGGED_IN row, no cookie), so a
    // password-only attacker cannot sign the real device out (SESSION_REPLACED). The reserved attempt stays counted:
    // the password and the code share one budget (R10). The answer is a 401 carrying a five-minute challenge bound to
    // this user, company, sessionVersion and device; POST /auth/mfa/verify finishes the sign-in with a code.
    if (found.mfaEnabled) {
      const mfaToken = this.tokens.signMfa({ sub: found.id, cid: found.companyId, sv: found.sessionVersion, did: input.deviceId });
      throw new DomainException(ERROR_CODES.MFA_REQUIRED, HttpStatus.UNAUTHORIZED, { mfaToken });
    }

    // Single active device: bumping sessionVersion invalidates every token already issued, including the other
    // device's (HANDOVER section 5). The company is known now, so this is an ordinary tenant-scoped write.
    return this.completeLogin(found, { deviceId: input.deviceId, device, meta }, (db, columns) =>
      db.user.update({ where: { id: found.id }, data: { sessionVersion: { increment: 1 }, ...columns }, include: { company: true } }),
    );
  }

  /**
   * The success tail every sign-in shares (D-109; M14 Task 7 factored it out of login for the MFA verify, D-110):
   *
   * 1. `bind`, in one tenant transaction: the session write. It bumps `sessionVersion` and writes `columns` (the device
   *    binding and the last sign-in's device and IP, O2/O6, bounded to their columns so no header can fail it), and
   *    returns the bound user with its company. Login's is a plain update; the MFA verify's spends the code and
   *    compare-and-sets `sessionVersion` in the same transaction.
   * 2. The per-account lock is cleared (best effort: the sign-in has committed, so a store fault here must not turn it
   *    into a 500; the lock then runs out with its window).
   * 3. USER_LOGGED_IN, with the device label and `after` (the MFA method), awaited (D-009, ruled at Task 6). A second,
   *    separate transaction: folding it into the bind would make an audit outage a login outage. Deliberately NOT atomic.
   * 4. The tokens for this device.
   */
  private async completeLogin(
    found: LoginCandidate,
    session: { deviceId: string; device: string | null; meta: AuthRequestMeta; after?: Record<string, unknown> },
    bind: (db: TenantDb, columns: SessionColumns) => Promise<SignedInUser>,
  ): Promise<AuthResult> {
    const { deviceId, device, meta } = session;
    const columns: SessionColumns = { activeDeviceId: deviceId, ...lastSignInColumns(deviceId, device, meta) };
    const updated = await this.prisma.runInTenant(
      { companyId: found.companyId, userId: found.id, role: found.role, homeProjectId: found.homeProjectId, deviceId },
      (db) => bind(db, columns),
    );

    await this.clearAccountLock(found.id, meta.requestId);

    await this.auditAuthEvent(this.signInContext(found, deviceId, meta), {
      action: 'USER_LOGGED_IN',
      entity: 'User',
      entityId: found.id,
      after: { device, ...session.after },
    });

    return this.issue(updated.company, updated, deviceId, updated.sessionVersion);
  }

  /**
   * M14 (O1, Ruling M14-g, D-110): `POST /auth/mfa/verify`, the second step for an enrolled user. Answers exactly what
   * login answers (plus `recoveryCodesRemaining` after a recovery code), or:
   * - 401 MFA_TOKEN_INVALID: a challenge that is malformed, expired, for another audience or `typ`, or dead (its user
   *   signed in, out, was reset, deactivated or turned MFA off since: `sessionVersion` moved);
   * - 401 MFA_INVALID_CODE: a wrong, replayed or already-spent code (USER_MFA_FAILED, not awaited);
   * - 429 RATE_LIMITED: the per-account budget, shared with the password step (R10), is spent.
   *
   * The challenge is SINGLE USE. The code is spent (the TOTP step claimed, or the recovery code removed) and the session
   * bound by a compare-and-set on the `sessionVersion` the password step saw, in ONE transaction: of two verifies on one
   * challenge, however many valid codes they carry, exactly one signs in; the other's spend rolls back with it. This
   * closes the platform's "the verify-stage token is reusable for its 5 minutes" gap for tenants.
   */
  async verifyMfa(input: MfaVerifyInput, meta: AuthRequestMeta = {}): Promise<MfaVerifyResult> {
    const ring = tenantMfaKeys();
    let claims: MfaChallengePayload;
    try {
      claims = this.tokens.verifyMfa(input.mfaToken);
    } catch {
      throw mfaTokenInvalid();
    }
    // Shape, before the values reach Postgres as uuid casts (a 500 otherwise).
    if (!UUID_SHAPE.test(claims.cid) || !UUID_SHAPE.test(claims.sub)) throw mfaTokenInvalid();

    // The company comes from the signed challenge, so this is an ordinary tenant context (no cross-tenant read).
    const found = await this.prisma.runInTenant(
      { companyId: claims.cid, userId: claims.sub, role: null, homeProjectId: null, deviceId: claims.did, requestId: meta.requestId, ip: meta.ip },
      (db) => db.user.findFirst({ where: { id: claims.sub }, include: { mfa: true } }),
    );
    if (!found || !found.active || !found.mfaEnabled || found.sessionVersion !== claims.sv) throw mfaTokenInvalid();
    const mfa = found.mfa;
    if (!mfa?.totpSecretEnc || !mfa.totpEnabledAt) throw mfaTokenInvalid();

    const device = deviceLabel(meta.userAgent);
    await this.reserveAccountAttempt(found, claims.did, meta);

    const method = input.code !== undefined ? ('totp' as const) : ('recovery' as const);
    const refused = () => this.mfaCodeRefused(found, method, claims.did, meta);

    let step: bigint | null = null;
    let reencrypted: string | undefined;
    if (method === 'totp') {
      const { plain, stale } = readTenantSecret(mfa.totpSecretEnc, ring, found.id);
      const result = verifyTotp(plain, input.code!, this.clock.now().getTime(), mfa.totpLastStep);
      if (!result.ok) throw refused();
      step = result.step;
      // D-110 rotation: a secret read under TENANT_MFA_KEY_PREVIOUS is written back under the current key.
      if (stale) reencrypted = encryptKeyedSecret(plain, ring.current, found.id);
    }
    const recoveryHash = method === 'recovery' ? hashRecoveryCode(input.recoveryCode!) : null;

    let remaining: number | undefined;
    let result: AuthResult;
    try {
      result = await this.completeLogin(found, { deviceId: claims.did, device, meta, after: { mfa: method } }, async (db, columns) => {
        // The spend first (user_mfa, then users: the lock order in tenant-mfa.ts).
        if (step !== null) {
          if (!(await claimTotpStep(db, found.id, step, reencrypted))) throw new MfaCodeRefused();
        } else {
          const left = await spendRecoveryCode(db, found.id, recoveryHash!);
          if (left === null) throw new MfaCodeRefused();
          remaining = left;
        }
        // The compare-and-set that makes the challenge single use. A loser throws, which rolls its spend back.
        const { count } = await db.user.updateMany({
          where: { id: found.id, sessionVersion: claims.sv, active: true, mfaEnabled: true },
          data: { sessionVersion: { increment: 1 }, ...columns },
        });
        if (count !== 1) throw mfaTokenInvalid();
        return db.user.findUniqueOrThrow({ where: { id: found.id }, include: { company: true } });
      });
    } catch (error) {
      if (error instanceof MfaCodeRefused) throw refused();
      throw error;
    }

    if (remaining === undefined) return result;
    await this.auditAuthEvent(this.signInContext(found, claims.did, meta), {
      action: 'USER_RECOVERY_CODE_USED',
      entity: 'User',
      entityId: found.id,
      after: { remaining, device },
    });
    return { ...result, recoveryCodesRemaining: remaining };
  }

  /**
   * M14 (D-110, R10): spends one unit of the account's per-account budget before an MFA code or a signed-in user's
   * current password is checked, the budget the password step spends (one budget for all, so a guesser cannot get ten
   * passwords AND ten codes a window, nor guess passwords through change-password). A lock tripped here emails and
   * audits exactly as one tripped by the sign-in (O2, D-109). Used by the sign-in verify step, change-password and
   * the /me/mfa routes (MfaService).
   */
  async reserveAccountAttempt(found: LoginCandidate, deviceId: string, meta: AuthRequestMeta): Promise<void> {
    try {
      await this.accountLock.reserveAttempt(this.accountLock.keyFor('user', found.id, ''));
    } catch (error) {
      if (isFirstLockout(error)) this.onAccountLockedSafely(found, deviceId, deviceLabel(meta.userAgent), meta);
      throw error;
    }
  }

  /**
   * M14 (D-110): a refused MFA code (wrong, replayed or spent) for a known account: USER_MFA_FAILED with the method
   * and the device label, not awaited, as a system actor; never the code itself. Returns the 401 to throw.
   */
  mfaCodeRefused(found: LoginCandidate, method: 'totp' | 'recovery', deviceId: string, meta: AuthRequestMeta): DomainException {
    this.signInRowSafely(found, { action: 'USER_MFA_FAILED', after: { method, device: deviceLabel(meta.userAgent) } }, deviceId, meta);
    return mfaCodeInvalid();
  }

  /** M14 (D-110): a successful code ends the account's failed-attempt count (best-effort, as after a sign-in). */
  async codeAccepted(userId: string, requestId: string | undefined): Promise<void> {
    await this.clearAccountLock(userId, requestId);
  }

  /**
   * O2 (D-109): a refused sign-in for an account that exists is audited as USER_LOGIN_FAILED under its company,
   * with the IP, the device id and label, and the reason. A system actor (actorId null): who typed it is unknown.
   * Never the typed identifier or password. An unknown identifier writes nothing: audit_logs needs a company, and
   * the account lock bounds these rows to AUTH_ACCOUNT_FAIL_LIMIT per account per window. Not awaited (timing).
   */
  private loginRefused(
    found: LoginCandidate,
    reason: typeof ERROR_CODES.INVALID_CREDENTIALS | typeof ERROR_CODES.ACCOUNT_INACTIVE,
    deviceId: string,
    device: string | null,
    meta: AuthRequestMeta,
  ): void {
    this.signInRowSafely(found, { action: 'USER_LOGIN_FAILED', after: { reason, device } }, deviceId, meta);
  }

  /**
   * Starts one sign-in row for a known account (a refusal: USER_LOGIN_FAILED, USER_MFA_FAILED), not awaited, as a
   * system actor. Runs only for a known account, so a synchronous throw on the way in would turn that account's 401
   * into a 500 while an unknown identifier still gets the 401: an enumeration oracle (Task 6 review). Whatever happens
   * here, the caller's answer is unchanged; a failure is logged by action, user id and request id only.
   */
  private signInRowSafely(
    found: LoginCandidate,
    entry: { action: 'USER_LOGIN_FAILED' | 'USER_MFA_FAILED'; after: Record<string, string | null> },
    deviceId: string,
    meta: AuthRequestMeta,
  ): void {
    try {
      this.inBackground(
        this.auditAuthEvent(this.signInContext(found, deviceId, meta), {
          action: entry.action,
          entity: 'User',
          entityId: found.id,
          actorId: null,
          after: entry.after,
        }),
      );
    } catch (error) {
      this.logger.error(`[${meta.requestId ?? 'no-request-id'}] the ${entry.action} row for user ${found.id} was not started`, safeTrace(error));
    }
  }

  /**
   * O2 (D-109): the per-account lock has just tripped for a known account. Writes USER_LOGIN_LOCKED and, for an
   * active user with an email, sends accountLockedEmail through the fire-and-forget `deliver`. Neither is awaited:
   * the 429 must not wait on the provider or the database, nor take longer than an unknown identifier's.
   * A phone-only or deactivated user gets the row and no email.
   */
  private onAccountLocked(found: LoginCandidate, deviceId: string, device: string | null, meta: AuthRequestMeta): void {
    this.inBackground(
      this.auditAuthEvent(this.signInContext(found, deviceId, meta), {
        action: 'USER_LOGIN_LOCKED',
        entity: 'User',
        entityId: found.id,
        actorId: null,
        after: { device },
      }),
    );
    const provider = this.email.provider();
    if (!provider || !found.email || !found.active) return;
    const env = getEnv();
    const facts = { attempts: env.AUTH_ACCOUNT_FAIL_LIMIT, minutes: Math.ceil(env.AUTH_ACCOUNT_FAIL_TTL / 60), ip: meta.ip };
    this.deliver(provider, { to: found.email, ...accountLockedEmail(found.locale, facts) }, 'account locked', found.id, meta);
  }

  /**
   * `onAccountLocked` runs only for a known account, so anything it throws would turn that account's 429 into a 500
   * while an unknown identifier still gets the 429: an enumeration oracle. Whatever happens, the caller rethrows the
   * original 429. Logged by user id and request id only.
   */
  private onAccountLockedSafely(found: LoginCandidate, deviceId: string, device: string | null, meta: AuthRequestMeta): void {
    try {
      this.onAccountLocked(found, deviceId, device, meta);
    } catch (error) {
      this.logger.error(`[${meta.requestId ?? 'no-request-id'}] the lockout notice for user ${found.id} was not started`, safeTrace(error));
    }
  }

  /** The tenant context a sign-in row is written in: the account's company, the request's device, IP and id. */
  private signInContext(found: LoginCandidate, deviceId: string, meta: AuthRequestMeta): Omit<TenantContext, 'db'> {
    return {
      companyId: found.companyId,
      userId: found.id,
      role: found.role,
      homeProjectId: found.homeProjectId,
      deviceId,
      requestId: meta.requestId,
      ip: meta.ip,
    };
  }

  /**
   * Writes one audit row for an auth event in its own tenant transaction, after the
   * authentication write has committed. This is D-009's second design, chosen over
   * granting `raseed_auth` a scoped INSERT on `audit_logs`: giving the
   * pre-authentication role any write access to the audit trail is a worse trade
   * than a best-effort row, and D-003's whole argument is that this role's surface
   * stays minimal. The cost D-009 names is real -- a crash between the two loses the
   * row.
   *
   * DELIBERATELY SWALLOWS EVERY FAILURE. A user who cannot log in because an audit
   * insert failed is a worse outcome than a missing audit row, so this logs at error
   * level and returns. Do not "fix" this into a rethrow, and do not move the call
   * inside the transaction it follows: both turn an audit fault into an
   * authentication outage. It is covered by a unit test for exactly that reason.
   */
  private async auditAuthEvent(context: Omit<TenantContext, 'db'>, entry: AuditEntry): Promise<void> {
    try {
      await this.prisma.runInTenant(context, () => this.audit.record(entry));
    } catch (error) {
      this.logger.error(
        `[${context.requestId ?? 'no-request-id'}] audit row ${entry.action} for company ${context.companyId} was not written`,
        // Never the raw message: a Prisma error's prints the call's argument values (M9).
        safeTrace(error),
      );
    }
  }

  /**
   * M14-a (D-113): stores a hash at the current argon2 cost when the one that just verified is weaker
   * (`PasswordService.needsRehash`). Compare-and-set on the old hash, so a password changed or reset between the
   * verify and this write is never overwritten with the old password. Never touches `sessionVersion`. Best effort: a
   * failure is logged (never the hash or the password) and the sign-in goes on; the next one tries again.
   */
  private async upgradePasswordHash(found: LoginCandidate & Pick<User, 'passwordHash'>, plain: string, requestId: string | undefined): Promise<void> {
    if (!this.passwords.needsRehash(found.passwordHash)) return;
    try {
      const passwordHash = await this.passwords.hash(plain);
      const { count } = await this.prisma.runInTenant(
        { companyId: found.companyId, userId: found.id, role: found.role, homeProjectId: found.homeProjectId, requestId },
        (db) => db.user.updateMany({ where: { id: found.id, passwordHash: found.passwordHash }, data: { passwordHash } }),
      );
      // The hash moved between the verify and this write (a change or reset): theirs stands, nothing to upgrade.
      if (count === 0) this.logger.warn(`[${requestId ?? 'no-request-id'}] the password hash of user ${found.id} changed during sign-in; not upgraded`);
    } catch (error) {
      this.logger.error(`[${requestId ?? 'no-request-id'}] the password hash of user ${found.id} was not upgraded`, safeTrace(error));
    }
  }

  /**
   * M10-d: a password reset or change ends the user's failed-login lock, the way out of a lock an attacker
   * keeps renewing. After the commit and best-effort, like the audit row: the password has changed, so a
   * store fault here must not turn that into a 500 (and spend a reset link for nothing). It is logged; the
   * lock then simply runs out with its window.
   */
  private async clearAccountLock(userId: string, requestId: string | undefined): Promise<void> {
    try {
      await this.accountLock.clear(this.accountLock.keyFor('user', userId, ''));
    } catch (error) {
      this.logger.error(`[${requestId ?? 'no-request-id'}] the failed-login count for user ${userId} was not cleared`, safeTrace(error));
    }
  }

  /**
   * Mints a new access token from a refresh token. Deliberately does NOT bump
   * sessionVersion: that value is the single-device kill switch, and moving it
   * on every refresh would invalidate the caller's own cookie and make two
   * concurrent refreshes race each other out of a valid session.
   *
   * The company comes from the signed cookie, so this is an ordinary tenant
   * context rather than a use of the cross-tenant client.
   */
  async refresh(refreshToken: string | undefined): Promise<AuthResult> {
    if (!refreshToken) throw DomainException.unauthenticated();

    let payload: RefreshPayload;
    try {
      payload = this.tokens.verifyRefresh(refreshToken);
    } catch {
      // Expired, tampered, or an access token presented in the cookie.
      throw DomainException.unauthenticated();
    }
    // Shape check, not just presence: a validly signed token with a malformed cid
    // would otherwise reach Prisma and surface as a 500 instead of a 401.
    if (typeof payload.cid !== 'string' || !UUID_SHAPE.test(payload.cid)) {
      throw DomainException.unauthenticated();
    }

    const user = await this.prisma.runInTenant(
      { companyId: payload.cid, userId: payload.sub, role: null, homeProjectId: null },
      (db) => db.user.findFirst({ where: { id: payload.sub }, include: { company: true } }),
    );
    if (!user) throw DomainException.unauthenticated();
    if (!user.active) throw DomainException.unauthenticated(ERROR_CODES.ACCOUNT_INACTIVE);

    // sessionVersion is the real check: any later login or logout moves it and
    // kills this cookie. The device comparison is only a consistency check --
    // both values were written by the same login, so it passes for any holder of
    // the cookie, and a request-supplied device id would not help since the id is
    // readable from the JWT. It is NOT a theft defence. Residual risk: a refresh
    // cookie exfiltrated from a device works from any device until the next login
    // or logout. Rotation with reuse detection is the follow-up (DECISIONS D-005).
    if (user.sessionVersion !== payload.sv || user.activeDeviceId !== payload.did) {
      throw DomainException.unauthenticated(ERROR_CODES.SESSION_REPLACED);
    }

    return this.issue(user.company, user, payload.did, user.sessionVersion);
  }

  /**
   * M8 Task 9 / R10: the signed-in user's own password change. Returns fresh tokens for the calling device
   * (the controller sets its refresh cookie); every other token dies with the sessionVersion bump.
   *
   * Runs as a @ManualTenantTransaction route, mirroring login: one tenant transaction verifies the session
   * (allowed while the password must change), compares the current password, and writes the hash, the
   * cleared flag and the sessionVersion increment together; the audit row follows in its own transaction
   * through the D-009 swallow path, so an audit fault never fails a change that has committed.
   */
  async changePassword(
    auth: AccessPayload,
    context: Omit<TenantContext, 'db'>,
    input: ChangePasswordInput,
    userAgent?: string,
  ): Promise<AuthResult> {
    await this.assertNotBreached(input.newPassword);
    // Hashed before the transaction: argon2 depends on nothing the transaction reads, and paying it on
    // both arms keeps a wrong current password from answering faster than a right one.
    const passwordHash = await this.passwords.hash(input.newPassword);

    const updated = await this.prisma.runInTenant(context, async (db) => {
      await TenantSessionCheck.verify(db, auth, undefined, { allowPasswordChangeRequired: true });
      const row = await db.user.findUniqueOrThrow({ where: { id: auth.sub } });
      // M14 (D-110): reserve, then verify, as login does: a stolen session is not an unbudgeted password oracle.
      // The unit is spent even if this transaction rolls back (the store is outside it); a correct change clears it.
      // The user agent goes in too, so a lock tripped here carries the device on its row and email (O2, D-109).
      await this.reserveAccountAttempt(row, auth.did, { ip: context.ip, requestId: context.requestId, userAgent });
      if (!(await this.passwords.verify(row.passwordHash, input.currentPassword))) {
        throw DomainException.unauthenticated(ERROR_CODES.WRONG_CURRENT_PASSWORD);
      }
      // Conditional on the version verify just read: of two concurrent changes from one session, the
      // second finds the version moved and is SESSION_REPLACED instead of minting a second set of tokens.
      const { count } = await db.user.updateMany({
        where: { id: auth.sub, sessionVersion: auth.sv },
        data: { passwordHash, mustChangePassword: false, sessionVersion: { increment: 1 } },
      });
      if (count !== 1) throw DomainException.unauthenticated(ERROR_CODES.SESSION_REPLACED);
      // Final review I1: a reset link requested before the change dies with it, in the same transaction
      // (after the user row is locked by the update above: the lock order forgot and reset use).
      await db.passwordResetToken.updateMany({ where: { userId: auth.sub, usedAt: null }, data: { usedAt: this.clock.now() } });
      return db.user.findUniqueOrThrow({ where: { id: auth.sub }, include: { company: true } });
    });

    // D-009: after the commit, best-effort. Never the password or the hash.
    await this.auditAuthEvent(context, { action: 'USER_PASSWORD_CHANGED', entity: 'User', entityId: auth.sub });
    await this.clearAccountLock(auth.sub, context.requestId);

    // Final review I3 / checklist 08 item 9: the out-of-band notice, as after a reset link. Sent after the
    // commit and never awaited, so it cannot fail or slow the change; a user without an email gets none.
    const provider = this.email.provider();
    if (provider && updated.email) {
      this.deliver(provider, { to: updated.email, ...passwordChangedEmail(updated.locale) }, 'password changed', updated.id, {
        requestId: context.requestId,
        ip: context.ip,
      });
    }

    return this.issue(updated.company, updated, auth.did, updated.sessionVersion);
  }

  /**
   * M8 Task 11 (R8, R9): POST /auth/forgot-password. Resolves with nothing whatever the address, so the
   * controller always answers 202 {}: a registered, unknown, deactivated or phone-only address, and an unset
   * provider, look the same from outside.
   *
   * Timing: every arm pays one `dummyVerify` (the argon2 cost login's miss arm pays), and the email is sent
   * after the response, never awaited, so the provider's network time cannot tell the arms apart. The
   * residual difference is the one short tenant transaction that writes the token (Sub-ruling T11-b).
   *
   * Every failure after the lookup (the token write, the send) is logged at error level and swallowed: a
   * 500 only for registered addresses would itself be an oracle. Neither the token nor the link is logged.
   */
  async forgotPassword(input: ForgotPasswordInput, meta: AuthRequestMeta = {}): Promise<void> {
    // cross-tenant call 5 of 7: the form has no company selector, as login's does not. Read only.
    const found = await this.prisma.unsafeCrossTenantAuth.user.findFirst({
      where: { email: input.email },
      select: { id: true, companyId: true, role: true, homeProjectId: true, active: true, locale: true, email: true },
    });
    await this.passwords.dummyVerify(input.email);
    if (!found || !found.active || !found.email) return;

    const provider = this.email.provider();
    if (!provider) {
      // R9: no provider configured (staging until a domain exists). Nothing to send, so no token either.
      this.logger.warn(`[${meta.requestId ?? 'no-request-id'}] forgot-password: EMAIL_PROVIDER is unset; no email sent`);
      return;
    }

    const token = randomBytes(RESET_TOKEN_BYTES).toString('base64url');
    const now = this.clock.now();
    try {
      await this.prisma.runInTenant(
        { companyId: found.companyId, userId: found.id, role: found.role, homeProjectId: found.homeProjectId, requestId: meta.requestId, ip: meta.ip },
        async (db) => {
          // Serialises two concurrent requests for one user, so the second's void sees the first's token
          // and at most one link is ever live.
          await db.$executeRaw`SELECT 1 FROM users WHERE id = ${found.id}::uuid FOR UPDATE`;
          // A new request voids the earlier unused links (globals), so only the newest one works.
          await db.passwordResetToken.updateMany({ where: { userId: found.id, usedAt: null }, data: { usedAt: now } });
          await db.passwordResetToken.create({
            data: {
              companyId: found.companyId,
              userId: found.id,
              tokenHash: sha256Hex(token),
              createdAt: now,
              expiresAt: new Date(now.getTime() + RESET_LINK_MS),
            },
          });
        },
      );
    } catch (error) {
      this.logger.error(
        `[${meta.requestId ?? 'no-request-id'}] forgot-password: the reset token for user ${found.id} was not written`,
        // The name and code only: a Prisma message can echo the arguments, which hold the digest.
        error instanceof Prisma.PrismaClientKnownRequestError ? `${error.name} ${error.code}` : error instanceof Error ? error.name : 'error',
      );
      return;
    }

    const link = `${getEnv().PUBLIC_WEB_URL.replace(/\/+$/, '')}/reset-password?token=${token}`;
    this.deliver(provider, { to: found.email, ...passwordResetEmail(found.locale, link) }, 'password reset', found.id, meta);
  }

  /**
   * M8 Task 11 (R10): POST /auth/reset-password. Spends the link and sets the new password; every device is
   * signed out (sessionVersion moves) and a temporary password's forced change is cleared. Any link that is
   * unknown, used, voided, expired, or whose user is deactivated answers 400 RESET_LINK_INVALID, never 500.
   *
   * The token row is read by digest across tenants (call 6), then ONE tenant transaction claims it with a
   * conditional update (`usedAt` still null, not yet expired), so of two concurrent uses exactly one wins,
   * and writes the hash, the cleared flag and the sessionVersion bump. The audit row and the "password
   * changed" email follow after the commit and can fail without undoing it.
   */
  async resetPassword(input: ResetPasswordInput, meta: AuthRequestMeta = {}): Promise<void> {
    await this.assertNotBreached(input.newPassword);
    // Hashed first, on every arm: an unknown link should not answer faster than a valid one.
    const passwordHash = await this.passwords.hash(input.newPassword);

    // cross-tenant call 6 of 7: the reset form has no tenant; the digest is unique across companies. Read only.
    const row = await this.prisma.unsafeCrossTenantAuth.passwordResetToken.findUnique({
      where: { tokenHash: sha256Hex(input.token) },
      select: { id: true, companyId: true, userId: true, usedAt: true, expiresAt: true, user: { select: { role: true, homeProjectId: true } } },
    });
    const now = this.clock.now();
    if (!row || row.usedAt !== null || row.expiresAt.getTime() <= now.getTime()) throw resetLinkInvalid();

    const context = {
      companyId: row.companyId,
      userId: row.userId,
      role: row.user.role,
      homeProjectId: row.user.homeProjectId,
      requestId: meta.requestId,
      ip: meta.ip,
    };
    const user = await this.prisma.runInTenant(context, async (db) => {
      // The user row first, as forgotPassword locks it first: one lock order for both, so a reset racing a
      // new forgot request for the same user waits instead of deadlocking (40P01 would surface as a 500).
      await db.$executeRaw`SELECT 1 FROM users WHERE id = ${row.userId}::uuid FOR UPDATE`;
      // The claim. Conditional on the state read above, so a concurrent use, a newer request that voided
      // this link, or an expiry in between leaves count 0.
      const claimed = await db.passwordResetToken.updateMany({
        where: { id: row.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) throw resetLinkInvalid();
      const current = await db.user.findUnique({ where: { id: row.userId }, select: { active: true } });
      // Throwing rolls the claim back; the link stays refused while the user is inactive.
      if (!current?.active) throw resetLinkInvalid();
      // Any other link of this user dies with the reset.
      await db.passwordResetToken.updateMany({ where: { userId: row.userId, usedAt: null }, data: { usedAt: now } });
      return db.user.update({
        where: { id: row.userId },
        data: { passwordHash, mustChangePassword: false, sessionVersion: { increment: 1 }, activeDeviceId: null },
        select: { id: true, email: true, locale: true },
      });
    });

    // D-009: after the commit, best-effort. Never the token, the password or the hash.
    await this.auditAuthEvent(context, {
      action: 'USER_PASSWORD_CHANGED',
      entity: 'User',
      entityId: user.id,
      after: { via: 'RESET_LINK' },
    });
    await this.clearAccountLock(user.id, meta.requestId);

    const provider = this.email.provider();
    if (provider && user.email) {
      this.deliver(provider, { to: user.email, ...passwordChangedEmail(user.locale) }, 'password changed', user.id, meta);
    }
  }

  /**
   * M11 Task 4 (gap 9, Rulings M11-a, M11-e): POST /auth/verify-email. Mirrors resetPassword's consume path: the
   * row is read by digest across tenants (call 7), then ONE tenant transaction claims it with a conditional
   * update, marks the user verified, spends the user's other unspent links and, for the signup owner of a
   * company that has never paid, restores the trial (restoreTrial). The EMAIL_VERIFIED audit row follows after
   * the commit (D-009). Never issues tokens or a session.
   *
   * Refused, all with one 400 VERIFICATION_TOKEN_INVALID and one body: an unknown digest, a used or replaced
   * link, one at or past its 48 hours, one whose address is no longer the user's email (Ruling M11-e), and one
   * whose user is deactivated. Every pre-transaction refusal leaves at one point after one read, so they cost the
   * same. A valid, unspent link of a user who is already verified answers 200 and changes nothing but the link.
   *
   * Returns `trialRestored`: true only when restoreTrial wrote a trial end that is still ahead, so the verify page
   * says "your trial is restored" only when it is.
   */
  async verifyEmail(input: VerifyEmailInput, meta: AuthRequestMeta = {}): Promise<{ trialRestored: boolean }> {
    // cross-tenant call 7 of 7: the verify page has no tenant; the digest is unique across companies. Read only.
    const row = await this.prisma.unsafeCrossTenantAuth.emailVerificationToken.findUnique({
      where: { tokenHash: sha256Hex(input.token) },
      select: {
        id: true,
        companyId: true,
        userId: true,
        email: true,
        usedAt: true,
        expiresAt: true,
        user: { select: { role: true, homeProjectId: true, active: true, email: true } },
      },
    });
    const now = this.clock.now();
    if (
      !row ||
      row.usedAt !== null ||
      row.expiresAt.getTime() <= now.getTime() ||
      !row.user.active ||
      row.user.email !== row.email
    ) {
      throw verificationTokenInvalid();
    }

    const context = {
      companyId: row.companyId,
      userId: row.userId,
      role: row.user.role,
      homeProjectId: row.user.homeProjectId,
      requestId: meta.requestId,
      ip: meta.ip,
    };
    const outcome = await this.prisma.runInTenant(context, async (db) => {
      // The user row first, as resend locks it first: one lock order, so the two never deadlock.
      await db.$executeRaw`SELECT 1 FROM users WHERE id = ${row.userId}::uuid FOR UPDATE`;
      // The claim. Conditional on the state read above, so a concurrent use, a resend that replaced this link,
      // or an expiry in between leaves count 0.
      const claimed = await db.emailVerificationToken.updateMany({
        where: { id: row.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
      });
      if (claimed.count !== 1) throw verificationTokenInvalid();
      const current = await db.user.findUnique({ where: { id: row.userId }, select: { active: true, email: true, emailVerifiedAt: true, locale: true } });
      // Re-checked under the lock; throwing rolls the claim back.
      if (!current?.active || current.email !== row.email) throw verificationTokenInvalid();
      // Any other unspent link of this user dies with this one.
      await db.emailVerificationToken.updateMany({ where: { userId: row.userId, usedAt: null }, data: { usedAt: now } });
      if (current.emailVerifiedAt !== null) return { verified: false as const };
      await db.user.update({ where: { id: row.userId }, data: { emailVerifiedAt: now } });
      const trialEndsAt = await this.restoreTrial(db, row.userId, now);
      // M26: the welcome goes to the signup owner verifying the address the company signed up with, and no one else.
      const owner = await this.signupOwner(db);
      const company = await db.company.findUnique({ where: { id: row.companyId }, select: { signupEmailKey: true } });
      const welcome = owner?.id === row.userId && company?.signupEmailKey != null && emailIdentityKey(row.email) === company.signupEmailKey;
      return { verified: true as const, trialEndsAt, welcome, locale: current.locale };
    });

    // D-009: after the commit, best-effort. Ids only: never the address or the token.
    if (outcome.verified) {
      await this.auditAuthEvent(context, {
        action: 'EMAIL_VERIFIED',
        entity: 'User',
        entityId: row.userId,
        after: { trialEndsAt: outcome.trialEndsAt?.toISOString() ?? null },
      });
      // M26: after the commit; `deliver` never awaits or throws, so a failed send cannot fail the verification.
      const provider = this.email.provider();
      if (outcome.welcome && provider) {
        const helpUrl = `${getEnv().PUBLIC_WEB_URL.replace(/\/+$/, '')}/help/getting-started`;
        this.deliver(provider, { to: row.email, ...welcomeEmail(outcome.locale, helpUrl) }, 'welcome', row.userId, meta);
      }
    }
    return { trialRestored: outcome.verified && outcome.trialEndsAt !== null && outcome.trialEndsAt.getTime() > now.getTime() };
  }

  /**
   * Ruling M11-a: the signup owner's verification restores the trial to company creation + TRIAL_DAYS, only while
   * the company has never paid (`periodEndsAt` null) and is TRIALING or READ_ONLY. The status is re-resolved from a
   * TRIALING row with the new end (the state machine alone never leaves READ_ONLY), so a lapsed company whose new
   * end is still ahead is TRIALING again, and one past it stays READ_ONLY. Written compare-and-set on the status
   * and period end read, as SubscriptionService.current() writes; a status change is audited as current() audits
   * it, with `source: 'email-verified'`. Never shortens a trial that already ends later. Returns the trial end it
   * wrote, or null when nothing applied.
   *
   * THE SIGNUP OWNER (controller ruling P2): the company's earliest-created MANAGEMENT user, by `createdAt` then
   * id, inactive users included. There is no explicit marker in the schema; the COMPANY_CREATED audit row names
   * the user, but it is best-effort (D-009) and may be missing, so it is not authoritative. Signup creates exactly
   * one user, a MANAGEMENT one stamped with the company's own creation instant, so it is always the earliest. A
   * deactivated owner still holds the place, so deactivating it promotes nobody (and a deactivated user cannot
   * verify). Users a manager, the pilot loader or migrate-pilot created are later, so their verification changes
   * nothing here (Ruling M11-d).
   */
  private async restoreTrial(db: TenantContext['db'], userId: string, now: Date): Promise<Date | null> {
    const owner = await this.signupOwner(db);
    if (owner?.id !== userId) return null;
    const company = await db.company.findUniqueOrThrow({ where: { id: owner.companyId }, select: { createdAt: true } });
    const restored = new Date(company.createdAt.getTime() + TRIAL_DAYS * DAY_MS);

    // Compare-and-set, re-read and retried once on a lost write, as SubscriptionService.current() does: a request
    // that writes the clock's lapse (TRIALING -> READ_ONLY) between this read and this write must not cost the
    // owner the restore (the user is verified in this transaction, so no later link could bring it back). A
    // concurrent payment sets periodEndsAt, so the re-read stops at the "never paid" check and leaves the row to it.
    for (let attempt = 0; attempt < 2; attempt++) {
      const sub = await db.subscription.findFirst({
        select: { id: true, status: true, trialEndsAt: true, periodEndsAt: true, graceEndsAt: true },
      });
      if (!sub || sub.periodEndsAt !== null || (sub.status !== 'TRIALING' && sub.status !== 'READ_ONLY')) return null;
      const trialEndsAt = sub.trialEndsAt && sub.trialEndsAt.getTime() > restored.getTime() ? sub.trialEndsAt : restored;
      const resolved = resolveSubscription({ status: 'TRIALING', trialEndsAt, periodEndsAt: null, graceEndsAt: null, cancelsAt: null }, now);

      const { count } = await db.subscription.updateMany({
        where: { id: sub.id, status: sub.status, periodEndsAt: null },
        data: { trialEndsAt, status: resolved.status, graceEndsAt: resolved.graceEndsAt },
      });
      if (count !== 1) continue;
      if (resolved.status !== sub.status) {
        await this.audit.record({
          action: 'SUBSCRIPTION_STATUS_CHANGED',
          entity: 'Subscription',
          entityId: sub.id,
          actorId: null,
          before: { status: sub.status, graceEndsAt: sub.graceEndsAt?.toISOString() ?? null },
          // Back to TRIALING is the verification's doing; a move to READ_ONLY (verified after creation + 7 days,
          // with the lapse not yet written) is the clock's, as current() would have recorded it.
          after: {
            status: resolved.status,
            graceEndsAt: resolved.graceEndsAt?.toISOString() ?? null,
            source: resolved.status === 'READ_ONLY' ? 'clock' : 'email-verified',
          },
        });
      }
      return trialEndsAt;
    }
    return null;
  }

  /**
   * The company's signup owner (controller ruling P2): its earliest-created MANAGEMENT user, by `createdAt` then
   * id, inactive users included. Runs in the caller's tenant transaction. See restoreTrial for why.
   */
  private signupOwner(db: TenantContext['db']): Promise<{ id: string; companyId: string } | null> {
    return db.user.findFirst({
      where: { role: Role.MANAGEMENT },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, companyId: true },
    });
  }

  /**
   * Controller Ruling R3: what GET /me tells the web about the trial-restoring verification, for the banner.
   * - `'available'`: the user is the signup owner, unverified, has an email, the company has never paid
   *   (`periodEndsAt` null) and is TRIALING or READ_ONLY (the only states a verification restores, M11-a), and
   *   creation + TRIAL_DAYS is still ahead (verifying would bring the company back or keep it writable).
   * - `'phone-only'`: the signup owner, no email, never paid (no SMS channel; paying is the way). Signup can no
   *   longer create this (D-094 requires an email); it exists for owners who signed up phone-only before that.
   * - `null` otherwise, for every other user.
   * `status` is the resolved status /me reports. Runs in the request's tenant transaction.
   */
  async trialVerification(
    db: TenantContext['db'],
    userId: string,
    subscription: { status: string; periodEndsAt: Date | null } | null,
  ): Promise<TrialVerification> {
    if (!subscription || subscription.periodEndsAt !== null) return null;
    const owner = await this.signupOwner(db);
    if (owner?.id !== userId) return null;
    const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, emailVerifiedAt: true } });
    if (!user.email) return 'phone-only';
    if (user.emailVerifiedAt !== null) return null;
    if (subscription.status !== 'TRIALING' && subscription.status !== 'READ_ONLY') return null;
    const company = await db.company.findUniqueOrThrow({ where: { id: owner.companyId }, select: { createdAt: true } });
    return company.createdAt.getTime() + TRIAL_DAYS * DAY_MS > this.clock.now().getTime() ? 'available' : null;
  }

  /**
   * M11 Task 4: POST /me/verification-email, the banner's resend. A new link to the user's CURRENT email; every
   * earlier unspent link is spent first (Ruling M11-e). 409 EMAIL_NOT_SET without an email (Ruling M11-c, no SMS
   * channel), 409 ALREADY_VERIFIED once verified, 429 RATE_LIMITED past 3 sends an hour per user.
   *
   * Controller Ruling R4: the signup owner's alone (only its verification restores anything); any other user is
   * 403 FORBIDDEN, before anything else is looked at.
   *
   * A @ManualTenantTransaction route, as change-password: one tenant transaction checks the session, locks the
   * user row, and replaces the links; the email is sent after the commit, never awaited, so a link that was
   * rolled back is never mailed. The limit counts in the shared rate-limit store (D-085) under
   * `verify-resend:user:<id>`, a fixed one-hour window opened by the first send. It is counted after every
   * refusal and after the provider check, so the 403s, the 409s and a send with no provider configured spend
   * nothing.
   */
  async resendVerification(auth: AccessPayload, context: Omit<TenantContext, 'db'>): Promise<void> {
    const provider = this.email.provider();
    const token = randomBytes(RESET_TOKEN_BYTES).toString('base64url');
    const user = await this.prisma.runInTenant(context, async (db) => {
      await TenantSessionCheck.verify(db, auth);
      await db.$executeRaw`SELECT 1 FROM users WHERE id = ${auth.sub}::uuid FOR UPDATE`;
      const found = await db.user.findUniqueOrThrow({
        where: { id: auth.sub },
        select: { id: true, companyId: true, email: true, locale: true, emailVerifiedAt: true },
      });
      if ((await this.signupOwner(db))?.id !== found.id) throw DomainException.forbidden();
      if (!found.email) throw DomainException.conflict(ERROR_CODES.EMAIL_NOT_SET);
      if (found.emailVerifiedAt !== null) throw DomainException.conflict(ERROR_CODES.ALREADY_VERIFIED);
      if (!provider) return null;
      const sends = await this.rateLimits.hit(`verify-resend:user:${found.id}`, RESEND_WINDOW_MS);
      if (sends > RESEND_LIMIT) throw new DomainException(ERROR_CODES.RATE_LIMITED, HttpStatus.TOO_MANY_REQUESTS);
      await this.replaceVerificationLinks(db, { id: found.id, companyId: found.companyId, email: found.email }, token);
      return { id: found.id, email: found.email, locale: found.locale };
    });

    if (!provider || !user) {
      // As forgot-password (R9): no provider configured, so nothing to send and no link either.
      this.logger.warn(`[${context.requestId ?? 'no-request-id'}] verification resend: EMAIL_PROVIDER is unset; no email sent`);
      return;
    }
    this.deliver(provider, { to: user.email, ...verifyEmailEmail(user.locale, this.verifyLink(token)) }, 'email verification', user.id, {
      requestId: context.requestId,
      ip: context.ip,
    });
  }

  /**
   * M16 Task 5 (Ruling M16-h): a manager changed `target`'s email from `oldEmail` to `email` (UsersService.update).
   * Runs in the CALLER's tenant transaction (`db`): every unspent verification link of the user is spent (it named
   * the old address, which verifyEmail already refuses), and, when a provider is configured and the user is active (a
   * link is refused for an inactive one), a new link is bound to the new address, as resendVerification binds one.
   *
   * Returns what to send once that transaction has COMMITTED, never before (a rolled-back change must mail nothing),
   * or null when there is nothing to send. The sends are this class's (`deliver`, D-090), each on its own: first a
   * notice to the old address when there was one, which names the company but never the new address, then the link
   * to the new address (`verifyEmailEmail` with `changedBy`). Not rate-limited: only MANAGEMENT reaches it, and every
   * call is audited.
   */
  async prepareEmailChangeMail(
    db: TenantContext['db'],
    target: { id: string; companyId: string; locale: string; active: boolean; email: string; oldEmail: string | null },
  ): Promise<((meta: AuthRequestMeta) => EmailChangeSend[]) | null> {
    const provider = this.email.provider();
    const token = provider && target.active ? randomBytes(RESET_TOKEN_BYTES).toString('base64url') : null;
    await this.replaceVerificationLinks(db, target, token);
    if (!provider) {
      this.logger.warn(`email change for user ${target.id}: EMAIL_PROVIDER is unset; no email sent`);
      return null;
    }
    if (token === null && target.oldEmail === null) return null;
    const { name: companyName } = await db.company.findUniqueOrThrow({ where: { id: target.companyId }, select: { name: true } });
    // Final review M2: the old-address notice (anti-takeover) goes first, and each send is on its own, so a throw
    // building one message never drops the other. Each failure is logged like `deliver` (its kind and error class,
    // never an address); then an EmailChangeMailError naming the failed sends is thrown (M18, carry D2), so the
    // callers' own handling still sees that mail failed, and the CLI can say which send went out. With none failed it
    // answers the sends handed to the provider (T11 review M2: no old address, no notice).
    return (meta) => {
      const failed: EmailChangeSend[] = [];
      const errorClasses: string[] = [];
      const sent: EmailChangeSend[] = [];
      const sendOne = (which: EmailChangeSend, kind: string, send: () => void): void => {
        try {
          send();
          sent.push(which);
        } catch (error) {
          const errorClass = error instanceof Error ? error.name : 'error';
          this.logger.error(`[${meta.requestId ?? 'no-request-id'}] ${kind} email for user ${target.id} was not sent`, errorClass);
          failed.push(which);
          errorClasses.push(errorClass);
        }
      };
      const oldEmail = target.oldEmail;
      if (oldEmail !== null) {
        sendOne('notice', 'email changed notice', () => {
          const notice = emailChangedNoticeEmail(target.locale, companyName);
          this.deliver(provider, { to: oldEmail, ...notice }, 'email changed notice', target.id, meta);
        });
      }
      if (token !== null) {
        sendOne('verification', 'email verification', () => {
          const content = verifyEmailEmail(target.locale, this.verifyLink(token), { companyName });
          this.deliver(provider, { to: target.email, ...content }, 'email verification', target.id, meta);
        });
      }
      if (failed.length > 0) throw new EmailChangeMailError(failed, errorClasses, sent);
      return sent;
    };
  }

  /**
   * M27 (D-198, plan rulings 7 to 11): the invite of a user a manager has just created with an email address. In the
   * CALLER's tenant transaction (`POST /users`'s, the user row inserted in it): every unspent reset link of the user is
   * spent and one new `password_reset_tokens` row is written (its SHA-256 only, expiring in INVITE_LINK_HOURS), the
   * same row `POST /auth/reset-password` spends, so the link is single use and dies with a forgot-password request, a
   * manager's reset, a password change, a deactivation or an email change, as every reset link does.
   *
   * Returns the send, to run once that transaction has COMMITTED (`AfterCommitEffect`), or null when no email provider
   * is configured (no link is written either, as forgot-password, R9). The send goes through `deliver`: never awaited,
   * a failure logged by its error class only, never the address or the link.
   */
  async prepareInvite(
    db: TenantContext['db'],
    target: { id: string; companyId: string; email: string; locale: string },
  ): Promise<((meta: AuthRequestMeta) => void) | null> {
    const provider = this.email.provider();
    if (!provider) {
      this.logger.warn(`invite for user ${target.id}: EMAIL_PROVIDER is unset; no email sent`);
      return null;
    }
    const token = randomBytes(RESET_TOKEN_BYTES).toString('base64url');
    const now = this.clock.now();
    await db.passwordResetToken.updateMany({ where: { userId: target.id, usedAt: null }, data: { usedAt: now } });
    await db.passwordResetToken.create({
      data: {
        companyId: target.companyId,
        userId: target.id,
        tokenHash: sha256Hex(token),
        createdAt: now,
        expiresAt: new Date(now.getTime() + INVITE_LINK_MS),
      },
    });
    const { name: companyName } = await db.company.findUniqueOrThrow({ where: { id: target.companyId }, select: { name: true } });
    const link = `${getEnv().PUBLIC_WEB_URL.replace(/\/+$/, '')}/reset-password?token=${token}&invite=1`;
    return (meta) => {
      this.deliver(provider, { to: target.email, ...inviteEmail(target.locale, { link, companyName }) }, 'invite', target.id, meta);
    };
  }

  /**
   * Ruling M11-e, in the caller's transaction: every unspent verification link of the user is spent, then, given a
   * `token`, a new one (its SHA-256, 48 hours) is bound to `user.email`. Shared by the resend and a manager's change.
   */
  private async replaceVerificationLinks(
    db: TenantContext['db'],
    user: { id: string; companyId: string; email: string },
    token: string | null,
  ): Promise<void> {
    const now = this.clock.now();
    await db.emailVerificationToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } });
    if (token === null) return;
    await db.emailVerificationToken.create({
      data: {
        companyId: user.companyId,
        userId: user.id,
        tokenHash: sha256Hex(token),
        email: user.email,
        createdAt: now,
        expiresAt: new Date(now.getTime() + VERIFY_LINK_MS),
      },
    });
  }

  /** The web page that posts the token to POST /auth/verify-email. The link is the secret: never log it. */
  private verifyLink(token: string): string {
    return `${getEnv().PUBLIC_WEB_URL.replace(/\/+$/, '')}/verify-email?token=${token}`;
  }

  /**
   * Sends without awaiting, so the provider's latency and failures never reach the response. `send` runs
   * synchronously up to its first await, so the fake has recorded the message before this returns. A
   * failure is logged at error level by kind and user id only: never the recipient, the link or the body.
   * Also used by MfaService for the MFA-reset notice (M14).
   */
  deliver(provider: EmailProvider, msg: EmailMessage, kind: string, userId: string, meta: AuthRequestMeta): void {
    let pending: Promise<unknown>;
    try {
      pending = provider.send(msg);
    } catch (error) {
      pending = Promise.reject(error);
    }
    pending.catch((error: unknown) => {
      this.logger.error(
        `[${meta.requestId ?? 'no-request-id'}] ${kind} email for user ${userId} was not sent`,
        // The error class only (M16-i): a provider's message may quote the recipient address.
        error instanceof Error ? error.name : 'error',
      );
    });
  }

  /**
   * Clears the device binding. The old token still fails, because sessionVersion moves.
   * Audited (M0-RULINGS ruling 38): the row is written from inside whichever tenant
   * context actually exists, because AuditService reads currentTenant(). No role is
   * recorded: audit_logs has none, and on this path the context role is unresolved (null).
   */
  async logout(userId: string, companyId: string): Promise<void> {
    const clearAndAudit = async (db: NonNullable<ReturnType<typeof currentTenantOrNull>>['db']) => {
      await db.user.update({
        where: { id: userId },
        data: { sessionVersion: { increment: 1 }, activeDeviceId: null },
      });
      await this.audit.record({ action: 'USER_LOGGED_OUT', entity: 'User', entityId: userId });
    };

    // Inside a request the interceptor has already opened this company's
    // transaction; reuse it rather than holding a second pooled connection.
    const existing = currentTenantOrNull();
    if (existing && existing.companyId === companyId) {
      await clearAndAudit(existing.db);
      return;
    }
    await this.prisma.runInTenant({ companyId, userId, role: null, homeProjectId: null }, clearAndAudit);
  }

  /**
   * A third distinct pre-authentication operation: a cross-tenant existence
   * probe, deliberately answered with one plain code whichever company holds the
   * address (see signup).
   */
  private async assertContactFree(email?: string, phone?: string): Promise<void> {
    const taken = await this.findTakenContact(email, phone);
    if (taken === 'email') throw DomainException.conflict(ERROR_CODES.EMAIL_TAKEN);
    if (taken === 'phone') throw DomainException.conflict(ERROR_CODES.PHONE_TAKEN);
  }

  /** Both reads here are cross-tenant calls 3 and 4. Email is checked first. */
  private async findTakenContact(email?: string, phone?: string): Promise<'email' | 'phone' | null> {
    // cross-tenant call 3 of 7: email existence probe.
    if (email && (await this.prisma.unsafeCrossTenantAuth.user.findFirst({ where: { email }, select: { id: true } }))) {
      return 'email';
    }
    // cross-tenant call 4 of 7: phone existence probe.
    if (phone && (await this.prisma.unsafeCrossTenantAuth.user.findFirst({ where: { phone }, select: { id: true } }))) {
      return 'phone';
    }
    return null;
  }

  /**
   * Two concurrent signups pass the pre-check and race; the unique index
   * decides. The unique index spans all tenants, so this maps to the same plain
   * code whichever company holds the address.
   *
   * meta.target is NOT relied on. Postgres withholds the "Key (col)=(val) already
   * exists" DETAIL line from roles RLS applies to, and Prisma derives target from
   * that line, so for every role this application connects as, target is null
   * (DECISIONS D-004). It is read first only because an RLS-exempt caller would
   * carry it. Otherwise the field comes from the input, re-probing when both an
   * email and a phone were supplied.
   */
  private async translateUniqueViolation(error: unknown, input: SignupInput): Promise<unknown> {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
      return error;
    }
    const taken = (code: typeof ERROR_CODES.EMAIL_TAKEN | typeof ERROR_CODES.PHONE_TAKEN) =>
      DomainException.conflict(code);

    const rawTarget = error.meta?.['target'];
    const target = Array.isArray(rawTarget) ? rawTarget.join(',') : typeof rawTarget === 'string' ? rawTarget : '';
    // D-095: companies."signupEmailKey" (a variant of a taken mailbox) is EMAIL_TAKEN, exactly as a literal
    // duplicate. Named explicitly: the camel-case 'Email' would slip past the lowercase match below.
    if (target.includes('signupEmailKey')) return taken(ERROR_CODES.EMAIL_TAKEN);
    if (target.includes('email')) return taken(ERROR_CODES.EMAIL_TAKEN);
    if (target.includes('phone')) return taken(ERROR_CODES.PHONE_TAKEN);

    const { email, phone } = input;
    if (email && !phone) return taken(ERROR_CODES.EMAIL_TAKEN);
    if (phone && !email) return taken(ERROR_CODES.PHONE_TAKEN);
    if (email && phone) {
      try {
        const hit = await this.findTakenContact(email, phone);
        if (hit === 'phone') return taken(ERROR_CODES.PHONE_TAKEN);
      } catch {
        // Inconclusive probe: fall through to the default below.
      }
      return taken(ERROR_CODES.EMAIL_TAKEN);
    }
    return error;
  }

  private issue(
    company: { id: string; name: string; defaultLocale: string; timezone: string; currency: string },
    user: {
      id: string;
      name: string;
      role: RoleValue;
      locale: string;
      homeProjectId: string | null;
      mustChangePassword: boolean;
      emailVerifiedAt: Date | null;
    },
    deviceId: string,
    sessionVersion: number,
  ): AuthResult {
    const accessToken = this.tokens.signAccess({
      sub: user.id,
      cid: company.id,
      role: user.role,
      hpid: user.homeProjectId,
      sv: sessionVersion,
      did: deviceId,
    });
    const refreshToken = this.tokens.signRefresh({
      sub: user.id,
      cid: company.id,
      sv: sessionVersion,
      did: deviceId,
    });

    return {
      accessToken,
      refreshToken,
      // passwordHash is never in this object, so it cannot leak by serialisation.
      user: {
        id: user.id,
        name: user.name,
        role: user.role,
        locale: user.locale,
        homeProjectId: user.homeProjectId,
        mustChangePassword: user.mustChangePassword,
        emailVerified: user.emailVerifiedAt !== null,
      },
      company: { id: company.id, name: company.name, defaultLocale: company.defaultLocale, timezone: company.timezone, currency: company.currency as CurrencyValue },
    };
  }
}
