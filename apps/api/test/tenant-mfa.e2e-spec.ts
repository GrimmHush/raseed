import { Writable } from 'node:stream';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import { ERROR_CODES, mfaRequiredDetailsSchema } from '@raseed/shared';
import { AccountLockService } from '../src/auth/account-lock.service';
import { AuditService } from '../src/audit/audit.service';
import { AuthService } from '../src/auth/auth.service';
import { PasswordService } from '../src/auth/password.service';
import { MFA_TOKEN_AUDIENCE, TOKEN_ISSUER } from '../src/auth/token.service';
import { keyId } from '../src/common/mfa/mfa-crypto';
import { hashRecoveryCode } from '../src/common/mfa/recovery-codes';
import { base32Decode, base32Encode } from '../src/common/mfa/totp';
import { resetEnvCache } from '../src/config/env';
import { EmailRegistry } from '../src/email/email.registry';
import { FakeEmailProvider } from '../src/email/fake.provider';
import { mfaResetEmail } from '../src/email/templates';
import { PrismaService } from '../src/prisma/prisma.service';
import { parseArgs, resetTenantMfa } from '../scripts/reset-tenant-mfa';
import { createTestApp, resetDb, resetThrottle, type TestApp } from './helpers/app';
import { codeAt } from './helpers/platform';
import { enrolUserDirectly, testTenantMfaKey } from './helpers/tenant-mfa';

const PASSWORD = 'correct horse battery';
const WRONG = 'not the passphrase at all';
const T0 = new Date('2027-05-03T09:00:10.000Z');
const STEP_MS = 30_000;
const LIMIT = 10; // AUTH_ACCOUNT_FAIL_LIMIT's default

/**
 * M14 (O1, Ruling M14-g, D-110): optional two-step sign-in (TOTP) for tenant users. The password step of an enrolled
 * user answers 401 MFA_REQUIRED with a five-minute challenge and changes nothing; POST /auth/mfa/verify spends a code
 * (or a recovery code) and binds the session with a compare-and-set on sessionVersion, in one transaction, so a
 * challenge signs in at most once. Password and code guesses share the per-account budget.
 */
