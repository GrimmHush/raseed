import request from 'supertest';
import { createHash, createHmac, hkdfSync } from 'node:crypto';
import { ERROR_CODES } from '@raseed/shared';
import type { INestApplication } from '@nestjs/common';
import { AuditService, type AuditEntry } from '../src/audit/audit.service';
import { AuthService } from '../src/auth/auth.service';
import { PasswordService } from '../src/auth/password.service';
import { resetEnvCache } from '../src/config/env';
import { EmailRegistry } from '../src/email/email.registry';
import { FakeEmailProvider } from '../src/email/fake.provider';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { withoutRequestId } from './helpers/error-contract';
import { enrollAdminDirectly, platformLogin as fullPlatformLogin } from './helpers/platform';

/**
 * M10 gap 8 (Ruling M10-d): a per-account failed-login limit on top of the per-IP throttle. Ten failed
 * attempts in fifteen minutes lock the identifier, the right password included, with the IP throttle's
 * own answer (429 RATE_LIMITED). Each attempt is reserved atomically before the verify (Ruling R6), so
 * a concurrent burst cannot outrun the count. The count lives in rate_limit_buckets under a key that
 * never holds the typed email or phone: `acct:<scope>:id:<account id>` when the identifier resolves,
 * otherwise `acct:<scope>:h:<HMAC-SHA256 hex>` keyed from JWT_ACCESS_SECRET (Ruling R7).
 *
 * The IP throttle is raised far above what one case sends, so only the account limit can refuse here.
 */
const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'a brand new passphrase';
const WRONG = 'wrong password entirely';
const DEVICE = 'device-lock';
const LIMIT = 10;
const FIREFOX_LINUX = 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0';

const ENV_KEYS = ['AUTH_LOGIN_RATE_LIMIT', 'AUTH_LOGIN_RATE_TTL', 'AUTH_ACCOUNT_FAIL_LIMIT', 'AUTH_ACCOUNT_FAIL_TTL'] as const;

const founder = { companyName: 'Lock Co', name: 'Founder', email: 'founder@lock.test', phone: '+254712000111', password: PASSWORD, locale: 'en' };
const other = { companyName: 'Other Co', name: 'Other', email: 'other@lock.test', password: PASSWORD, locale: 'en' };
const ADMIN_EMAIL = 'ops@lock.test';
const ADMIN_PASSWORD = 'platform admin passphrase';

