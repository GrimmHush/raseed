import { HttpStatus } from '@nestjs/common';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';
import { decryptKeyedSecret, type MfaKeyRing } from '../common/mfa/mfa-crypto';
import { getEnv } from '../config/env';
import type { TenantDb } from '../tenancy/tenant.extension';

/**
 * M14 (O1, Ruling M14-g, D-110): the tenant two-step sign-in's shared pieces, used by the verify step
 * (AuthService), the /me/mfa routes (MfaService) and the resets (MfaService.resetForUser, scripts/reset-tenant-mfa.ts).
 *
 * LOCK ORDER: every transaction that writes both tables writes `user_mfa` first, then `users`, so two of them
 * never wait on each other in opposite orders (a deadlock would surface as a 500).
 */

/** TENANT_MFA_KEY and, during a rotation, TENANT_MFA_KEY_PREVIOUS, decoded. */
export function tenantMfaKeys(): MfaKeyRing {
  const env = getEnv();
  const decode = (raw: string | undefined): Buffer | null => {
    const key = raw ? Buffer.from(raw, 'base64') : null;
    return key && key.length === 32 ? key : null;
  };
  const current = decode(env.TENANT_MFA_KEY);
  // Required at boot in production (env.ts); elsewhere an absent key refuses every tenant MFA operation with
  // INTERNAL rather than storing a secret it could not read back (as PLATFORM_MFA_KEY, Ruling R3).
  if (!current) {
    throw new DomainException(ERROR_CODES.INTERNAL, HttpStatus.INTERNAL_SERVER_ERROR, { reason: 'TENANT_MFA_KEY is not set' });
  }
  const previous = decode(env.TENANT_MFA_KEY_PREVIOUS);
  return previous ? { current, previous } : { current };
}

/** The stored secret, decrypted; `stale` when it was read under the previous key and should be re-encrypted. */
export function readTenantSecret(blob: string, ring: MfaKeyRing, userId: string): { plain: Buffer; stale: boolean } {
  return decryptKeyedSecret(blob, ring, userId);
}

export const mfaTokenInvalid = (): DomainException => DomainException.unauthenticated(ERROR_CODES.MFA_TOKEN_INVALID);
export const mfaCodeInvalid = (): DomainException => DomainException.unauthenticated(ERROR_CODES.MFA_INVALID_CODE);

/**
 * Spends a TOTP step: one conditional UPDATE that touches the row only while `step` is after the last accepted one,
 * so of two requests with the same code (or a replay) exactly one wins. `secretEnc`, when given, replaces the stored
 * secret in the same statement (a re-encryption under the current key). Returns whether the step was claimed.
 */
export async function claimTotpStep(db: TenantDb, userId: string, step: bigint, secretEnc?: string): Promise<boolean> {
  const { count } = await db.userMfa.updateMany({
    where: { userId, totpEnabledAt: { not: null }, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
    data: { totpLastStep: step, ...(secretEnc ? { totpSecretEnc: secretEnc } : {}) },
  });
  return count === 1;
}

/**
 * Spends one recovery code by its hash: `array_remove` while the hash is still present, in one statement, so two
 * parallel spends of one code leave exactly one winner. Returns how many codes remain, or null when the hash was not
 * there (a wrong or already-spent code). RLS scopes the row to the tenant; `userId` picks the user.
 */
export async function spendRecoveryCode(db: TenantDb, userId: string, hash: string): Promise<number | null> {
  const rows = await db.$queryRaw<{ remaining: number }[]>`
    UPDATE user_mfa
       SET "recoveryCodeHashes" = array_remove("recoveryCodeHashes", ${hash}), "updatedAt" = now()
     WHERE "userId" = ${userId}::uuid
       AND "totpEnabledAt" IS NOT NULL
       AND ${hash} = ANY("recoveryCodeHashes")
    RETURNING cardinality("recoveryCodeHashes")::int AS remaining`;
  return rows.length === 1 ? rows[0]!.remaining : null;
}

/**
 * Turns two-step sign-in off for a user: the authenticator row goes and `mfaEnabled` clears. With `endSessions`
 * (a MANAGEMENT or CLI reset: a lost phone may be in someone else's hands) `sessionVersion` moves too, so every
 * session and every outstanding challenge of the user dies; the user's own disable keeps the calling session. In the
 * caller's tenant transaction, `user_mfa` first (the lock order above). Returns whether the user had an authenticator
 * row (enrolled or mid-enrolment).
 */
export async function clearTenantMfa(db: TenantDb, userId: string, options: { endSessions: boolean }): Promise<boolean> {
  const { count } = await db.userMfa.deleteMany({ where: { userId } });
  await db.user.updateMany({
    where: { id: userId },
    data: { mfaEnabled: false, ...(options.endSessions ? { sessionVersion: { increment: 1 } } : {}) },
  });
  return count > 0;
}
