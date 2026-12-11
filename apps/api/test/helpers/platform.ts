import request from 'supertest';
import {
  platformLoginResultSchema,
  platformMfaEnrollConfirmResultSchema,
  platformMfaEnrollStartResultSchema,
  platformMfaVerifyResultSchema,
  type PlatformMfaEnrollConfirmResult,
  type PlatformSession,
} from '@raseed/shared';
import { getEnv } from '../../src/config/env';
import { decryptSecret, encryptSecret } from '../../src/platform/mfa/mfa-crypto';
import { base32Decode, generateSecret, TOTP_PERIOD_SECONDS, totpAt } from '../../src/platform/mfa/totp';
import type { TestApp } from './app';

/** The test key (PLATFORM_MFA_KEY from .env.test / setup-env.ts), decoded. */
export function testMfaKey(): Buffer {
  return Buffer.from(getEnv().PLATFORM_MFA_KEY!, 'base64');
}

/** The code the app accepts now: the app's Clock (often pinned by the spec), not the wall clock. */
export function codeAt(ctx: TestApp, secret: Buffer, offsetSteps = 0): string {
  const step = BigInt(Math.floor(ctx.clock.now().getTime() / (TOTP_PERIOD_SECONDS * 1000)) + offsetSteps);
  return totpAt(secret, step);
}

/** An enrolled admin's TOTP secret, decrypted from platform_admins with the test key (owner connection). */
export async function adminTotpSecret(ctx: TestApp, email: string): Promise<Buffer> {
  const row = await ctx.owner.platformAdmin.findUniqueOrThrow({ where: { email }, select: { totpSecretEnc: true } });
  if (!row.totpSecretEnc) throw new Error(`platform admin ${email} has not enrolled`);
  return decryptSecret(row.totpSecretEnc, testMfaKey());
}

/**
 * Marks an admin enrolled straight in the database (owner connection), so a spec about something else starts from
 * an enrolled admin without the enrolment's own audit rows and sessionVersion bump. Returns the secret.
 */
export async function enrollAdminDirectly(ctx: TestApp, email: string): Promise<Buffer> {
  const secret = generateSecret();
  await ctx.owner.platformAdmin.update({
    where: { email },
    data: { totpSecretEnc: encryptSecret(secret, testMfaKey()), totpEnabledAt: ctx.clock.now() },
  });
  return secret;
}

/** Enrols through the API from an enrol-stage MFA token: start, then confirm with the current code. */
export async function enrollWithToken(ctx: TestApp, mfaToken: string): Promise<PlatformMfaEnrollConfirmResult & { secret: Buffer }> {
  const http = request(ctx.app.getHttpServer());
  const started = platformMfaEnrollStartResultSchema.parse((await http.post('/platform/auth/mfa/enroll/start').send({ mfaToken }).expect(200)).body);
  const secret = base32Decode(started.secret);
  const res = await request(ctx.app.getHttpServer()).post('/platform/auth/mfa/enroll/confirm').send({ mfaToken, code: codeAt(ctx, secret) });
  if (res.status !== 200) throw new Error(`enroll/confirm answered ${res.status}: ${JSON.stringify(res.body)}`);
  return { ...platformMfaEnrollConfirmResultSchema.parse(res.body), secret };
}

/**
 * The whole two-step platform sign-in (M10 gap 7), for specs that need a full platform token: the password, then
 * enrolment (first sign-in) or a TOTP code. Throws on any non-200, with the answer.
 *
 * Specs pin the Clock, so two sign-ins often fall in one 30-second step, and the second would be refused as a
 * replay. For an already-enrolled admin this helper therefore clears `totp_last_step` (owner connection) before
 * verifying. Only this helper does that; platform-mfa.e2e-spec.ts tests the replay rule without it.
 */
export async function platformLogin(ctx: TestApp, email: string, password: string): Promise<PlatformSession> {
  const login = await request(ctx.app.getHttpServer()).post('/platform/auth/login').send({ email, password });
  if (login.status !== 200) throw new Error(`/platform/auth/login answered ${login.status}: ${JSON.stringify(login.body)}`);
  const step = platformLoginResultSchema.parse(login.body);
  if (step.status === 'MFA_ENROLL_REQUIRED') {
    const { accessToken, expiresIn, admin } = await enrollWithToken(ctx, step.mfaToken);
    return { accessToken, expiresIn, admin };
  }
  const secret = await adminTotpSecret(ctx, email);
  await ctx.owner.platformAdmin.update({ where: { email }, data: { totpLastStep: null } });
  const res = await request(ctx.app.getHttpServer()).post('/platform/auth/mfa/verify').send({ mfaToken: step.mfaToken, code: codeAt(ctx, secret) });
  if (res.status !== 200) throw new Error(`/platform/auth/mfa/verify answered ${res.status}: ${JSON.stringify(res.body)}`);
  const { accessToken, expiresIn, admin } = platformMfaVerifyResultSchema.parse(res.body);
  return { accessToken, expiresIn, admin };
}