describe('per-account failed-login limit (M10 gap 8, M10-d)', () => {
  let ctx: TestApp;
  let founderId: string;
  const saved: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

  const http = () => request(ctx.app.getHttpServer());
  const login = (identifier: string, password: string) => http().post('/auth/login').send({ identifier, password, deviceId: DEVICE });
  const platformLogin = (email: string, password: string) => http().post('/platform/auth/login').send({ email, password });

  const failTimes = async (n: number, send: () => request.Test) => {
    for (let i = 0; i < n; i += 1) {
      const res = await send();
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.INVALID_CREDENTIALS });
    }
  };
  const expectLocked = (res: request.Response) => {
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.RATE_LIMITED });
  };

  beforeAll(async () => {
    // Jest shares one process across spec files, so process.env is put back in afterAll.
    for (const key of ENV_KEYS) saved[key] = process.env[key];
    process.env.AUTH_LOGIN_RATE_LIMIT = '1000';
    process.env.AUTH_LOGIN_RATE_TTL = '60';
    process.env.AUTH_ACCOUNT_FAIL_LIMIT = String(LIMIT);
    process.env.AUTH_ACCOUNT_FAIL_TTL = '900';
    resetEnvCache();
    ctx = await createTestApp();
  });

  afterAll(async () => {
    try {
      await ctx.close();
    } finally {
      for (const key of ENV_KEYS) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      resetEnvCache();
    }
  });

  beforeEach(async () => {
    // Empties rate_limit_buckets too.
    await resetDb(ctx);
    const res = await http().post('/auth/signup').send(founder).expect(201);
    founderId = res.body.user.id;
  });

  it('10 wrong passwords then the right one is refused with RATE_LIMITED', async () => {
    await failTimes(LIMIT, () => login(founder.email, WRONG));
    expectLocked(await login(founder.email, PASSWORD));
    // Still locked: a refusal is not a reset.
    expectLocked(await login(founder.email, PASSWORD));
  });

  it('a wrong password before the limit is still answered as a wrong password', async () => {
    await failTimes(LIMIT - 1, () => login(founder.email, WRONG));
    expect((await login(founder.email, PASSWORD)).status).toBe(200);
  });

  it('an unknown email locks out identically', async () => {
    const unknown = 'nobody@lock.test';
    await failTimes(LIMIT, () => login(unknown, WRONG));
    await failTimes(LIMIT, () => login(founder.email, WRONG));
    const unknownRes = await login(unknown, PASSWORD);
    const knownRes = await login(founder.email, PASSWORD);
    expectLocked(unknownRes);
    expectLocked(knownRes);
    expect(withoutRequestId(unknownRes.body)).toEqual(withoutRequestId(knownRes.body));
  });

  it('a success before the limit clears the count', async () => {
    await failTimes(LIMIT - 1, () => login(founder.email, WRONG));
    expect((await login(founder.email, PASSWORD)).status).toBe(200);
    // A fresh budget: nine more failures, and the right password still works.
    await failTimes(LIMIT - 1, () => login(founder.email, WRONG));
    expect((await login(founder.email, PASSWORD)).status).toBe(200);
  });

  it('an inactive account stays counted: ACCOUNT_INACTIVE is not a success (R6)', async () => {
    await ctx.owner.user.update({ where: { id: founderId }, data: { active: false } });
    for (let i = 0; i < LIMIT; i += 1) {
      const res = await login(founder.email, PASSWORD);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.ACCOUNT_INACTIVE });
    }
    expectLocked(await login(founder.email, PASSWORD));
  });

  it('a concurrent burst cannot outrun the count: 20 parallel guesses, at most 10 reach the verify (R6)', async () => {
    const results = await Promise.all(Array.from({ length: 2 * LIMIT }, () => login(founder.email, WRONG)));
    const verified = results.filter((r) => r.status !== 429);
    expect(verified.length).toBeLessThanOrEqual(LIMIT);
    for (const r of verified) expect(r.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.INVALID_CREDENTIALS });
    for (const r of results.filter((x) => x.status === 429)) expect(r.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.RATE_LIMITED });
    expectLocked(await login(founder.email, PASSWORD));
  });

  it('the lock is per identifier: another user from the same IP still logs in', async () => {
    await http().post('/auth/signup').send(other).expect(201);
    await failTimes(LIMIT, () => login(founder.email, WRONG));
    expectLocked(await login(founder.email, PASSWORD));
    expect((await login(other.email, PASSWORD)).status).toBe(200);
  });

  it('the same user by email and by phone shares one count', async () => {
    await failTimes(LIMIT / 2, () => login(founder.email, WRONG));
    await failTimes(LIMIT / 2, () => login(founder.phone, WRONG));
    expectLocked(await login(founder.phone, PASSWORD));
    expectLocked(await login(founder.email, PASSWORD));
  });

  it('a MANAGEMENT password reset clears the user\'s count: the temporary password signs in (final review I2)', async () => {
    const managerLogin = async () =>
      (await http().post('/auth/login').send({ identifier: founder.email, password: PASSWORD, deviceId: 'device-manager' }).expect(200)).body
        .accessToken as string;
    const project = await http().post('/projects').set('Authorization', `Bearer ${await managerLogin()}`).send({ name: 'Lock Site' }).expect(201);
    // The first project becomes the founder's home project, so the claim is stale: sign in again.
    const token = await managerLogin();
    const created = await http()
      .post('/users')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Storekeeper', email: 'stores@lock.test', role: 'STORES_MANAGER', homeProjectId: project.body.id, locale: 'en' })
      .expect(201);
    const userId = created.body.user.id as string;

    await failTimes(LIMIT, () => login('stores@lock.test', WRONG));
    expectLocked(await login('stores@lock.test', created.body.temporaryPassword));

    const reset = await http().post(`/users/${userId}/reset-password`).set('Authorization', `Bearer ${token}`).expect(201);
    expect((await login('stores@lock.test', reset.body.temporaryPassword)).status).toBe(200);
  });

  it('the platform login has the same limit, for a known and an unknown email', async () => {
    const passwords = new PasswordService();
    await ctx.owner.platformAdmin.create({ data: { email: ADMIN_EMAIL, name: 'Ops', passwordHash: await passwords.hash(ADMIN_PASSWORD) } });

    await failTimes(LIMIT, () => platformLogin(ADMIN_EMAIL, WRONG));
    expectLocked(await platformLogin(ADMIN_EMAIL, ADMIN_PASSWORD));

    await failTimes(LIMIT, () => platformLogin('nobody@lock.test', WRONG));
    expectLocked(await platformLogin('nobody@lock.test', WRONG));

    // A tenant user of the same email is a different scope: the platform lock does not reach it.
    await failTimes(LIMIT, () => platformLogin(founder.email, PASSWORD));
    expect((await login(founder.email, PASSWORD)).status).toBe(200);
  });

  it('a platform sign-in completed through MFA clears the count; the password step alone does not (Ruling R10)', async () => {
    const passwords = new PasswordService();
    await ctx.owner.platformAdmin.create({ data: { email: ADMIN_EMAIL, name: 'Ops', passwordHash: await passwords.hash(ADMIN_PASSWORD) } });
    await enrollAdminDirectly(ctx, ADMIN_EMAIL);
    // 8 failures, then the password (9) and the code (10): the full sign-in gives the budget back.
    await failTimes(LIMIT - 2, () => platformLogin(ADMIN_EMAIL, WRONG));
    await fullPlatformLogin(ctx, ADMIN_EMAIL, ADMIN_PASSWORD);
    // 9 failures, then a right password (10) that stops at MFA_REQUIRED: it keeps its attempt, so the next is over.
    await failTimes(LIMIT - 1, () => platformLogin(ADMIN_EMAIL, WRONG));
    expect((await platformLogin(ADMIN_EMAIL, ADMIN_PASSWORD)).status).toBe(200);
    expectLocked(await platformLogin(ADMIN_EMAIL, ADMIN_PASSWORD));
  });

  it('no plaintext identifier in rate_limit_buckets.key', async () => {
    const unknown = 'Nobody.Else@lock.test';
    await login(founder.email, WRONG).expect(401);
    await login(founder.phone, WRONG).expect(401);
    await login(unknown, WRONG).expect(401);
    await login('+254799000999', WRONG).expect(401);
    await platformLogin('ghost@lock.test', WRONG).expect(401);

    const rows = await ctx.owner.$queryRawUnsafe<{ key: string }[]>('SELECT key FROM rate_limit_buckets');
    const keys = rows.map((r) => r.key);
    const joined = keys.join('\n').toLowerCase();
    for (const plain of [founder.email, founder.phone, unknown.toLowerCase(), '+254799000999', 'ghost@lock.test', 'lock.test', '+254']) {
      expect(joined).not.toContain(plain.toLowerCase());
    }

    // R7, derived independently of the service: HKDF-SHA256(JWT_ACCESS_SECRET, '', info, 32), then HMAC.
    const hmacKey = Buffer.from(hkdfSync('sha256', process.env.JWT_ACCESS_SECRET!, Buffer.alloc(0), 'raseed-account-lock', 32));
    const sha = (v: string) => createHmac('sha256', hmacKey).update(v.trim().toLowerCase(), 'utf8').digest('hex');
    // Not a bare, dictionary-reversible sha256 of the identifier.
    for (const plain of [unknown, '+254799000999', 'ghost@lock.test']) {
      expect(joined).not.toContain(createHash('sha256').update(plain.trim().toLowerCase(), 'utf8').digest('hex'));
    }
    const accountKeys = keys.filter((k) => k.startsWith('acct:')).sort();
    expect(accountKeys).toEqual(
      [
        `acct:user:id:${founderId}`,
        `acct:user:h:${sha(unknown)}`,
        `acct:user:h:${sha('+254799000999')}`,
        `acct:platform:h:${sha('ghost@lock.test')}`,
      ].sort(),
    );
  });

  describe('O2 (D-109): the lockout email and the sign-in rows', () => {
    const fakeProvider = () => {
      const fake = ctx.app.get(EmailRegistry).provider();
      if (!(fake instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
      return fake;
    };
    const lockouts = (to: string) => fakeProvider().sent.filter((m) => m.to === to && /paused/.test(m.subject));
    const rowsOf = (action: string) => ctx.owner.auditLog.findMany({ where: { action }, orderBy: { at: 'asc' } });
    const settled = () => ctx.app.get(AuthService).settled();

    afterEach(() => jest.restoreAllMocks());

    it('the first lockout of a window sends one email and writes one USER_LOGIN_LOCKED row', async () => {
      fakeProvider().sent.length = 0;
      await failTimes(LIMIT, () => login(founder.email, WRONG).set('User-Agent', FIREFOX_LINUX));
      expect(lockouts(founder.email)).toHaveLength(0);
      expectLocked(await login(founder.email, PASSWORD).set('User-Agent', FIREFOX_LINUX));
      expectLocked(await login(founder.email, PASSWORD));
      expectLocked(await login(founder.phone, PASSWORD));
      await settled();

      const sent = lockouts(founder.email);
      expect(sent).toHaveLength(1);
      expect(sent[0]!.text).toContain(`${LIMIT} times`);
      expect(sent[0]!.text).toContain('15 minutes');
      expect(fakeProvider().sent).toHaveLength(1);

      const locked = await rowsOf('USER_LOGIN_LOCKED');
      expect(locked).toHaveLength(1);
      expect(locked[0]).toMatchObject({ actorId: null, entity: 'User', entityId: founderId, deviceId: DEVICE });
      expect(locked[0]!.ip).toEqual(expect.stringMatching(/\d|:/));
      expect((locked[0]!.after as { device: string }).device).toBe('Firefox 121 · Linux');
      // Every reserved attempt that reached the verify wrote its failure; the refusals by the lock did not.
      expect(await rowsOf('USER_LOGIN_FAILED')).toHaveLength(LIMIT);
    });

    it('a lockout tripped through change-password carries the device on its row, as one tripped by the sign-in (final review Minor 1)', async () => {
      const session = await login(founder.email, PASSWORD).expect(200);
      fakeProvider().sent.length = 0;
      await failTimes(LIMIT, () => login(founder.email, WRONG));
      const refused = await http()
        .post('/auth/change-password')
        .set('Authorization', `Bearer ${session.body.accessToken as string}`)
        .set('User-Agent', FIREFOX_LINUX)
        .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
      expectLocked(refused);
      await settled();

      const locked = await rowsOf('USER_LOGIN_LOCKED');
      expect(locked).toHaveLength(1);
      expect((locked[0]!.after as { device: string }).device).toBe('Firefox 121 · Linux');
      expect(lockouts(founder.email)).toHaveLength(1);
    });

    it('an unknown or phone-only identifier gets the same 429 and no email', async () => {
      const passwords = new PasswordService();
      const phoneOnly = await ctx.owner.user.create({
        data: {
          companyId: (await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } })).companyId,
          role: 'STOREKEEPER',
          name: 'Phone Only',
          phone: '+254711222333',
          passwordHash: await passwords.hash(PASSWORD),
          locale: 'en',
        },
      });
      fakeProvider().sent.length = 0;
      const unknown = 'nobody@lock.test';
      await failTimes(LIMIT, () => login(unknown, WRONG));
      await failTimes(LIMIT, () => login(phoneOnly.phone!, WRONG));
      const unknownRes = await login(unknown, PASSWORD);
      const phoneRes = await login(phoneOnly.phone!, PASSWORD);
      expectLocked(unknownRes);
      expectLocked(phoneRes);
      expect(withoutRequestId(unknownRes.body)).toEqual(withoutRequestId(phoneRes.body));
      await settled();

      expect(fakeProvider().sent).toHaveLength(0);
      // The phone-only user is a known account, so the trip is audited; the unknown identifier has no company to row under.
      const locked = await rowsOf('USER_LOGIN_LOCKED');
      expect(locked.map((r) => r.entityId)).toEqual([phoneOnly.id]);
    });

    it('the platform lock writes one PLATFORM_SIGN_IN_LOCKED per window, for a known and an unknown email alike', async () => {
      const passwords = new PasswordService();
      const admin = await ctx.owner.platformAdmin.create({ data: { email: ADMIN_EMAIL, name: 'Ops', passwordHash: await passwords.hash(ADMIN_PASSWORD) } });
      await failTimes(LIMIT, () => platformLogin(ADMIN_EMAIL, WRONG));
      expectLocked(await platformLogin(ADMIN_EMAIL, ADMIN_PASSWORD));
      expectLocked(await platformLogin(ADMIN_EMAIL, ADMIN_PASSWORD));
      await failTimes(LIMIT, () => platformLogin('nobody@lock.test', WRONG));
      expectLocked(await platformLogin('nobody@lock.test', WRONG));
      expectLocked(await platformLogin('nobody@lock.test', WRONG));

      const rows = await ctx.owner.platformAuditLog.findMany({ where: { action: 'PLATFORM_SIGN_IN_LOCKED' }, orderBy: { at: 'asc' } });
      expect(rows.map((r) => r.platformAdminId)).toEqual([admin.id, null]);
      for (const row of rows) expect(row.ip).toEqual(expect.stringMatching(/\d|:/));
      expect(JSON.stringify(rows)).not.toContain('nobody@lock.test');
    });

    /** Holds AuditService.record for the given actions until `release`, then writes the row as usual. */
    const holdAudit = (app: INestApplication, actions: string[]) => {
      const audit = app.get(AuditService);
      const original = audit.record.bind(audit);
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const record = jest.spyOn(audit, 'record').mockImplementation(async (entry: AuditEntry) => {
        if (actions.includes(entry.action)) await held;
        return original(entry);
      });
      return { record, release };
    };
    const within = <T>(work: Promise<T>, what: string) =>
      Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(what)), 4_000))]);

    it('the 401 and the 429 do not wait on their audit rows (fix round 1)', async () => {
      await failTimes(LIMIT - 1, () => login(founder.email, WRONG));
      await settled();
      const { record, release } = holdAudit(ctx.app, ['USER_LOGIN_FAILED', 'USER_LOGIN_LOCKED']);
      try {
        const refused = await within(login(founder.email, WRONG).then((r) => r), 'the 401 waited on its audit row');
        expect(refused.status).toBe(401);
        expectLocked(await within(login(founder.email, PASSWORD).then((r) => r), 'the 429 waited on its audit row'));
        // Both rows reach the held record (the lock row's transaction may open just after the 429 has left), and
        // neither has been written: the answers did not wait for them.
        for (let i = 0; i < 300 && record.mock.calls.length < 2; i += 1) await new Promise((r) => setTimeout(r, 10));
        expect(record.mock.calls.map(([entry]) => entry.action)).toEqual(['USER_LOGIN_FAILED', 'USER_LOGIN_LOCKED']);
        expect(await rowsOf('USER_LOGIN_LOCKED')).toHaveLength(0);
      } finally {
        release();
      }
      await settled();
      expect(await rowsOf('USER_LOGIN_LOCKED')).toHaveLength(1);
      expect(await rowsOf('USER_LOGIN_FAILED')).toHaveLength(LIMIT);
    });

    it('15 parallel wrong passwords for one account: exactly one lockout email and one USER_LOGIN_LOCKED row (fix round 1)', async () => {
      fakeProvider().sent.length = 0;
      const results = await Promise.all(Array.from({ length: 15 }, () => login(founder.email, WRONG)));
      expect(results.filter((r) => r.status === 401)).toHaveLength(LIMIT);
      expect(results.filter((r) => r.status === 429)).toHaveLength(15 - LIMIT);
      await settled();
      expect(lockouts(founder.email)).toHaveLength(1);
      expect(await rowsOf('USER_LOGIN_LOCKED')).toHaveLength(1);
      expect(await rowsOf('USER_LOGIN_FAILED')).toHaveLength(LIMIT);
    });

    it('closing the app waits for a sign-in row still being written, and the row lands (fix round 1)', async () => {
      const other = await createTestApp();
      try {
        const { release } = holdAudit(other.app, ['USER_LOGIN_FAILED']);
        await request(other.app.getHttpServer()).post('/auth/login').send({ identifier: founder.email, password: WRONG, deviceId: DEVICE }).expect(401);
        let closed = false;
        const closing = other.app.close().then(() => {
          closed = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(closed).toBe(false);
        release();
        await closing;
        expect(closed).toBe(true);
      } finally {
        await other.owner.$disconnect();
      }
      expect(await rowsOf('USER_LOGIN_FAILED')).toHaveLength(1);
    });

    it('the response time does not wait on the email', async () => {
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const send = jest.fn(() => held);
      jest.spyOn(ctx.app.get(EmailRegistry), 'provider').mockReturnValue({ send });

      await failTimes(LIMIT, () => login(founder.email, WRONG));
      try {
        const res = await Promise.race([
          login(founder.email, PASSWORD).then((r) => r),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('the 429 waited on the email')), 5_000)),
        ]);
        expectLocked(res);
        // The provider was called, and its send is still pending: the answer did not wait for it.
        expect(send).toHaveBeenCalledTimes(1);
      } finally {
        release();
      }
    });
  });

  it('a password reset clears the lock', async () => {
    const fake = ctx.app.get(EmailRegistry).provider();
    if (!(fake instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');

    await failTimes(LIMIT, () => login(founder.email, WRONG));
    expectLocked(await login(founder.email, PASSWORD));

    fake.sent.length = 0;
    await http().post('/auth/forgot-password').send({ email: founder.email }).expect(202);
    const m = /\/reset-password\?token=([A-Za-z0-9_-]+)/.exec(fake.sent[0]?.text ?? '');
    if (!m) throw new Error('no reset link was sent');
    await http().post('/auth/reset-password').send({ token: m[1], newPassword: NEW_PASSWORD }).expect(204);

    expect((await login(founder.email, NEW_PASSWORD)).status).toBe(200);
  });

  it('a password change clears a count below the limit; once locked, change-password is refused too (M14, D-110)', async () => {
    const session = await login(founder.email, PASSWORD).expect(200);
    const change = (currentPassword: string, newPassword: string) =>
      http().post('/auth/change-password').set('Authorization', `Bearer ${session.body.accessToken as string}`).send({ currentPassword, newPassword });

    // Below the limit: nine wrong passwords, then the change itself spends the tenth unit, succeeds and clears the count.
    await failTimes(LIMIT - 1, () => login(founder.email, WRONG));
    await change(PASSWORD, NEW_PASSWORD).expect(200);
    const fresh = await login(founder.email, NEW_PASSWORD).expect(200);

    // At the limit: change-password reserves before it verifies (D-110), so it is no way past a lock; the reset
    // link (above) and a MANAGEMENT reset still are.
    await failTimes(LIMIT, () => login(founder.email, WRONG));
    expectLocked(await login(founder.email, NEW_PASSWORD));
    const locked = await http()
      .post('/auth/change-password')
      .set('Authorization', `Bearer ${fresh.body.accessToken as string}`)
      .send({ currentPassword: NEW_PASSWORD, newPassword: PASSWORD });
    expect({ status: locked.status, body: locked.body }).toEqual({ status: 429, body: { requestId: expect.any(String), code: ERROR_CODES.RATE_LIMITED } });
  });
});
