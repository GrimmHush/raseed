import { Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  type MfaDisableInput,
  type MfaEnrollConfirmInput,
  type MfaEnrollStartResult,
  type MfaRecoveryCodesInput,
  type MfaRecoveryCodesResult,
} from '@raseed/shared';
import { AuditService } from '../audit/audit.service';
import { Clock } from '../common/clock';
import { DomainException } from '../common/errors/domain.exception';
import { EmailRegistry } from '../email/email.registry';
import { mfaResetEmail } from '../email/templates';
import { encryptKeyedSecret } from '../common/mfa/mfa-crypto';
import { generateRecoveryCodes } from '../common/mfa/recovery-codes';
import { base32Encode, generateSecret, otpauthUri, TENANT_TOTP_ISSUER, verifyTotp } from '../common/mfa/totp';
import { PrismaService } from '../prisma/prisma.service';
import { requireUserId, type TenantContext } from '../tenancy/tenant-context';
import { TenantSessionCheck, type SubscriptionGate } from '../tenancy/tenant-session-check';
import type { TenantDb } from '../tenancy/tenant.extension';
import { AuthService, type AuthRequestMeta, type LoginCandidate } from './auth.service';
import { PasswordService } from './password.service';
import { claimTotpStep, clearTenantMfa, readTenantSecret, tenantMfaKeys } from './tenant-mfa';
import type { AccessPayload } from './token.service';

/** The request a /me/mfa route runs for: its tenant context, plus the User-Agent for a refused row's device label. */
export type MfaRequestContext = Omit<TenantContext, 'db'> & { userAgent?: string };

/** Thrown inside a /me/mfa transaction when the code is refused there, so the caller audits it after the rollback. */
class CodeRefused extends Error {}

const tenantPart = ({ userAgent: _userAgent, ...tenant }: MfaRequestContext): Omit<TenantContext, 'db'> => tenant;
const notEnrolled = () => DomainException.conflict(ERROR_CODES.MFA_NOT_ENROLLED);
const alreadyEnrolled = () => DomainException.conflict(ERROR_CODES.MFA_ALREADY_ENROLLED);

/**
 * M14 (O1, Ruling M14-g, D-110): the signed-in user's own two-step sign-in, behind /me/mfa. Every route checks the
 * session in its own tenant transaction (@ManualTenantTransaction), so it is refused to a user who must change a
 * temporary password (PASSWORD_CHANGE_REQUIRED) like any other route outside the four of the password gate.
 *
 * Every route that checks a code spends one unit of the per-account budget first (the sign-in's, R10), so a stolen
 * session cannot guess codes faster than a stolen password can; a right code clears it. A wrong code is 401
 * MFA_INVALID_CODE with a USER_MFA_FAILED row (never the code). A code is spent by claiming its TOTP step, so the code
 * that just signed the user in cannot also turn two-step sign-in off.
 */
