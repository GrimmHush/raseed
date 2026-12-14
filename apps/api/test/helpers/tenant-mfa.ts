import { getEnv } from '../../src/config/env';
import { decryptKeyedSecret, encryptKeyedSecret } from '../../src/common/mfa/mfa-crypto';
import { generateRecoveryCodes } from '../../src/common/mfa/recovery-codes';
import { generateSecret } from '../../src/common/mfa/totp';
import type { TestApp } from './app';

/** The tenant test key (TENANT_MFA_KEY from .env.test / setup-env.ts), decoded. */
export function testTenantMfaKey(): Buffer {
  return Buffer.from(getEnv().TENANT_MFA_KEY!, 'base64');
}

/**
 * Turns two-step sign-in on for a user straight in the database (owner connection), so a spec about the sign-in
 * starts from an enrolled user without the enrolment's own rows. Returns the secret and the recovery codes.
 */
export async function enrolUserDirectly(ctx: TestApp, user: { id: string; companyId: string }): Promise<{ secret: Buffer; recoveryCodes: string[] }> {
  const secret = generateSecret();
  const { codes, hashes } = generateRecoveryCodes();
  await ctx.owner.userMfa.create({
    data: {
      userId: user.id,
      companyId: user.companyId,
      totpSecretEnc: encryptKeyedSecret(secret, testTenantMfaKey(), user.id),
      totpEnabledAt: ctx.clock.now(),
      recoveryCodeHashes: hashes,
    },
  });
  await ctx.owner.user.update({ where: { id: user.id }, data: { mfaEnabled: true } });
  return { secret, recoveryCodes: codes };
}

/** An enrolled user's TOTP secret, decrypted from user_mfa with the test key (owner connection). */
export async function userTotpSecret(ctx: TestApp, userId: string): Promise<Buffer> {
  const row = await ctx.owner.userMfa.findUniqueOrThrow({ where: { userId }, select: { totpSecretEnc: true } });
  if (!row.totpSecretEnc) throw new Error(`user ${userId} has not enrolled`);
  return decryptKeyedSecret(row.totpSecretEnc, { current: testTenantMfaKey() }, userId).plain;
}
