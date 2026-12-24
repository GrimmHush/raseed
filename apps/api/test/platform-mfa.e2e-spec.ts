import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import {
  ERROR_CODES,
  platformLoginResultSchema,
  platformMfaEnrollStartResultSchema,
  platformMfaVerifyResultSchema,
  type PlatformAuditAction,
} from '@raseed/shared';
import { AccountLockService } from '../src/auth/account-lock.service';
import { OffChecker } from '../src/auth/breached-password/breached-password.checker';
import { PasswordService } from '../src/auth/password.service';
import { resetEnvCache } from '../src/config/env';
import { base32Decode, base32Encode } from '../src/common/mfa/totp';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { PlatformService } from '../src/platform/platform.service';
import { resetPlatformMfa } from '../scripts/reset-platform-mfa';
import { createTestApp, resetDb, resetThrottle, type TestApp } from './helpers/app';
import { adminTotpSecret, codeAt, enrollAdminDirectly, enrollWithToken, testMfaKey } from './helpers/platform';

const ADMIN_EMAIL = 'ops@mfa.test';
const ADMIN_PASSWORD = 'platform admin passphrase';
const WRONG = 'not the passphrase at all';
const T0 = new Date('2027-05-03T09:00:10.000Z');
const STEP_MS = 30_000;

/**
 * M10 gap 7 (Rulings M10-a/b/c, R5, R8, R10): mandatory TOTP for platform admins. The password step answers with a
 * five-minute MFA token only; a full token comes from enrolment (first sign-in) or a code / recovery code. Codes
 * and recovery codes are spent by one conditional UPDATE each, so a replay or a parallel duplicate is refused.
 * Every code guess shares the admin's per-account budget with the password.
 */
