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
import { encryptKeyedSecret } from '../common/mfa/mfa-crypto';
import { generateRecoveryCodes } from '../common/mfa/recovery-codes';
import { base32Encode, generateSecret, otpauthUri, TENANT_TOTP_ISSUER, verifyTotp } from '../common/mfa/totp';
import { PrismaService } from '../prisma/prisma.service';
import type { TenantContext } from '../tenancy/tenant-context';
import { TenantSessionCheck } from '../tenancy/tenant-session-check';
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
  ) {}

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
   * `POST /me/mfa/enroll/confirm`: the first code, against the pending secret. On success the secret is promoted,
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
      if (!(await this.passwords.verify(found.passwordHash, input.currentPassword))) {
        throw DomainException.unauthenticated(ERROR_CODES.WRONG_CURRENT_PASSWORD);
      }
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
    return this.auth.reserveCodeAttempt(found, context.deviceId ?? '', this.meta(context));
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

  private meta(context: MfaRequestContext): AuthRequestMeta {
    return { ip: context.ip, requestId: context.requestId, userAgent: context.userAgent };
  }
}