describe('tenant two-step sign-in (M14, D-110)', () => {
  let ctx: TestApp;
  let founder: { id: string; companyId: string; email: string };
  const lines: string[] = [];
  /** Every secret, recovery code and token this file sees, checked against the whole log at the end. */
  const sensitive = new Set<string>();
  const codes = new Set<string>();

  const http = () => request(ctx.app.getHttpServer());
  const bearer = (r: request.Test, token: string) => r.set('Authorization', `Bearer ${token}`);
  const login = async (deviceId: string, password = PASSWORD, identifier = founder.email) => {
    const res = await http().post('/auth/login').send({ identifier, password, deviceId });
    if (typeof res.body?.details?.mfaToken === 'string') sensitive.add(res.body.details.mfaToken);
    if (typeof res.body?.accessToken === 'string') sensitive.add(res.body.accessToken);
    return res;
  };
  /** The challenge from an enrolled user's password step (asserting the 401 MFA_REQUIRED shape). */
  const challenge = async (deviceId: string, identifier = founder.email) => {
    const res = await login(deviceId, PASSWORD, identifier);
    expect({ status: res.status, code: res.body.code }).toEqual({ status: 401, code: ERROR_CODES.MFA_REQUIRED });
    return mfaRequiredDetailsSchema.parse(res.body.details).mfaToken;
  };
  const code = (secret: Buffer, offset = 0) => {
    const c = codeAt(ctx, secret, offset);
    codes.add(c);
    return c;
  };
  const verify = async (body: Record<string, unknown>) => {
    const res = await http().post('/auth/mfa/verify').send(body);
    if (typeof res.body?.accessToken === 'string') sensitive.add(res.body.accessToken);
    return res;
  };
  const expectCode = (res: request.Response, status: number, errorCode: string) => {
    expect({ status: res.status, code: res.body.code }).toEqual({ status, code: errorCode });
  };
  const userRow = (id = founder.id) => ctx.owner.user.findUniqueOrThrow({ where: { id } });
  const mfaRow = (id = founder.id) => ctx.owner.userMfa.findUnique({ where: { userId: id } });
  const rowsOf = async (action: string) => {
    await ctx.app.get(AuthService).settled();
    return ctx.owner.auditLog.findMany({ where: { action }, orderBy: [{ at: 'asc' }, { id: 'asc' }] });
  };
  const refreshCookieOf = (res: request.Response): string | undefined =>
    ((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []).find((c) => c.startsWith('raseed_rt='))?.split(';')[0];
  const enrol = async (user: { id: string; companyId: string } = founder) => {
    const enrolled = await enrolUserDirectly(ctx, user);
    sensitive.add(base32Encode(enrolled.secret));
    enrolled.recoveryCodes.forEach((c) => sensitive.add(c));
    return enrolled;
  };
  /** A whole sign-in on `deviceId` (password, then a code at `offset` steps), returning the 200. */
  const signIn = async (secret: Buffer, deviceId: string, offset = 0) => {
    const res = await verify({ mfaToken: await challenge(deviceId), code: code(secret, offset) });
    expect(res.status).toBe(200);
    return res;
  };

  /**
   * Holds every request at the per-account reserve until `n` have arrived, so all of them have done their reads
   * (the verify step's pre-transaction check; a /me/mfa route's read inside its transaction) before any of them
   * commits. Only the conditional writes can then stop the second one.
   */
  const holdVerifiesUntil = (n: number) => {
    const lock = ctx.app.get(AccountLockService);
    const reserve = lock.reserveAttempt.bind(lock);
    let arrived = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    return jest.spyOn(lock, 'reserveAttempt').mockImplementation(async (key: string) => {
      await reserve(key);
      arrived += 1;
      if (arrived === n) release();
      await gate;
    });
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
    const email = 'founder@mfa.test';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'MFA Co', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    founder = { id: signup.body.user.id, companyId: signup.body.company.id, email };
  });

  describe('the password step of an enrolled user', () => {
    it('a user without two-step sign-in still signs in with the password alone (control)', async () => {
      const res = await login('device-a');
      expect(res.status).toBe(200);
      expect(refreshCookieOf(res)).toBeDefined();
    });

    it('answers 401 MFA_REQUIRED with a challenge, sets no cookie and writes no USER_LOGGED_IN', async () => {
      await enrol();
      const before = await rowsOf('USER_LOGGED_IN');
      const res = await login('device-a');
      expectCode(res, 401, ERROR_CODES.MFA_REQUIRED);
      expect(typeof res.body.details.mfaToken).toBe('string');
      expect(Object.keys(res.body.details)).toEqual(['mfaToken']);
      expect(res.body.accessToken).toBeUndefined();
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(await rowsOf('USER_LOGGED_IN')).toHaveLength(before.length);
    });

    it("the password step alone does not replace the other device's session", async () => {
      const { secret } = await enrol();
      const deviceA = await signIn(secret, 'device-a');
      const tokenA: string = deviceA.body.accessToken;
      const cookieA = refreshCookieOf(deviceA)!;
      const bound = await userRow();
      const loginRows = (await rowsOf('USER_LOGGED_IN')).length;

      // Someone with the password, but not the authenticator, on another device.
      ctx.clock.advance(STEP_MS);
      await challenge('device-b');

      const after = await userRow();
      expect({ sv: after.sessionVersion, device: after.activeDeviceId, last: after.lastLoginDeviceId }).toEqual({
        sv: bound.sessionVersion,
        device: 'device-a',
        last: 'device-a',
      });
      await bearer(http().get('/me'), tokenA).expect(200);
      await http().post('/auth/refresh').set('Cookie', cookieA).expect(200);
      expect(await rowsOf('USER_LOGGED_IN')).toHaveLength(loginRows);
    });

    it('a wrong password for an enrolled user is the ordinary 401 INVALID_CREDENTIALS, with no challenge', async () => {
      await enrol();
      const res = await login('device-a', WRONG);
      expectCode(res, 401, ERROR_CODES.INVALID_CREDENTIALS);
      expect(res.body.details).toBeUndefined();
    });
  });

  describe('POST /auth/mfa/verify', () => {
    it('a code finishes the sign-in: the login answer, the cookie, the device bound, USER_LOGGED_IN with mfa totp', async () => {
      const { secret } = await enrol();
      const before = await userRow();
      const res = await verify({ mfaToken: await challenge('device-a'), code: code(secret) });
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual(['accessToken', 'company', 'user']);
      expect(res.body.user).toMatchObject({ id: founder.id, role: 'MANAGEMENT', mustChangePassword: false });
      expect(refreshCookieOf(res)).toBeDefined();
      const after = await userRow();
      expect(after.sessionVersion).toBe(before.sessionVersion + 1);
      expect(after.activeDeviceId).toBe('device-a');
      expect(after.lastLoginDeviceId).toBe('device-a');
      await bearer(http().get('/me'), res.body.accessToken).expect(200);
      const [row] = (await rowsOf('USER_LOGGED_IN')).slice(-1);
      expect(row).toMatchObject({ entityId: founder.id, deviceId: 'device-a' });
      expect(row!.after).toMatchObject({ mfa: 'totp' });
    });

    it('binds the device the password step named, not one the verify request could choose', async () => {
      const { secret } = await enrol();
      const res = await verify({ mfaToken: await challenge('device-a'), code: code(secret) });
      expect(res.status).toBe(200);
      expect(new JwtService().decode(res.body.accessToken)).toMatchObject({ did: 'device-a' });
    });

    it('a replayed code is refused (MFA_INVALID_CODE) and audited as USER_MFA_FAILED without the code', async () => {
      const { secret } = await enrol();
      const c = code(secret);
      await verify({ mfaToken: await challenge('device-a'), code: c }).then((r) => expect(r.status).toBe(200));
      const res = await verify({ mfaToken: await challenge('device-b'), code: c });
      expectCode(res, 401, ERROR_CODES.MFA_INVALID_CODE);
      const [failed] = await rowsOf('USER_MFA_FAILED');
      expect(failed).toMatchObject({ entityId: founder.id, actorId: null, deviceId: 'device-b' });
      expect(failed!.after).toMatchObject({ method: 'totp' });
      expect(JSON.stringify(failed)).not.toContain(c);
    });

    it('a wrong code is refused and changes nothing', async () => {
      const { secret } = await enrol();
      const before = await userRow();
      const wrong = code(secret) === '000000' ? '111111' : '000000';
      expectCode(await verify({ mfaToken: await challenge('device-a'), code: wrong }), 401, ERROR_CODES.MFA_INVALID_CODE);
      const after = await userRow();
      expect({ sv: after.sessionVersion, device: after.activeDeviceId }).toEqual({ sv: before.sessionVersion, device: before.activeDeviceId });
    });

    it('a challenge cannot be used twice', async () => {
      const { secret, recoveryCodes } = await enrol();
      const token = await challenge('device-a');
      expect((await verify({ mfaToken: token, code: code(secret) })).status).toBe(200);
      // A later, valid code on the same challenge: the compare-and-set on sessionVersion refuses it.
      ctx.clock.advance(STEP_MS);
      expectCode(await verify({ mfaToken: token, code: code(secret) }), 401, ERROR_CODES.MFA_TOKEN_INVALID);
      // A valid recovery code on it too, and that code is not spent by the refusal.
      expectCode(await verify({ mfaToken: token, recoveryCode: recoveryCodes[0]! }), 401, ERROR_CODES.MFA_TOKEN_INVALID);
      expect((await mfaRow())!.recoveryCodeHashes).toHaveLength(10);
    });

    it('two parallel verifies give exactly one 200 (one challenge, a code and a recovery code, both past the pre-check); the loser spends nothing', async () => {
      const { secret, recoveryCodes } = await enrol();
      const token = await challenge('device-a');
      const hold = holdVerifiesUntil(2);
      try {
        const results = await Promise.all([verify({ mfaToken: token, code: code(secret) }), verify({ mfaToken: token, recoveryCode: recoveryCodes[1]! })]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
        expect(results.find((r) => r.status === 401)!.body.code).toBe(ERROR_CODES.MFA_TOKEN_INVALID);
        const recoveryWon = results[1]!.status === 200;
        expect((await mfaRow())!.recoveryCodeHashes).toHaveLength(recoveryWon ? 9 : 10);
        expect(hold).toHaveBeenCalledTimes(2);
      } finally {
        hold.mockRestore();
      }
    });

    it('two parallel verifies give exactly one 200 (one challenge, two different recovery codes, both past the pre-check); one code is spent', async () => {
      const { recoveryCodes } = await enrol();
      const token = await challenge('device-a');
      const hold = holdVerifiesUntil(2);
      try {
        const results = await Promise.all([
          verify({ mfaToken: token, recoveryCode: recoveryCodes[5]! }),
          verify({ mfaToken: token, recoveryCode: recoveryCodes[6]! }),
        ]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
        expect(results.find((r) => r.status === 401)!.body.code).toBe(ERROR_CODES.MFA_TOKEN_INVALID);
        expect((await mfaRow())!.recoveryCodeHashes).toHaveLength(9);
      } finally {
        hold.mockRestore();
      }
    });

    it('two parallel verifies give exactly one 200 (one challenge, two different valid codes)', async () => {
      const { secret } = await enrol();
      const token = await challenge('device-a');
      const hold = holdVerifiesUntil(2);
      try {
        const results = await Promise.all([verify({ mfaToken: token, code: code(secret, 0) }), verify({ mfaToken: token, code: code(secret, 1) })]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
        expect((await userRow()).activeDeviceId).toBe('device-a');
      } finally {
        hold.mockRestore();
      }
    });

    it('two parallel verifies give exactly one 200 (two challenges, the same code)', async () => {
      const { secret } = await enrol();
      const t1 = await challenge('device-a');
      const t2 = await challenge('device-b');
      const c = code(secret);
      const results = await Promise.all([verify({ mfaToken: t1, code: c }), verify({ mfaToken: t2, code: c })]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    });

    it('an MFA token is not a bearer token, and an access token is not an MFA token', async () => {
      const { secret } = await enrol();
      const token = await challenge('device-a');
      const asBearer = await bearer(http().get('/me'), token);
      expect(asBearer.status).toBe(401);
      // A token under the MFA audience and typ that also carries every access claim (role, home project, the live
      // session) is still refused: verifyAccess requires typ access and the access audience, not just the claims.
      const row = await userRow();
      const shaped = new JwtService().sign(
        { sub: founder.id, cid: founder.companyId, role: row.role, hpid: row.homeProjectId, sv: row.sessionVersion, did: row.activeDeviceId, typ: 'mfa' },
        { secret: process.env.JWT_ACCESS_SECRET!, issuer: TOKEN_ISSUER, audience: MFA_TOKEN_AUDIENCE, expiresIn: 60 },
      );
      expectCode(await bearer(http().get('/me'), shaped), 401, ERROR_CODES.UNAUTHENTICATED);
      const session = await signIn(secret, 'device-a', 1);
      expectCode(await verify({ mfaToken: session.body.accessToken, code: code(secret, 1) }), 401, ERROR_CODES.MFA_TOKEN_INVALID);
    });

    it('an expired challenge is refused', async () => {
      const { secret } = await enrol();
      const now = Math.floor(Date.now() / 1000);
      const expired = new JwtService().sign(
        { sub: founder.id, cid: founder.companyId, sv: (await userRow()).sessionVersion, did: 'device-a', typ: 'mfa', iat: now - 600, exp: now - 300 },
        { secret: process.env.JWT_ACCESS_SECRET!, issuer: TOKEN_ISSUER, audience: MFA_TOKEN_AUDIENCE },
      );
      expectCode(await verify({ mfaToken: expired, code: code(secret) }), 401, ERROR_CODES.MFA_TOKEN_INVALID);
      // The same claims, unexpired, verify: the refusal above was the expiry (control).
      const fresh = new JwtService().sign(
        { sub: founder.id, cid: founder.companyId, sv: (await userRow()).sessionVersion, did: 'device-a', typ: 'mfa' },
        { secret: process.env.JWT_ACCESS_SECRET!, issuer: TOKEN_ISSUER, audience: MFA_TOKEN_AUDIENCE, expiresIn: 60 },
      );
      expect((await verify({ mfaToken: fresh, code: code(secret) })).status).toBe(200);
    });

    it('a challenge whose company is not the user\'s is refused (RLS hides the user)', async () => {
      const { secret } = await enrol();
      const other = await http()
        .post('/auth/signup')
        .send({ companyName: 'Other Co', name: 'Other', email: 'other@mfa.test', password: PASSWORD, locale: 'en' })
        .expect(201);
      const forged = new JwtService().sign(
        { sub: founder.id, cid: other.body.company.id, sv: (await userRow()).sessionVersion, did: 'device-a', typ: 'mfa' },
        { secret: process.env.JWT_ACCESS_SECRET!, issuer: TOKEN_ISSUER, audience: MFA_TOKEN_AUDIENCE, expiresIn: 60 },
      );
      expectCode(await verify({ mfaToken: forged, code: code(secret) }), 401, ERROR_CODES.MFA_TOKEN_INVALID);
    });

    it('a recovery code signs in once, is audited, and reports how many are left; parallel spends of one code give one 200', async () => {
      const { recoveryCodes } = await enrol();
      const res = await verify({ mfaToken: await challenge('device-a'), recoveryCode: recoveryCodes[2]!.toUpperCase() });
      expect(res.status).toBe(200);
      expect(res.body.recoveryCodesRemaining).toBe(9);
      const [used] = await rowsOf('USER_RECOVERY_CODE_USED');
      expect(used!.after).toMatchObject({ remaining: 9 });
      expect(JSON.stringify(used)).not.toContain(recoveryCodes[2]!);
      expect((await rowsOf('USER_LOGGED_IN')).slice(-1)[0]!.after).toMatchObject({ mfa: 'recovery' });
      expectCode(await verify({ mfaToken: await challenge('device-b'), recoveryCode: recoveryCodes[2]! }), 401, ERROR_CODES.MFA_INVALID_CODE);

      const t1 = await challenge('device-c');
      const t2 = await challenge('device-d');
      const results = await Promise.all([verify({ mfaToken: t1, recoveryCode: recoveryCodes[3]! }), verify({ mfaToken: t2, recoveryCode: recoveryCodes[3]! })]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
      expect((await mfaRow())!.recoveryCodeHashes).toHaveLength(8);
    });

    it('refuses a body with both or neither of code and recoveryCode (422)', async () => {
      const { secret, recoveryCodes } = await enrol();
      const token = await challenge('device-a');
      expect((await verify({ mfaToken: token })).status).toBe(422);
      expect((await verify({ mfaToken: token, code: code(secret), recoveryCode: recoveryCodes[0]! })).status).toBe(422);
    });

    it('is refused from another site (403 CSRF_REJECTED), like refresh: it sets the refresh cookie', async () => {
      const { secret } = await enrol();
      const token = await challenge('device-a');
      const res = await http().post('/auth/mfa/verify').set('Sec-Fetch-Site', 'cross-site').send({ mfaToken: token, code: code(secret) });
      expectCode(res, 403, ERROR_CODES.CSRF_REJECTED);
      expect((await verify({ mfaToken: token, code: code(secret) })).status).toBe(200);
    });

    it('a deactivated user, or one whose MFA was turned off since, cannot finish the sign-in', async () => {
      const { secret } = await enrol();
      const token = await challenge('device-a');
      await ctx.owner.user.update({ where: { id: founder.id }, data: { active: false } });
      expectCode(await verify({ mfaToken: token, code: code(secret) }), 401, ERROR_CODES.MFA_TOKEN_INVALID);
      await ctx.owner.user.update({ where: { id: founder.id }, data: { active: true, mfaEnabled: false } });
      expectCode(await verify({ mfaToken: token, code: code(secret) }), 401, ERROR_CODES.MFA_TOKEN_INVALID);
    });
  });

  describe('the shared per-account budget (R10)', () => {
    it('password and codes share one budget, and the code step trips the lock with the D-109 email and row', async () => {
      const fake = ctx.app.get(EmailRegistry).provider();
      if (!(fake instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
      const { secret } = await enrol();
      const token = await challenge('device-a'); // attempt 1
      for (let i = 0; i < LIMIT - 1; i++) {
        expectCode(await verify({ mfaToken: token, code: '000000' === code(secret) ? '111111' : '000000' }), 401, ERROR_CODES.MFA_INVALID_CODE);
      }
      fake.sent.length = 0;
      // Budget spent: even the right code is refused now, and so is the password.
      expectCode(await verify({ mfaToken: token, code: code(secret) }), 429, ERROR_CODES.RATE_LIMITED);
      expectCode(await login('device-a'), 429, ERROR_CODES.RATE_LIMITED);
      expect(await rowsOf('USER_LOGIN_LOCKED')).toHaveLength(1);
      expect(fake.sent.filter((m) => m.to === founder.email)).toHaveLength(1);
      expect(await rowsOf('USER_MFA_FAILED')).toHaveLength(LIMIT - 1);
    });

    it('a full sign-in clears the budget; the password step alone does not', async () => {
      const { secret } = await enrol();
      const token = await challenge('device-a'); // 1
      for (let i = 0; i < LIMIT - 2; i++) {
        expectCode(await verify({ mfaToken: token, code: '000000' === code(secret) ? '111111' : '000000' }), 401, ERROR_CODES.MFA_INVALID_CODE);
      }
      // Attempt 10, the right code: signs in and clears the count.
      expect((await verify({ mfaToken: token, code: code(secret) })).status).toBe(200);
      // Attempt 11 would be refused if the count were still there.
      ctx.clock.advance(STEP_MS);
      await signIn(secret, 'device-b');

      // The password step alone gives nothing back: ten of them spend the whole budget.
      await resetThrottle(ctx);
      for (let i = 0; i < LIMIT; i++) await challenge('device-c');
      expectCode(await login('device-c'), 429, ERROR_CODES.RATE_LIMITED);
    });
  });

  describe('mustChangePassword comes after the code', () => {
    it('a user with a temporary password still needs the code; the session then answers PASSWORD_CHANGE_REQUIRED', async () => {
      const { secret } = await enrol();
      await ctx.owner.user.update({ where: { id: founder.id }, data: { mustChangePassword: true } });
      const res = await verify({ mfaToken: await challenge('device-a'), code: code(secret) });
      expect(res.status).toBe(200);
      expect(res.body.user.mustChangePassword).toBe(true);
      expectCode(await bearer(http().get('/projects'), res.body.accessToken), 403, ERROR_CODES.PASSWORD_CHANGE_REQUIRED);
      await bearer(http().get('/me'), res.body.accessToken).expect(200);
    });
  });

  describe('forgot-password', () => {
    it('a forgot-password reset keeps TOTP: the next sign-in still asks for the code', async () => {
      const fake = ctx.app.get(EmailRegistry).provider();
      if (!(fake instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
      const { secret } = await enrol();
      fake.sent.length = 0;
      await http().post('/auth/forgot-password').send({ email: founder.email }).expect(202);
      const m = /\/reset-password\?token=([A-Za-z0-9_-]+)/.exec(fake.sent[0]?.text ?? '');
      if (!m) throw new Error('no reset link was sent');
      const NEW = 'a brand new passphrase';
      await http().post('/auth/reset-password').send({ token: m[1], newPassword: NEW }).expect(204);

      expect((await userRow()).mfaEnabled).toBe(true);
      expect(await mfaRow()).not.toBeNull();
      const res = await login('device-a', NEW);
      expectCode(res, 401, ERROR_CODES.MFA_REQUIRED);
      expect((await verify({ mfaToken: res.body.details.mfaToken, code: code(secret) })).status).toBe(200);
    });
  });

  describe('/me/mfa: the user\'s own two-step sign-in', () => {
    const post = (path: string, token: string, body?: Record<string, unknown>) => bearer(http().post(`/me/mfa/${path}`), token).send(body ?? {});
    /** A signed-in session for a user without two-step sign-in. */
    const session = async (deviceId = 'device-a') => {
      const res = await login(deviceId);
      expect(res.status).toBe(200);
      return res.body.accessToken as string;
    };
    const startEnrolment = async (token: string) => {
      const res = await post('enroll/start', token);
      expect(res.status).toBe(200);
      sensitive.add(res.body.secret);
      return { secret: Buffer.from(base32Decode(res.body.secret)), body: res.body as { secret: string; otpauthUri: string } };
    };
    /** Enrols through the routes; returns the session token, the secret and the recovery codes. */
    const enrolThroughRoutes = async () => {
      const token = await session();
      const { secret } = await startEnrolment(token);
      const res = await post('enroll/confirm', token, { currentPassword: PASSWORD, code: code(secret) });
      expect(res.status).toBe(200);
      (res.body.recoveryCodes as string[]).forEach((c) => sensitive.add(c));
      return { token, secret, recoveryCodes: res.body.recoveryCodes as string[] };
    };
    const me = async (token: string) => (await bearer(http().get('/me'), token).expect(200)).body;

    it('enrol/start answers the secret and the otpauth URI (issuer Raseed Stock, the email), stores it encrypted as pending, and turns nothing on', async () => {
      const token = await session();
      const { secret, body } = await startEnrolment(token);
      expect(Object.keys(body).sort()).toEqual(['otpauthUri', 'secret']);
      expect(body.secret).toMatch(/^[A-Z2-7]{32}$/);
      expect(body.otpauthUri).toBe(
        `otpauth://totp/Raseed%20Stock:${encodeURIComponent(founder.email)}?secret=${body.secret}&issuer=Raseed%20Stock&algorithm=SHA1&digits=6&period=30`,
      );
      const row = await mfaRow();
      expect(row).toMatchObject({ companyId: founder.companyId, totpSecretEnc: null, totpEnabledAt: null });
      expect(row!.totpPendingEnc).toMatch(/^v2\./);
      expect(row!.totpPendingEnc).not.toContain(body.secret);
      expect(row!.totpPendingEnc).not.toContain(secret.toString('base64'));
      expect((await userRow()).mfaEnabled).toBe(false);
      expect((await me(token)).mfaEnrolled).toBe(false);
      // Still a one-step sign-in.
      expect((await login('device-a')).status).toBe(200);
    });

    it('enrol/confirm with the first code turns it on: ten recovery codes, mfaEnrolled, USER_MFA_ENROLLED; the session stays; the next sign-in asks for a code', async () => {
      const before = (await userRow()).sessionVersion;
      const { token, secret, recoveryCodes } = await enrolThroughRoutes();
      expect(recoveryCodes).toHaveLength(10);
      recoveryCodes.forEach((c) => expect(c).toMatch(/^[a-z0-9]{5}-[a-z0-9]{5}$/));
      const row = await mfaRow();
      expect(row!.totpPendingEnc).toBeNull();
      expect(row!.totpSecretEnc).toMatch(/^v2\./);
      expect(row!.recoveryCodeHashes).toHaveLength(10);
      expect(row!.recoveryCodeHashes).not.toContain(recoveryCodes[0]);
      const user = await userRow();
      expect(user.mfaEnabled).toBe(true);
      expect(user.sessionVersion).toBe(before + 1); // the session() sign-in, not the enrolment
      expect((await me(token)).mfaEnrolled).toBe(true);
      const [row2] = await rowsOf('USER_MFA_ENROLLED');
      expect(row2).toMatchObject({ entityId: founder.id, actorId: founder.id });
      expect(JSON.stringify(row2)).not.toContain(recoveryCodes[0]!);
      // The code just used at confirm cannot sign in (its step is claimed).
      expectCode(await verify({ mfaToken: await challenge('device-b'), code: code(secret) }), 401, ERROR_CODES.MFA_INVALID_CODE);
      ctx.clock.advance(STEP_MS);
      expect((await verify({ mfaToken: await challenge('device-b'), code: code(secret) })).status).toBe(200);
    });

    it('enrol/confirm refuses a wrong code (401 MFA_INVALID_CODE, USER_MFA_FAILED, nothing turned on), confirm with no start (409 MFA_NOT_ENROLLED), and start or confirm once on (409 MFA_ALREADY_ENROLLED)', async () => {
      const token = await session();
      expectCode(await post('enroll/confirm', token, { currentPassword: PASSWORD, code: '123456' }), 409, ERROR_CODES.MFA_NOT_ENROLLED);
      const { secret } = await startEnrolment(token);
      const wrong = code(secret) === '000000' ? '111111' : '000000';
      expectCode(await post('enroll/confirm', token, { currentPassword: PASSWORD, code: wrong }), 401, ERROR_CODES.MFA_INVALID_CODE);
      expect((await userRow()).mfaEnabled).toBe(false);
      expect((await mfaRow())!.totpEnabledAt).toBeNull();
      expect((await rowsOf('USER_MFA_FAILED'))[0]!.after).toMatchObject({ method: 'totp' });
      expect((await post('enroll/confirm', token, { currentPassword: PASSWORD, code: code(secret) })).status).toBe(200);
      expectCode(await post('enroll/start', token), 409, ERROR_CODES.MFA_ALREADY_ENROLLED);
      ctx.clock.advance(STEP_MS);
      expectCode(await post('enroll/confirm', token, { currentPassword: PASSWORD, code: code(secret) }), 409, ERROR_CODES.MFA_ALREADY_ENROLLED);
    });

    it('a second enrol/start replaces the pending secret: a code from the first is refused', async () => {
      const token = await session();
      const first = await startEnrolment(token);
      const second = await startEnrolment(token);
      expect(second.body.secret).not.toBe(first.body.secret);
      expectCode(await post('enroll/confirm', token, { currentPassword: PASSWORD, code: code(first.secret) }), 401, ERROR_CODES.MFA_INVALID_CODE);
      expect((await post('enroll/confirm', token, { currentPassword: PASSWORD, code: code(second.secret) })).status).toBe(200);
    });

    it('two parallel confirms, both past their reads, give exactly one set of recovery codes', async () => {
      const token = await session();
      const { secret } = await startEnrolment(token);
      const c = code(secret);
      const hold = holdVerifiesUntil(2);
      try {
        const results = await Promise.all([post('enroll/confirm', token, { currentPassword: PASSWORD, code: c }), post('enroll/confirm', token, { currentPassword: PASSWORD, code: c })]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
        const winner = results.find((r) => r.status === 200)!;
        expect((await mfaRow())!.recoveryCodeHashes).toEqual((winner.body.recoveryCodes as string[]).map(hashRecoveryCode));
        expect(await rowsOf('USER_MFA_ENROLLED')).toHaveLength(1);
      } finally {
        hold.mockRestore();
      }
    });

    it('two parallel recovery-code requests with one code, both past their reads, give exactly one 200 (the step is claimed once)', async () => {
      const { token, secret } = await enrolThroughRoutes();
      ctx.clock.advance(STEP_MS);
      const c = code(secret);
      const hold = holdVerifiesUntil(2);
      try {
        const results = await Promise.all([post('recovery-codes', token, { code: c }), post('recovery-codes', token, { code: c })]);
        expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
        expect(await rowsOf('USER_RECOVERY_CODES_REGENERATED')).toHaveLength(1);
      } finally {
        hold.mockRestore();
      }
    });

    it('disable needs the current password and a fresh code; it turns it off, keeps the session, and the next sign-in is one step again', async () => {
      const { token, secret } = await enrolThroughRoutes();
      ctx.clock.advance(STEP_MS);
      expectCode(await post('disable', token, { currentPassword: WRONG, code: code(secret) }), 401, ERROR_CODES.WRONG_CURRENT_PASSWORD);
      const wrong = code(secret) === '000000' ? '111111' : '000000';
      expectCode(await post('disable', token, { currentPassword: PASSWORD, code: wrong }), 401, ERROR_CODES.MFA_INVALID_CODE);
      expect((await userRow()).mfaEnabled).toBe(true);
      expect((await post('disable', token, { currentPassword: PASSWORD, code: code(secret) })).body).toEqual({});
      expect((await userRow()).mfaEnabled).toBe(false);
      expect(await mfaRow()).toBeNull();
      expect((await me(token)).mfaEnrolled).toBe(false);
      expect(await rowsOf('USER_MFA_DISABLED')).toHaveLength(1);
      expect((await login('device-b')).status).toBe(200);
      expectCode(await post('disable', (await session('device-c')), { currentPassword: PASSWORD, code: '000000' }), 409, ERROR_CODES.MFA_NOT_ENROLLED);
    });

    it('the code that just signed in cannot also turn two-step sign-in off (the step is claimed)', async () => {
      const { secret } = await enrol();
      const signedIn = await verify({ mfaToken: await challenge('device-a'), code: code(secret) });
      expect(signedIn.status).toBe(200);
      expectCode(
        await post('disable', signedIn.body.accessToken, { currentPassword: PASSWORD, code: code(secret) }),
        401,
        ERROR_CODES.MFA_INVALID_CODE,
      );
      expect((await userRow()).mfaEnabled).toBe(true);
    });

    it('a challenge issued before a disable is dead after it', async () => {
      const { token, secret } = await enrolThroughRoutes();
      const pending = await challenge('device-b');
      ctx.clock.advance(STEP_MS);
      expect((await post('disable', token, { currentPassword: PASSWORD, code: code(secret) })).status).toBe(200);
      ctx.clock.advance(STEP_MS);
      expectCode(await verify({ mfaToken: pending, code: code(secret) }), 401, ERROR_CODES.MFA_TOKEN_INVALID);
    });

    it('recovery-codes replaces every earlier code, with USER_RECOVERY_CODES_REGENERATED', async () => {
      const { token, secret, recoveryCodes: old } = await enrolThroughRoutes();
      ctx.clock.advance(STEP_MS);
      const res = await post('recovery-codes', token, { code: code(secret) });
      expect(res.status).toBe(200);
      const fresh: string[] = res.body.recoveryCodes;
      fresh.forEach((c) => sensitive.add(c));
      expect(fresh).toHaveLength(10);
      expect(fresh).not.toContain(old[0]);
      expectCode(await verify({ mfaToken: await challenge('device-b'), recoveryCode: old[0]! }), 401, ERROR_CODES.MFA_INVALID_CODE);
      expect((await verify({ mfaToken: await challenge('device-c'), recoveryCode: fresh[0]! })).status).toBe(200);
      expect((await rowsOf('USER_RECOVERY_CODES_REGENERATED'))[0]!.after).toEqual({ count: 10 });
    });

    it('wrong codes on /me/mfa spend the per-account budget the sign-in uses', async () => {
      const { token, secret } = await enrolThroughRoutes();
      const wrong = () => (code(secret) === '000000' ? '111111' : '000000');
      for (let i = 0; i < LIMIT; i++) expectCode(await post('recovery-codes', token, { code: wrong() }), 401, ERROR_CODES.MFA_INVALID_CODE);
      expectCode(await post('recovery-codes', token, { code: wrong() }), 429, ERROR_CODES.RATE_LIMITED);
      expectCode(await login('device-b'), 429, ERROR_CODES.RATE_LIMITED);
    });

    it('is refused to a user who must change a temporary password (403 PASSWORD_CHANGE_REQUIRED), and works for every tenant role', async () => {
      const token = await session();
      await ctx.owner.user.update({ where: { id: founder.id }, data: { mustChangePassword: true } });
      expectCode(await post('enroll/start', token), 403, ERROR_CODES.PASSWORD_CHANGE_REQUIRED);
      await ctx.owner.user.update({ where: { id: founder.id }, data: { mustChangePassword: false } });

      const project = await ctx.owner.project.create({ data: { companyId: founder.companyId, name: 'Site' } });
      const keeperEmail = 'keeper@mfa.test';
      await ctx.owner.user.create({
        data: {
          companyId: founder.companyId,
          homeProjectId: project.id,
          role: 'STOREKEEPER',
          name: 'Keeper',
          email: keeperEmail,
          passwordHash: await ctx.app.get(PasswordService).hash(PASSWORD),
        },
      });
      const keeper = await login('device-k', PASSWORD, keeperEmail);
      expect(keeper.status).toBe(200);
      const { secret } = await startEnrolment(keeper.body.accessToken);
      expect((await post('enroll/confirm', keeper.body.accessToken, { currentPassword: PASSWORD, code: code(secret) })).status).toBe(200);
      expectCode(await login('device-k2', PASSWORD, keeperEmail), 401, ERROR_CODES.MFA_REQUIRED);
    });

    it('a secret read under TENANT_MFA_KEY_PREVIOUS still verifies and is written back under the new key', async () => {
      const { secret } = await enrol();
      const oldKey = process.env.TENANT_MFA_KEY;
      const oldBlob = (await mfaRow())!.totpSecretEnc!;
      process.env.TENANT_MFA_KEY_PREVIOUS = oldKey;
      process.env.TENANT_MFA_KEY = Buffer.alloc(32, 7).toString('base64');
      resetEnvCache();
      try {
        expect((await verify({ mfaToken: await challenge('device-a'), code: code(secret) })).status).toBe(200);
        const newBlob = (await mfaRow())!.totpSecretEnc!;
        expect(newBlob.split('.')[1]).not.toBe(oldBlob.split('.')[1]);
        expect(newBlob.split('.')[1]).toBe(keyId(Buffer.alloc(32, 7)));
      } finally {
        process.env.TENANT_MFA_KEY = oldKey;
        delete process.env.TENANT_MFA_KEY_PREVIOUS;
        resetEnvCache();
      }
    });
  });

  describe('resets: MANAGEMENT and the operator CLI', () => {
    /** A colleague in the founder's company, with a real password. */
    const colleague = async (role: 'STOREKEEPER' | 'MANAGEMENT', email: string) => {
      const project = await ctx.owner.project.create({ data: { companyId: founder.companyId, name: `Site ${email}` } });
      return ctx.owner.user.create({
        data: {
          companyId: founder.companyId,
          homeProjectId: role === 'MANAGEMENT' ? null : project.id,
          role,
          name: `Colleague ${role}`,
          email,
          locale: 'ar',
          passwordHash: await ctx.app.get(PasswordService).hash(PASSWORD),
        },
      });
    };
    const resetOf = (id: string, token: string) => bearer(http().post(`/users/${id}/mfa/reset`), token).send({});

    it('MANAGEMENT reset clears TOTP, bumps the session, is audited; refused on oneself and for other roles', async () => {
      const fake = ctx.app.get(EmailRegistry).provider();
      if (!(fake instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
      const keeper = await colleague('STOREKEEPER', 'keeper@mfa.test');
      const { secret } = await enrol({ id: keeper.id, companyId: founder.companyId });
      const keeperSession = await verify({ mfaToken: await challenge('device-k', 'keeper@mfa.test'), code: code(secret) });
      expect(keeperSession.status).toBe(200);
      const keeperToken: string = keeperSession.body.accessToken;
      const managerToken = (await login('device-m')).body.accessToken as string;

      // Other roles: 403. Oneself: 409, whether or not it is on.
      expectCode(await resetOf(founder.id, keeperToken), 403, ERROR_CODES.FORBIDDEN);
      expectCode(await resetOf(keeper.id, keeperToken), 403, ERROR_CODES.FORBIDDEN);
      expectCode(await resetOf(founder.id, managerToken), 409, ERROR_CODES.CANNOT_RESET_OWN_MFA);
      await enrol(); // the manager's own, on: still refused, and still on
      expectCode(await resetOf(founder.id, managerToken), 409, ERROR_CODES.CANNOT_RESET_OWN_MFA);
      expect((await userRow(founder.id)).mfaEnabled).toBe(true);
      expect((await userRow(keeper.id)).mfaEnabled).toBe(true);

      // A challenge the keeper's phone-holder started, and a spent lock: both end with the reset.
      ctx.clock.advance(STEP_MS);
      const pending = await challenge('device-x', 'keeper@mfa.test');
      const before = await userRow(keeper.id);
      fake.sent.length = 0;

      const res = await resetOf(keeper.id, managerToken);
      expect({ status: res.status, body: res.body }).toEqual({ status: 201, body: {} });
      const after = await userRow(keeper.id);
      expect(after.mfaEnabled).toBe(false);
      expect(after.sessionVersion).toBe(before.sessionVersion + 1);
      expect(after.passwordHash).toBe(before.passwordHash);
      expect(await mfaRow(keeper.id)).toBeNull();
      expectCode(await bearer(http().get('/me'), keeperToken), 401, ERROR_CODES.SESSION_REPLACED);
      expectCode(await verify({ mfaToken: pending, code: code(secret) }), 401, ERROR_CODES.MFA_TOKEN_INVALID);
      const [row] = await rowsOf('USER_MFA_RESET');
      expect(row).toMatchObject({ entityId: keeper.id, actorId: founder.id, after: { mfaEnabled: false } });
      expect(fake.sent.map((m) => m.to)).toEqual(['keeper@mfa.test']);
      expect(fake.sent[0]!.subject).toBe(mfaResetEmail('ar').subject);
      // One step again; a second reset has nothing to reset.
      expect((await login('device-k2', PASSWORD, 'keeper@mfa.test')).status).toBe(200);
      expectCode(await resetOf(keeper.id, managerToken), 409, ERROR_CODES.MFA_NOT_ENROLLED);
    });

    it('a MANAGEMENT reset clears the target\'s sign-in lock; another company\'s user is 404', async () => {
      const keeper = await colleague('STOREKEEPER', 'locked@mfa.test');
      await enrol({ id: keeper.id, companyId: founder.companyId });
      for (let i = 0; i < LIMIT; i++) expectCode(await login('device-l', WRONG, 'locked@mfa.test'), 401, ERROR_CODES.INVALID_CREDENTIALS);
      expectCode(await login('device-l', PASSWORD, 'locked@mfa.test'), 429, ERROR_CODES.RATE_LIMITED);
      const managerToken = (await login('device-m')).body.accessToken as string;
      expect((await resetOf(keeper.id, managerToken)).status).toBe(201);
      expect((await login('device-l', PASSWORD, 'locked@mfa.test')).status).toBe(200);

      const other = await http()
        .post('/auth/signup')
        .send({ companyName: 'Other Co', name: 'Other', email: 'other@mfa.test', password: PASSWORD, locale: 'en' })
        .expect(201);
      await enrol({ id: other.body.user.id, companyId: other.body.company.id });
      expectCode(await resetOf(other.body.user.id, managerToken), 404, ERROR_CODES.NOT_FOUND);
      expect((await userRow(other.body.user.id)).mfaEnabled).toBe(true);
    });

    it('the operator CLI resets a user named by company and email: system actor, via cli, session bumped; refuses the wrong company, an unknown or unenrolled user', async () => {
      const deps = { prisma: ctx.app.get(PrismaService), audit: ctx.app.get(AuditService), accountLock: ctx.app.get(AccountLockService) };
      const other = await http()
        .post('/auth/signup')
        .send({ companyName: 'Other Co', name: 'Other', email: 'other@mfa.test', password: PASSWORD, locale: 'en' })
        .expect(201);
      await enrol();
      const before = await userRow();

      await expect(resetTenantMfa(other.body.company.id, { email: founder.email }, deps)).rejects.toThrow(/no user with email/);
      await expect(resetTenantMfa('not-a-uuid', { email: founder.email }, deps)).rejects.toThrow(/company must be a uuid/);
      await expect(resetTenantMfa(founder.companyId, { email: 'nobody@mfa.test' }, deps)).rejects.toThrow(/no user with email/);
      expect((await userRow()).mfaEnabled).toBe(true);

      expect(await resetTenantMfa(founder.companyId, { email: founder.email.toUpperCase() }, deps)).toEqual({ id: founder.id, contact: founder.email });
      const after = await userRow();
      expect(after.mfaEnabled).toBe(false);
      expect(after.sessionVersion).toBe(before.sessionVersion + 1);
      expect(await mfaRow()).toBeNull();
      const [row] = await rowsOf('USER_MFA_RESET');
      expect(row).toMatchObject({ entityId: founder.id, actorId: null, after: { mfaEnabled: false, via: 'cli' } });
      await expect(resetTenantMfa(founder.companyId, { email: founder.email }, deps)).rejects.toThrow(/not on/);
      expect(parseArgs(['--company', 'c', '--email=e@x.test'])).toEqual({ company: 'c', email: 'e@x.test' });
      expect(parseArgs(['--company=c', '--phone', '+254712345678'])).toEqual({ company: 'c', phone: '+254712345678' });
    });
  });

  describe('fix round 1', () => {
    it('the operator CLI finds a phone-only owner by phone (E.164), and refuses both, neither or a malformed phone', async () => {
      const deps = { prisma: ctx.app.get(PrismaService), audit: ctx.app.get(AuditService), accountLock: ctx.app.get(AccountLockService) };
      const phone = '+254712345678';
      await ctx.owner.user.update({ where: { id: founder.id }, data: { email: null, phone } });
      await enrol();
      await expect(resetTenantMfa(founder.companyId, {}, deps)).rejects.toThrow(/exactly one/);
      await expect(resetTenantMfa(founder.companyId, { email: 'a@b.test', phone }, deps)).rejects.toThrow(/exactly one/);
      await expect(resetTenantMfa(founder.companyId, { phone: '0712345678' }, deps)).rejects.toThrow(/E\.164/);
      await expect(resetTenantMfa(founder.companyId, { phone: '+254700000000' }, deps)).rejects.toThrow(/no user with phone/);
      expect((await userRow()).mfaEnabled).toBe(true);
      expect(await resetTenantMfa(founder.companyId, { phone: ` ${phone} ` }, deps)).toEqual({ id: founder.id, contact: phone });
      expect((await userRow()).mfaEnabled).toBe(false);
      expect(await mfaRow()).toBeNull();
      expect((await rowsOf('USER_MFA_RESET'))[0]).toMatchObject({ entityId: founder.id, actorId: null, after: { via: 'cli' } });
    });

    it('enrol/confirm needs the current password: a wrong one is 401 WRONG_CURRENT_PASSWORD, turns nothing on, and spends the budget', async () => {
      const token = (await login('device-a')).body.accessToken as string;
      const start = await bearer(http().post('/me/mfa/enroll/start'), token).send({}).expect(200);
      sensitive.add(start.body.secret);
      const secret = Buffer.from(base32Decode(start.body.secret));
      const confirm = (body: Record<string, unknown>) => bearer(http().post('/me/mfa/enroll/confirm'), token).send(body);
      expect((await confirm({ code: code(secret) })).status).toBe(422);
      expectCode(await confirm({ currentPassword: WRONG, code: code(secret) }), 401, ERROR_CODES.WRONG_CURRENT_PASSWORD);
      expect((await userRow()).mfaEnabled).toBe(false);
      for (let i = 0; i < LIMIT - 1; i++) expectCode(await confirm({ currentPassword: WRONG, code: code(secret) }), 401, ERROR_CODES.WRONG_CURRENT_PASSWORD);
      expectCode(await confirm({ currentPassword: PASSWORD, code: code(secret) }), 429, ERROR_CODES.RATE_LIMITED);
      expect((await userRow()).mfaEnabled).toBe(false);
    });
  });

  describe('logs', () => {
    it('no secret, code, recovery code or token appears in any log line (capture stream)', async () => {
      const { secret, recoveryCodes } = await enrol();
      await signIn(secret, 'device-a');
      await verify({ mfaToken: await challenge('device-b'), recoveryCode: recoveryCodes[4]! });
      await verify({ mfaToken: await challenge('device-c'), code: code(secret) });
      sensitive.add(testTenantMfaKey().toString('base64'));

      expect(lines.length).toBeGreaterThan(20);
      const all = lines.join('\n');
      expect(sensitive.size).toBeGreaterThan(12); // this test alone adds about 17 (secret, 10 recovery codes, tokens, key)
      for (const value of sensitive) expect(all.includes(value)).toBe(false);
      // A 6-digit code is short enough to occur by chance inside an id, so it is checked as a standalone token.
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
  });
});