describe('platform MFA sign-in (M10 gap 7)', () => {
  let ctx: TestApp;
  let adminId: string;
  const lines: string[] = [];
  /** Every secret, code, recovery code and MFA token this file sees, checked against the whole log at the end. */
  const sensitive = new Set<string>();
  const codes = new Set<string>();

  const http = () => request(ctx.app.getHttpServer());
  const bearer = (r: request.Test, token: string) => r.set('Authorization', `Bearer ${token}`);
  const login = async (password = ADMIN_PASSWORD) => {
    const res = await http().post('/platform/auth/login').send({ email: ADMIN_EMAIL, password });
    if (res.status === 200) sensitive.add(res.body.mfaToken);
    return res;
  };
  const mfaToken = async (expected: 'MFA_REQUIRED' | 'MFA_ENROLL_REQUIRED') => {
    const body = platformLoginResultSchema.parse((await login()).body);
    expect(body.status).toBe(expected);
    return body.mfaToken;
  };
  const code = (secret: Buffer, offset = 0) => {
    const c = codeAt(ctx, secret, offset);
    codes.add(c);
    return c;
  };
  const verify = (body: Record<string, unknown>) => http().post('/platform/auth/mfa/verify').send(body);
  const start = (token: string) => http().post('/platform/auth/mfa/enroll/start').send({ mfaToken: token });
  const confirm = (token: string, c: string) => http().post('/platform/auth/mfa/enroll/confirm').send({ mfaToken: token, code: c });
  const adminRow = () => ctx.owner.platformAdmin.findUniqueOrThrow({ where: { id: adminId } });
  const auditActions = async () =>
    (await ctx.owner.platformAuditLog.findMany({ orderBy: [{ at: 'asc' }, { id: 'asc' }] })).map((r) => r.action as PlatformAuditAction);
  /** Enrols through the API and remembers everything it returned. */
  const enrol = async () => {
    const res = await enrollWithToken(ctx, await mfaToken('MFA_ENROLL_REQUIRED'));
    sensitive.add(base32Encode(res.secret));
    res.recoveryCodes.forEach((c) => sensitive.add(c));
    sensitive.add(res.accessToken);
    return res;
  };
  const expectCode = (res: request.Response, status: number, errorCode: string) => {
    expect({ status: res.status, code: res.body.code }).toEqual({ status, code: errorCode });
  };

  beforeAll(async () => {
    const stream = new Writable({
      write(chunk: Buffer, _enc, cb) {
        lines.push(...chunk.toString().split('\n').filter(Boolean));
        cb();
      },
    });
    ctx = await createTestApp([], stream);
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    await resetThrottle(ctx);
    ctx.clock.set(T0);
    const admin = await ctx.owner.platformAdmin.create({
      data: { email: ADMIN_EMAIL, name: 'Ops', passwordHash: await new PasswordService().hash(ADMIN_PASSWORD) },
    });
    adminId = admin.id;
  });

  describe('enrolment', () => {
    it('the full path: enrol on the first sign-in, then the second sign-in asks for a code', async () => {
      const token = await mfaToken('MFA_ENROLL_REQUIRED');
      const started = platformMfaEnrollStartResultSchema.parse((await start(token).expect(200)).body);
      sensitive.add(started.secret);
      expect(started.secret).toMatch(/^[A-Z2-7]{32}$/);
      expect(started.otpauthUri).toBe(
        `otpauth://totp/Raseed%20Stock%20Platform:${encodeURIComponent(ADMIN_EMAIL)}?secret=${started.secret}&issuer=Raseed%20Stock%20Platform&algorithm=SHA1&digits=6&period=30`,
      );
      let row = await adminRow();
      expect(row).toMatchObject({ totpSecretEnc: null, totpEnabledAt: null, sessionVersion: 0 });
      expect(row.totpPendingEnc).toMatch(/^v1\./);
      expect(row.totpPendingEnc).not.toContain(started.secret);

      const done = await confirm(token, code(base32Decode(started.secret))).expect(200);
      expect(done.body.recoveryCodes).toHaveLength(10);
      done.body.recoveryCodes.forEach((c: string) => {
        sensitive.add(c);
        expect(c).toMatch(/^[a-z2-7]{5}-[a-z2-7]{5}$/);
      });
      expect(done.body.admin).toEqual({ id: adminId, email: ADMIN_EMAIL, name: 'Ops' });
      await bearer(http().get('/platform/companies'), done.body.accessToken).expect(200);
      row = await adminRow();
      expect(row).toMatchObject({ totpPendingEnc: null, sessionVersion: 1 });
      expect(row.totpSecretEnc).toMatch(/^v1\./);
      expect(row.totpEnabledAt).not.toBeNull();
      expect(row.totpLastStep).not.toBeNull();
      expect(row.recoveryCodeHashes).toHaveLength(10);
      expect(row.recoveryCodeHashes.join()).not.toContain(done.body.recoveryCodes[0]);
      expect(await auditActions()).toEqual(['PLATFORM_MFA_ENROLLED', 'PLATFORM_SIGNED_IN']);

      ctx.clock.advance(STEP_MS);
      const second = await mfaToken('MFA_REQUIRED');
      const secret = await adminTotpSecret(ctx, ADMIN_EMAIL);
      const res = await verify({ mfaToken: second, code: code(secret) }).expect(200);
      const body = platformMfaVerifyResultSchema.parse(res.body);
      expect(body.recoveryCodesRemaining).toBeUndefined();
      await bearer(http().get('/platform/companies'), body.accessToken).expect(200);
    });

    it('an abandoned enrolment (Review Focus 2): the next sign-in still enrols, with a new secret; the old one no longer confirms', async () => {
      const first = await mfaToken('MFA_ENROLL_REQUIRED');
      const a = platformMfaEnrollStartResultSchema.parse((await start(first).expect(200)).body).secret;
      sensitive.add(a);
      const again = await mfaToken('MFA_ENROLL_REQUIRED');
      const b = platformMfaEnrollStartResultSchema.parse((await start(again).expect(200)).body).secret;
      sensitive.add(b);
      expect(b).not.toBe(a);
      expectCode(await confirm(again, code(base32Decode(a))), 401, ERROR_CODES.MFA_INVALID_CODE);
      await confirm(again, code(base32Decode(b))).expect(200);
    });

    it('confirm before start is a wrong code; a malformed code is 422', async () => {
      const token = await mfaToken('MFA_ENROLL_REQUIRED');
      expectCode(await confirm(token, '123456'), 401, ERROR_CODES.MFA_INVALID_CODE);
      await confirm(token, '12345').expect(422);
      await confirm(token, 'abcdef').expect(422);
    });

    it('is one-shot: an enrol-stage token issued before the confirmation cannot start or confirm afterwards', async () => {
      const early = await mfaToken('MFA_ENROLL_REQUIRED');
      const token = await mfaToken('MFA_ENROLL_REQUIRED');
      const secret = base32Decode(platformMfaEnrollStartResultSchema.parse((await start(token).expect(200)).body).secret);
      await confirm(token, code(secret)).expect(200);
      const before = await adminRow();
      expectCode(await start(early), 401, ERROR_CODES.MFA_TOKEN_INVALID);
      expectCode(await start(token), 401, ERROR_CODES.MFA_TOKEN_INVALID);
      ctx.clock.advance(STEP_MS);
      expectCode(await confirm(early, code(secret)), 401, ERROR_CODES.MFA_TOKEN_INVALID);
      const after = await adminRow();
      expect(after.totpSecretEnc).toBe(before.totpSecretEnc);
      expect(after.totpPendingEnc).toBeNull();
      // Even an enrol-stage token minted with the current sessionVersion is refused once enrolled.
      const forged = new JwtService().sign(
        { sub: adminId, sv: after.sessionVersion, stage: 'enroll' },
        { secret: process.env.PLATFORM_JWT_SECRET!, audience: 'raseed-platform-mfa', expiresIn: 300 },
      );
      expectCode(await start(forged), 401, ERROR_CODES.MFA_TOKEN_INVALID);
    });
  });

  describe('verify (Review Focus 1)', () => {
    let secret: Buffer;
    beforeEach(async () => {
      secret = await enrollAdminDirectly(ctx, ADMIN_EMAIL);
      sensitive.add(base32Encode(secret));
    });

    it('a replayed code is refused, a new step is accepted', async () => {
      const c = code(secret);
      await verify({ mfaToken: await mfaToken('MFA_REQUIRED'), code: c }).expect(200);
      expectCode(await verify({ mfaToken: await mfaToken('MFA_REQUIRED'), code: c }), 401, ERROR_CODES.MFA_INVALID_CODE);
      // The previous step's code is older than the one spent: refused too.
      expectCode(await verify({ mfaToken: await mfaToken('MFA_REQUIRED'), code: code(secret, -1) }), 401, ERROR_CODES.MFA_INVALID_CODE);
      ctx.clock.advance(STEP_MS);
      await verify({ mfaToken: await mfaToken('MFA_REQUIRED'), code: code(secret) }).expect(200);
      expect((await auditActions()).filter((a) => a === 'PLATFORM_MFA_FAILED')).toHaveLength(2);
    });

    it('two parallel verifies with the same code: exactly one is 200', async () => {
      const [t1, t2] = [await mfaToken('MFA_REQUIRED'), await mfaToken('MFA_REQUIRED')];
      const c = code(secret);
      const results = await Promise.all([verify({ mfaToken: t1, code: c }), verify({ mfaToken: t2, code: c })]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
      expect(results.find((r) => r.status === 401)!.body.code).toBe(ERROR_CODES.MFA_INVALID_CODE);
    });

    it('two verifies racing inside the service with the same code: the conditional UPDATE lets exactly one through', async () => {
      // HTTP requests from supertest barely overlap, so the race is driven in-process: both calls read the admin
      // (totp_last_step NULL) and pass the pure check before either writes; only the UPDATE's WHERE separates them.
      const platform = ctx.app.get(PlatformService);
      const [t1, t2] = [await mfaToken('MFA_REQUIRED'), await mfaToken('MFA_REQUIRED')];
      const c = code(secret);
      const results = await Promise.allSettled([platform.verifyMfa({ mfaToken: t1, code: c }), platform.verifyMfa({ mfaToken: t2, code: c })]);
      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      const refused = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')!;
      expect(refused.reason).toMatchObject({ code: ERROR_CODES.MFA_INVALID_CODE });
    });

    it('the directory spends a step and a recovery code at most once under concurrency', async () => {
      const directory = ctx.app.get(PlatformDirectoryService);
      const claims = await Promise.all(Array.from({ length: 5 }, () => directory.claimTotpStep(adminId, 1000n)));
      expect(claims.filter(Boolean)).toHaveLength(1);
      expect(await directory.claimTotpStep(adminId, 999n)).toBe(false);
      expect(await directory.claimTotpStep(adminId, 1001n)).toBe(true);
      await ctx.owner.platformAdmin.update({ where: { id: adminId }, data: { recoveryCodeHashes: ['a'.repeat(64), 'b'.repeat(64)] } });
      const spends = await Promise.all(Array.from({ length: 5 }, () => directory.spendRecoveryCode(adminId, 'a'.repeat(64))));
      expect(spends.filter((n) => n !== null)).toEqual([1]);
      expect((await adminRow()).recoveryCodeHashes).toEqual(['b'.repeat(64)]);
    });

    it('a wrong code is 401 MFA_INVALID_CODE and audits PLATFORM_MFA_FAILED without the code', async () => {
      const wrong = codeAt(ctx, secret) === '000000' ? '111111' : '000000';
      expectCode(await verify({ mfaToken: await mfaToken('MFA_REQUIRED'), code: wrong }), 401, ERROR_CODES.MFA_INVALID_CODE);
      const rows = await ctx.owner.platformAuditLog.findMany({ where: { action: 'PLATFORM_MFA_FAILED' } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ platformAdminId: adminId, details: { method: 'totp' } });
      expect(JSON.stringify(rows[0])).not.toContain(wrong);
    });

    it('needs exactly one of code and recoveryCode (422)', async () => {
      const token = await mfaToken('MFA_REQUIRED');
      await verify({ mfaToken: token }).expect(422);
      await verify({ mfaToken: token, code: code(secret), recoveryCode: 'abcde-fghij' }).expect(422);
    });

    it('five wrong passwords and five wrong codes lock the admin: one shared budget (Task 4, Ruling R10)', async () => {
      for (let i = 0; i < 5; i++) expectCode(await login(WRONG), 401, ERROR_CODES.INVALID_CREDENTIALS);
      const token = await mfaToken('MFA_REQUIRED'); // the 6th attempt: a right password keeps its unit
      const wrong = codeAt(ctx, secret) === '000000' ? '111111' : '000000';
      for (let i = 0; i < 4; i++) expectCode(await verify({ mfaToken: token, code: wrong }), 401, ERROR_CODES.MFA_INVALID_CODE);
      // The fifth wrong code is the 11th attempt in the window: refused before it is checked.
      expectCode(await verify({ mfaToken: token, code: wrong }), 429, ERROR_CODES.RATE_LIMITED);
      expectCode(await verify({ mfaToken: token, code: code(secret) }), 429, ERROR_CODES.RATE_LIMITED);
      expectCode(await login(), 429, ERROR_CODES.RATE_LIMITED);
    });

    it('a full sign-in gives the budget back', async () => {
      for (let i = 0; i < 8; i++) expectCode(await login(WRONG), 401, ERROR_CODES.INVALID_CREDENTIALS);
      await verify({ mfaToken: await mfaToken('MFA_REQUIRED'), code: code(secret) }).expect(200);
      for (let i = 0; i < 9; i++) expectCode(await login(WRONG), 401, ERROR_CODES.INVALID_CREDENTIALS);
      expect((await login()).status).toBe(200);
    });
  });

  describe('recovery codes', () => {
    it('a recovery code works once (any case, hyphen optional), and audits PLATFORM_RECOVERY_CODE_USED', async () => {
      const { recoveryCodes } = await enrol();
      const res = await verify({ mfaToken: await mfaToken('MFA_REQUIRED'), recoveryCode: recoveryCodes[0]!.toUpperCase() }).expect(200);
      expect(platformMfaVerifyResultSchema.parse(res.body).recoveryCodesRemaining).toBe(9);
      await bearer(http().get('/platform/companies'), res.body.accessToken).expect(200);
      expectCode(await verify({ mfaToken: await mfaToken('MFA_REQUIRED'), recoveryCode: recoveryCodes[0]! }), 401, ERROR_CODES.MFA_INVALID_CODE);
      const second = await verify({ mfaToken: await mfaToken('MFA_REQUIRED'), recoveryCode: recoveryCodes[1]!.replace('-', '') }).expect(200);
      expect(second.body.recoveryCodesRemaining).toBe(8);
      const used = await ctx.owner.platformAuditLog.findMany({ where: { action: 'PLATFORM_RECOVERY_CODE_USED' }, orderBy: { at: 'asc' } });
      expect(used.map((r) => r.details)).toEqual([{ remaining: 9 }, { remaining: 8 }]);
      const failed = await ctx.owner.platformAuditLog.findMany({ where: { action: 'PLATFORM_MFA_FAILED' } });
      expect(failed.map((r) => r.details)).toEqual([{ method: 'recovery' }]);
      expect((await adminRow()).recoveryCodeHashes).toHaveLength(8);
    });

    it('two parallel verifies with the same recovery code: exactly one is 200', async () => {
      const { recoveryCodes } = await enrol();
      const [t1, t2] = [await mfaToken('MFA_REQUIRED'), await mfaToken('MFA_REQUIRED')];
      const results = await Promise.all([verify({ mfaToken: t1, recoveryCode: recoveryCodes[3]! }), verify({ mfaToken: t2, recoveryCode: recoveryCodes[3]! })]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
      expect((await adminRow()).recoveryCodeHashes).toHaveLength(9);
    });

    it('two parallel verifies with two different recovery codes both succeed and both are spent', async () => {
      const { recoveryCodes } = await enrol();
      const [t1, t2] = [await mfaToken('MFA_REQUIRED'), await mfaToken('MFA_REQUIRED')];
      const results = await Promise.all([verify({ mfaToken: t1, recoveryCode: recoveryCodes[4]! }), verify({ mfaToken: t2, recoveryCode: recoveryCodes[5]! })]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      expect((await adminRow()).recoveryCodeHashes).toHaveLength(8);
    });
  });

  describe('the MFA token', () => {
    it('is not a platform bearer token, and a platform token is not an MFA token', async () => {
      const { accessToken } = await enrol();
      ctx.clock.advance(STEP_MS);
      const token = await mfaToken('MFA_REQUIRED');
      expect((await bearer(http().get('/platform/companies'), token).expect(401)).body.code).toBe(ERROR_CODES.UNAUTHENTICATED);
      const secret = await adminTotpSecret(ctx, ADMIN_EMAIL);
      expectCode(await verify({ mfaToken: accessToken, code: code(secret) }), 401, ERROR_CODES.MFA_TOKEN_INVALID);
      // A verify-stage token cannot enrol.
      expectCode(await start(token), 401, ERROR_CODES.MFA_TOKEN_INVALID);
    });

    it('an expired MFA token is MFA_TOKEN_INVALID', async () => {
      const secret = await enrollAdminDirectly(ctx, ADMIN_EMAIL);
      const now = Math.floor(Date.now() / 1000);
      const expired = new JwtService().sign(
        { sub: adminId, sv: 0, stage: 'verify', iat: now - 600, exp: now - 300 },
        { secret: process.env.PLATFORM_JWT_SECRET! },
      );
      const withAud = new JwtService().sign(
        { sub: adminId, sv: 0, stage: 'verify', aud: 'raseed-platform-mfa', iat: now - 600, exp: now - 300 },
        { secret: process.env.PLATFORM_JWT_SECRET! },
      );
      expectCode(await verify({ mfaToken: expired, code: code(secret) }), 401, ERROR_CODES.MFA_TOKEN_INVALID);
      expectCode(await verify({ mfaToken: withAud, code: code(secret) }), 401, ERROR_CODES.MFA_TOKEN_INVALID);
      // The same claims, unexpired, are accepted: the refusal above was the expiry.
      const fresh = new JwtService().sign(
        { sub: adminId, sv: 0, stage: 'verify' },
        { secret: process.env.PLATFORM_JWT_SECRET!, audience: 'raseed-platform-mfa', expiresIn: 300 },
      );
      await verify({ mfaToken: fresh, code: code(secret) }).expect(200);
    });

    it('without PLATFORM_MFA_KEY the MFA routes refuse with INTERNAL (Ruling R3)', async () => {
      const token = await mfaToken('MFA_ENROLL_REQUIRED');
      const saved = process.env.PLATFORM_MFA_KEY;
      delete process.env.PLATFORM_MFA_KEY;
      resetEnvCache();
      try {
        expectCode(await start(token), 500, ERROR_CODES.INTERNAL);
      } finally {
        process.env.PLATFORM_MFA_KEY = saved;
        resetEnvCache();
      }
      expect((await adminRow()).totpPendingEnc).toBeNull();
    });
  });

  describe('platform:reset-mfa (Ruling M10-c, R8)', () => {
    const deps = (breached = new OffChecker()) => ({
      directory: ctx.app.get(PlatformDirectoryService),
      accountLock: ctx.app.get(AccountLockService),
      passwords: ctx.app.get(PasswordService),
      breached,
    });
    const NEW_PASSWORD = 'a fresh platform passphrase';
    /** The child's environment: the test process's, minus any PLATFORM_ADMIN_PASSWORD, plus `extra`. */
    const childEnv = (extra: Record<string, string> = {}) => {
      const { PLATFORM_ADMIN_PASSWORD: _unset, ...rest } = process.env;
      return { ...rest, ...extra };
    };
    const runCli = (env: NodeJS.ProcessEnv, ...args: string[]) =>
      spawnSync(process.execPath, [require.resolve('tsx/cli'), 'scripts/reset-platform-mfa.ts', ...args], {
        cwd: join(__dirname, '..'),
        env,
        encoding: 'utf8',
        timeout: 60_000,
      });

    it('clears every MFA column, revokes old tokens, unlocks the admin, audits, and the next sign-in enrols', async () => {
      const { accessToken } = await enrol();
      ctx.clock.advance(STEP_MS);
      const pending = await mfaToken('MFA_REQUIRED');
      for (let i = 0; i < 9; i++) expectCode(await login(WRONG), 401, ERROR_CODES.INVALID_CREDENTIALS);
      expectCode(await login(), 429, ERROR_CODES.RATE_LIMITED);

      await expect(resetPlatformMfa(` ${ADMIN_EMAIL.toUpperCase()} `, deps())).resolves.toEqual({ id: adminId, email: ADMIN_EMAIL, passwordChanged: false });

      const row = await adminRow();
      expect(row).toMatchObject({ totpSecretEnc: null, totpPendingEnc: null, totpEnabledAt: null, totpLastStep: null, recoveryCodeHashes: [], sessionVersion: 2 });
      await bearer(http().get('/platform/companies'), accessToken).expect(401);
      expectCode(await verify({ mfaToken: pending, code: '123456' }), 401, ERROR_CODES.MFA_TOKEN_INVALID);
      const reset = await ctx.owner.platformAuditLog.findMany({ where: { action: 'PLATFORM_MFA_RESET' } });
      expect(reset).toHaveLength(1);
      expect(reset[0]).toMatchObject({ platformAdminId: null, details: { via: 'cli', resetAdminId: adminId } });
      expect(JSON.stringify(reset[0])).not.toContain(ADMIN_EMAIL);

      // Unlocked by the reset, and the next sign-in enrols again.
      await mfaToken('MFA_ENROLL_REQUIRED');
    });

    it('runs as a CLI process (its own hand-built services): resets and unlocks; no --email exits 1 with the usage', async () => {
      await enrol();
      for (let i = 0; i < 10; i++) expectCode(await login(WRONG), 401, ERROR_CODES.INVALID_CREDENTIALS);
      expect(await ctx.owner.rateLimitBucket.count({ where: { key: `acct:platform:id:${adminId}` } })).toBe(1);
      const run = (...args: string[]) => runCli(childEnv(), ...args);
      const hashBefore = (await adminRow()).passwordHash;
      const ok = run('--email', ADMIN_EMAIL);
      expect({ status: ok.status, stdout: ok.stdout }).toEqual({ status: 0, stdout: expect.stringContaining(`platform admin MFA reset: ${ADMIN_EMAIL} (${adminId}). `) });
      // No PLATFORM_ADMIN_PASSWORD: the password is left as it was.
      expect(await adminRow()).toMatchObject({ totpSecretEnc: null, totpEnabledAt: null, recoveryCodeHashes: [], sessionVersion: 2, passwordHash: hashBefore });
      expect(await ctx.owner.rateLimitBucket.count({ where: { key: `acct:platform:id:${adminId}` } })).toBe(0);
      await mfaToken('MFA_ENROLL_REQUIRED');
      const usage = run();
      expect(usage.status).toBe(1);
      expect(usage.stderr).toContain('usage: platform:reset-mfa --email <email>');
    }, 120_000);

    it('with PLATFORM_ADMIN_PASSWORD (Ruling R15), the CLI process also replaces the password, in the same reset', async () => {
      await enrol();
      const ok = runCli(childEnv({ PLATFORM_ADMIN_PASSWORD: NEW_PASSWORD, BREACHED_PASSWORD_CHECK: 'off' }), '--email', ADMIN_EMAIL);
      expect({ status: ok.status, stdout: ok.stdout }).toEqual({
        status: 0,
        stdout: expect.stringContaining(`platform admin MFA reset: ${ADMIN_EMAIL} (${adminId}), password replaced`),
      });
      expect(ok.stdout + ok.stderr).not.toContain(NEW_PASSWORD);
      const row = await adminRow();
      expect(row).toMatchObject({ totpSecretEnc: null, totpEnabledAt: null, recoveryCodeHashes: [], sessionVersion: 2 });
      expect(row.passwordHash.startsWith('$argon2')).toBe(true);
      expect(await new PasswordService().verify(row.passwordHash, NEW_PASSWORD)).toBe(true);
      expectCode(await login(), 401, ERROR_CODES.INVALID_CREDENTIALS);
      expect(platformLoginResultSchema.parse((await login(NEW_PASSWORD)).body).status).toBe('MFA_ENROLL_REQUIRED');
      const audit = await ctx.owner.platformAuditLog.findFirstOrThrow({ where: { action: 'PLATFORM_MFA_RESET' } });
      expect(audit.details).toEqual({ via: 'cli', resetAdminId: adminId, passwordChanged: true });
    }, 120_000);

    it('refuses a breached or too-short new password and changes nothing: not the password, the MFA columns or sessions', async () => {
      await enrol();
      const before = await adminRow();
      const breached = { isBreached: jest.fn(async () => true) };
      await expect(resetPlatformMfa(ADMIN_EMAIL, deps(breached), NEW_PASSWORD)).rejects.toThrow(/known data breach/);
      expect(breached.isBreached).toHaveBeenCalledWith(NEW_PASSWORD);
      await expect(resetPlatformMfa(ADMIN_EMAIL, deps(), 'too short')).rejects.toThrow(/12 to 128 characters/);
      expect(await adminRow()).toEqual(before);
      expect(await ctx.owner.platformAuditLog.count({ where: { action: 'PLATFORM_MFA_RESET' } })).toBe(0);
      // Without a new password the reset goes ahead and the password stays.
      await expect(resetPlatformMfa(ADMIN_EMAIL, deps(breached))).resolves.toMatchObject({ passwordChanged: false });
      expect((await adminRow()).passwordHash).toBe(before.passwordHash);
      expect(breached.isBreached).toHaveBeenCalledTimes(1);
    });

    it('refuses an unknown or invalid email and changes nothing', async () => {
      await expect(resetPlatformMfa('nobody@mfa.test', deps())).rejects.toThrow(/no platform admin/);
      await expect(resetPlatformMfa('not-an-email', deps())).rejects.toThrow(/invalid input/);
      expect(await ctx.owner.platformAuditLog.count()).toBe(0);
    });
  });

  describe('logs', () => {
    it('no secret, code, recovery code or MFA token appears in any log line (capture stream)', async () => {
      // This test's own full run, on top of everything the earlier tests logged into the same stream.
      const { recoveryCodes } = await enrol();
      ctx.clock.advance(STEP_MS);
      const secret = await adminTotpSecret(ctx, ADMIN_EMAIL);
      await verify({ mfaToken: await mfaToken('MFA_REQUIRED'), code: code(secret) }).expect(200);
      await verify({ mfaToken: await mfaToken('MFA_REQUIRED'), recoveryCode: recoveryCodes[2]! }).expect(200);
      await verify({ mfaToken: await mfaToken('MFA_REQUIRED'), code: code(secret) }).expect(401);
      sensitive.add(testMfaKey().toString('base64'));

      expect(lines.length).toBeGreaterThan(20);
      expect(lines.some((l) => l.includes('platform admin password accepted'))).toBe(true);
      const all = lines.join('\n');
      expect(sensitive.size).toBeGreaterThan(30);
      for (const value of sensitive) expect(all.includes(value)).toBe(false);
      // A 6-digit code is short enough to occur by chance inside an id, so it is checked as a standalone token in each value.
      const leaves: string[] = [];
      const walk = (v: unknown): void => {
        if (v && typeof v === 'object') Object.values(v).forEach(walk);
        else leaves.push(String(v));
      };
      lines.forEach((l) => walk(JSON.parse(l)));
      for (const c of codes) {
        const alone = new RegExp(`(^|[^0-9a-zA-Z-])${c}($|[^0-9a-zA-Z-])`);
        expect(leaves.filter((leaf) => alone.test(leaf))).toEqual([]);
      }
    });

    it('M20 (D-188): no log line carries an `ip` key at any depth (log lines are shipped to Better Stack)', () => {
      // Runs after the test above, so `lines` holds this file's whole run: password steps, full sign-ins and failures.
      expect(lines.some((l) => l.includes('platform admin password accepted'))).toBe(true);
      expect(lines.some((l) => l.includes('platform admin signed in'))).toBe(true);
      const keys: string[] = [];
      const walkKeys = (v: unknown): void => {
        if (v && typeof v === 'object') {
          for (const [k, child] of Object.entries(v)) {
            keys.push(k);
            walkKeys(child);
          }
        }
      };
      lines.forEach((l) => walkKeys(JSON.parse(l)));
      expect(keys.length).toBeGreaterThan(100); // the walk sees the lines' keys
      expect(keys.filter((k) => k.toLowerCase() === 'ip')).toEqual([]);
    });
  });
});