@Injectable()
export class MfaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly passwords: PasswordService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly email: EmailRegistry,
  ) {}

  /**
   * `POST /users/:id/mfa/reset` (MANAGEMENT): the lost-phone way back for a colleague. In one transaction: the
   * session and subscription check (a write route), the target (another company's id is 404 under RLS), 409
   * CANNOT_RESET_OWN_MFA on oneself (a manager's own lost phone goes to another manager or the operator's CLI), 409
   * MFA_NOT_ENROLLED when it is off; then the authenticator row goes, `mfaEnabled` clears, `sessionVersion` moves (every
   * session and outstanding challenge of the target dies: the phone may be in someone else's hands) and USER_MFA_RESET
   * is written. After the commit, best-effort: the target's failed-attempt count is cleared, and the target is
   * emailed (fire-and-forget; none for a phone-only user). The target's password is unchanged.
   */
  async resetForUser(id: string, session: { partial: Omit<TenantContext, 'db'>; auth: AccessPayload; gate: SubscriptionGate }): Promise<void> {
    const target = await this.prisma.runInTenant(session.partial, async (db) => {
      await TenantSessionCheck.verify(db, session.auth, session.gate);
      // The row first, then the self-check on its canonical id (a re-cased uuid still matches, as reset-password).
      const found = await db.user.findFirst({ where: { id }, select: { id: true, email: true, locale: true, active: true, mfaEnabled: true } });
      if (!found) throw DomainException.notFound('user');
      if (found.id === requireUserId()) throw DomainException.conflict(ERROR_CODES.CANNOT_RESET_OWN_MFA);
      if (!found.mfaEnabled) throw notEnrolled();
      await clearTenantMfa(db, found.id, { endSessions: true });
      await this.audit.record({ action: 'USER_MFA_RESET', entity: 'User', entityId: found.id, after: { mfaEnabled: false } });
      return found;
    });
    await this.auth.codeAccepted(target.id, session.partial.requestId);
    const provider = this.email.provider();
    if (provider && target.email && target.active) {
      this.auth.deliver(provider, { to: target.email, ...mfaResetEmail(target.locale) }, 'mfa reset', target.id, {
        requestId: session.partial.requestId,
        ip: session.partial.ip,
      });
    }
  }

  /**
   * `POST /me/mfa/enroll/start`: a new secret, stored encrypted as pending (replacing any earlier pending one), and
   * what the authenticator app needs: the base32 secret and the otpauth URI (issuer "Raseed", the user's email,
   * else phone, else name). 409 MFA_ALREADY_ENROLLED while two-step sign-in is on. Nothing is audited until confirm.
   */
  async enrollStart(auth: AccessPayload, context: MfaRequestContext): Promise<MfaEnrollStartResult> {
    const ring = tenantMfaKeys();
    const secret = generateSecret();
    const user = await this.prisma.runInTenant(tenantPart(context), async (db) => {
      await TenantSessionCheck.verify(db, auth);
      const found = await this.loadUser(db, auth.sub);
      if (found.mfaEnabled || found.mfa?.totpEnabledAt) throw alreadyEnrolled();
      const pending = encryptKeyedSecret(secret, ring.current, found.id);
      await db.userMfa.upsert({
        where: { userId: found.id },
        create: { userId: found.id, companyId: found.companyId, totpPendingEnc: pending },
        update: { totpPendingEnc: pending },
      });
      return found;
    });
    const b32 = base32Encode(secret);
    return { secret: b32, otpauthUri: otpauthUri(b32, user.email ?? user.phone ?? user.name, TENANT_TOTP_ISSUER) };
  }

  /**
   * `POST /me/mfa/enroll/confirm`: the current password (a stolen access token alone must not bind an attacker's
   * authenticator; 401 WRONG_CURRENT_PASSWORD on the shared budget, as disable) and the first code, against the
   * pending secret. On success the secret is promoted,
   * `users.mfaEnabled` set, ten recovery codes issued (shown this once, stored as SHA-256) and USER_MFA_ENROLLED
   * written, in one transaction. The calling session stays: there is no outstanding challenge to kill before
   * enrolment. 409 MFA_NOT_ENROLLED with no pending secret, 409 MFA_ALREADY_ENROLLED when it is already on.
   */
  async enrollConfirm(auth: AccessPayload, context: MfaRequestContext, input: MfaEnrollConfirmInput): Promise<MfaRecoveryCodesResult> {
    const ring = tenantMfaKeys();
    const { codes, hashes } = generateRecoveryCodes();
    await this.withCode(auth, context, async (db, found) => {
      if (found.mfaEnabled || found.mfa?.totpEnabledAt) throw alreadyEnrolled();
      const pending = found.mfa?.totpPendingEnc;
      if (!pending) throw notEnrolled();
      await this.reserve(found, context);
      await this.checkPassword(found.passwordHash, input.currentPassword);
      const { plain } = readTenantSecret(pending, ring, found.id);
      const result = verifyTotp(plain, input.code, this.clock.now().getTime(), null);
      if (!result.ok) throw new CodeRefused();
      // Conditional on the pending secret just checked: a parallel confirm or a new enrol/start since loses here.
      const { count } = await db.userMfa.updateMany({
        where: { userId: found.id, totpPendingEnc: pending, totpEnabledAt: null },
        data: {
          totpSecretEnc: pending,
          totpPendingEnc: null,
          totpEnabledAt: this.clock.now(),
          totpLastStep: result.step,
          recoveryCodeHashes: hashes,
        },
      });
      if (count !== 1) throw new CodeRefused();
      await db.user.update({ where: { id: found.id }, data: { mfaEnabled: true } });
      await this.audit.record({ action: 'USER_MFA_ENROLLED', entity: 'User', entityId: found.id, after: { mfaEnabled: true } });
    });
    return { recoveryCodes: codes };
  }

  /**
   * `POST /me/mfa/disable`: the current password AND a current code (a stolen unlocked session alone cannot turn it
   * off). Deletes the authenticator row and clears `users.mfaEnabled`, with USER_MFA_DISABLED, in one transaction.
   * The calling session stays (as a password change keeps the caller signed in). 401 WRONG_CURRENT_PASSWORD, 401
   * MFA_INVALID_CODE, 409 MFA_NOT_ENROLLED.
   */
  async disable(auth: AccessPayload, context: MfaRequestContext, input: MfaDisableInput): Promise<void> {
    const ring = tenantMfaKeys();
    await this.withCode(auth, context, async (db, found) => {
      if (!found.mfaEnabled || !found.mfa?.totpSecretEnc) throw notEnrolled();
      await this.reserve(found, context);
      await this.checkPassword(found.passwordHash, input.currentPassword);
      await this.spendCode(db, found.id, found.mfa, ring, input.code);
      await clearTenantMfa(db, found.id, { endSessions: false });
      await this.audit.record({ action: 'USER_MFA_DISABLED', entity: 'User', entityId: found.id, after: { mfaEnabled: false } });
    });
  }

  /**
   * `POST /me/mfa/recovery-codes`: a current code, then ten new recovery codes replace every earlier one (shown this
   * once), with USER_RECOVERY_CODES_REGENERATED. 401 MFA_INVALID_CODE, 409 MFA_NOT_ENROLLED.
   */
  async regenerateRecoveryCodes(
    auth: AccessPayload,
    context: MfaRequestContext,
    input: MfaRecoveryCodesInput,
  ): Promise<MfaRecoveryCodesResult> {
    const ring = tenantMfaKeys();
    const { codes, hashes } = generateRecoveryCodes();
    await this.withCode(auth, context, async (db, found) => {
      if (!found.mfaEnabled || !found.mfa?.totpSecretEnc) throw notEnrolled();
      await this.reserve(found, context);
      await this.spendCode(db, found.id, found.mfa, ring, input.code);
      await db.userMfa.update({ where: { userId: found.id }, data: { recoveryCodeHashes: hashes } });
      await this.audit.record({ action: 'USER_RECOVERY_CODES_REGENERATED', entity: 'User', entityId: found.id, after: { count: codes.length } });
    });
    return { recoveryCodes: codes };
  }

  /**
   * One code-checking route: the session check and the user's row (with its authenticator row), then `work`, in one
   * tenant transaction. A refused code rolls everything back and is then audited (USER_MFA_FAILED, not awaited) and
   * answered 401 MFA_INVALID_CODE; a success clears the account's failed-attempt count.
   */
  private async withCode(
    auth: AccessPayload,
    context: MfaRequestContext,
    work: (db: TenantDb, found: Awaited<ReturnType<MfaService['loadUser']>>) => Promise<void>,
  ): Promise<void> {
    let found: LoginCandidate | null = null;
    try {
      await this.prisma.runInTenant(tenantPart(context), async (db) => {
        await TenantSessionCheck.verify(db, auth);
        const user = await this.loadUser(db, auth.sub);
        found = user;
        await work(db, user);
      });
    } catch (error) {
      if (error instanceof CodeRefused && found) throw this.auth.mfaCodeRefused(found, 'totp', auth.did, this.meta(context));
      throw error;
    }
    await this.auth.codeAccepted(auth.sub, context.requestId);
  }

  private loadUser(db: TenantDb, userId: string) {
    return db.user.findUniqueOrThrow({ where: { id: userId }, include: { mfa: true } });
  }

  private reserve(found: LoginCandidate, context: MfaRequestContext): Promise<void> {
    return this.auth.reserveAccountAttempt(found, context.deviceId ?? '', this.meta(context));
  }

  /** Checks `code` against the enrolled secret and claims its step (a replayed or already-used code is refused). */
  private async spendCode(
    db: TenantDb,
    userId: string,
    mfa: { totpSecretEnc: string | null; totpLastStep: bigint | null },
    ring: ReturnType<typeof tenantMfaKeys>,
    code: string,
  ): Promise<void> {
    const { plain, stale } = readTenantSecret(mfa.totpSecretEnc!, ring, userId);
    const result = verifyTotp(plain, code, this.clock.now().getTime(), mfa.totpLastStep);
    if (!result.ok) throw new CodeRefused();
    const reencrypted = stale ? encryptKeyedSecret(plain, ring.current, userId) : undefined;
    if (!(await claimTotpStep(db, userId, result.step, reencrypted))) throw new CodeRefused();
  }

  /** 401 WRONG_CURRENT_PASSWORD, after the caller reserved the attempt (as change-password). No audit row, as there. */
  private async checkPassword(passwordHash: string, currentPassword: string): Promise<void> {
    if (!(await this.passwords.verify(passwordHash, currentPassword))) throw DomainException.unauthenticated(ERROR_CODES.WRONG_CURRENT_PASSWORD);
  }

  private meta(context: MfaRequestContext): AuthRequestMeta {
    return { ip: context.ip, requestId: context.requestId, userAgent: context.userAgent };
  }
}
