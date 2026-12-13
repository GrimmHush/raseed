import { Writable } from 'node:stream';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import { ERROR_CODES, mfaRequiredDetailsSchema } from '@raseed/shared';
import { AccountLockService } from '../src/auth/account-lock.service';
import { AuthService } from '../src/auth/auth.service';
import { MFA_TOKEN_AUDIENCE, TOKEN_ISSUER } from '../src/auth/token.service';
import { base32Encode } from '../src/common/mfa/totp';
import { EmailRegistry } from '../src/email/email.registry';
import { FakeEmailProvider } from '../src/email/fake.provider';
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

    /**
     * Holds every verify at the per-account reserve until `n` have arrived, so all of them have passed the
     * pre-transaction read (which already refuses a challenge whose sessionVersion has moved) before any of them
     * commits. Only the compare-and-set inside the transaction can then stop the second sign-in.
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
