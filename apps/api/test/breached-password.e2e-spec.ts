import request from 'supertest';
import { createHash } from 'node:crypto';
import { ERROR_CODES } from '@raseed/shared';
import { PasswordService } from '../src/auth/password.service';
import { createBreachedPasswordChecker } from '../src/auth/breached-password/breached-password.checker';
import { resetEnvCache } from '../src/config/env';
import { EmailRegistry } from '../src/email/email.registry';
import { FakeEmailProvider } from '../src/email/fake.provider';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { createPlatformAdmin } from '../scripts/create-platform-admin';
import { createTestApp, resetDb, type TestApp } from './helpers/app';

const PASSWORD = 'correct horse battery';
const BREACHED = 'password123456';
const FRESH = 'a brand new passphrase';
const DEVICE = 'device-breach';

const sha1 = (v: string) => createHash('sha1').update(v).digest('hex').toUpperCase();

/**
 * M10 gap 10 (Ruling M10-f): signup, change-password, reset-password and platform-admin creation refuse a
 * password found in a breach (400 PASSWORD_BREACHED); login never asks. HIBP is stubbed through global fetch:
 * no live call. The suite switches BREACHED_PASSWORD_CHECK to hibp for itself (the default under test is off).
 */
describe('breached-password check (M10 gap 10)', () => {
  const saved = process.env.BREACHED_PASSWORD_CHECK;
  let ctx: TestApp;
  let fake: FakeEmailProvider;
  let fetchSpy: jest.SpyInstance;
  let rangeCalls: string[];
  /** The password the stubbed HIBP knows. `null`: the service is down (503). */
  let known: string | null;

  const http = () => request(ctx.app.getHttpServer());
  const signup = (email: string, password: string) =>
    http().post('/auth/signup').send({ companyName: 'Breach Co', name: 'Founder', email, password, locale: 'en' });
  const login = (identifier: string, password: string) => http().post('/auth/login').send({ identifier, password, deviceId: DEVICE });

  beforeAll(async () => {
    process.env.BREACHED_PASSWORD_CHECK = 'hibp';
    resetEnvCache();
    ctx = await createTestApp();
    fake = ctx.app.get(EmailRegistry).provider() as FakeEmailProvider;
  });
  afterAll(async () => {
    await ctx.close();
    if (saved === undefined) delete process.env.BREACHED_PASSWORD_CHECK;
    else process.env.BREACHED_PASSWORD_CHECK = saved;
    resetEnvCache();
  });

  beforeEach(async () => {
    await resetDb(ctx);
    known = BREACHED;
    rangeCalls = [];
    fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (!url.startsWith('https://api.pwnedpasswords.com/range/')) throw new Error(`unexpected fetch ${url}`);
      rangeCalls.push(url);
      if (known === null) return new Response('down', { status: 503 });
      const hash = sha1(known);
      const prefix = url.slice(-5);
      const rows = ['0'.repeat(35) + ':0'];
      if (hash.startsWith(prefix)) rows.push(`${hash.slice(5)}:9001`);
      return new Response(rows.join('\r\n'), { status: 200 });
    });
    fake.sent.length = 0;
  });
  afterEach(() => fetchSpy.mockRestore());

  it('signup refuses a breached password with 400 PASSWORD_BREACHED, creates nothing, and sends only the prefix', async () => {
    const res = await signup('a@breach.test', BREACHED).expect(400);
    expect(res.body.code).toBe(ERROR_CODES.PASSWORD_BREACHED);
    expect(await ctx.owner.user.count({ where: { email: 'a@breach.test' } })).toBe(0);
    expect(rangeCalls).toHaveLength(1);
    expect(rangeCalls[0]).toMatch(/\/range\/[0-9A-F]{5}$/);
    // A clean password signs up.
    await signup('a@breach.test', PASSWORD).expect(201);
  });

  it('fails open: an unreachable service lets the password through', async () => {
    known = null;
    await signup('open@breach.test', BREACHED).expect(201);
  });

  it('change-password refuses a breached new password and keeps the old one', async () => {
    const created = await signup('chg@breach.test', PASSWORD).expect(201);
    const token = created.body.accessToken as string;
    const res = await http().post('/auth/change-password').set('authorization', `Bearer ${token}`).send({ currentPassword: PASSWORD, newPassword: BREACHED }).expect(400);
    expect(res.body.code).toBe(ERROR_CODES.PASSWORD_BREACHED);
    // Nothing changed: the same token still works for a clean new password, and the old one is gone.
    await http().post('/auth/change-password').set('authorization', `Bearer ${token}`).send({ currentPassword: PASSWORD, newPassword: FRESH }).expect(200);
    await login('chg@breach.test', FRESH).expect(200);
  });

  it('reset-password refuses a breached new password and leaves the link usable', async () => {
    await signup('rst@breach.test', PASSWORD).expect(201);
    // M11 Task 4: the signup sent its verification email; only the reset email matters here.
    fake.sent.length = 0;
    await http().post('/auth/forgot-password').send({ email: 'rst@breach.test' }).expect(202);
    const token = /\/reset-password\?token=([A-Za-z0-9_-]+)/.exec(fake.sent[0]!.text)![1]!;
    const res = await http().post('/auth/reset-password').send({ token, newPassword: BREACHED }).expect(400);
    expect(res.body.code).toBe(ERROR_CODES.PASSWORD_BREACHED);
    await http().post('/auth/reset-password').send({ token, newPassword: FRESH }).expect(204);
    await login('rst@breach.test', FRESH).expect(200);
  });

  it('login with an existing breached password still works and never asks HIBP', async () => {
    known = null;
    await signup('old@breach.test', BREACHED).expect(201);
    known = BREACHED;
    rangeCalls.length = 0;
    await login('old@breach.test', BREACHED).expect(200);
    expect(rangeCalls).toHaveLength(0);
  });

  it('the platform-admin CLI function refuses a breached password with a clear message', async () => {
    const directory = ctx.app.get(PlatformDirectoryService);
    const passwords = ctx.app.get(PasswordService);
    const breached = createBreachedPasswordChecker('hibp', { warn: () => undefined });
    await expect(createPlatformAdmin({ email: 'ops@breach.test', name: 'Ops', password: BREACHED }, { directory, passwords, breached })).rejects.toThrow(
      /known data breach/,
    );
    expect(await ctx.owner.platformAdmin.count({ where: { email: 'ops@breach.test' } })).toBe(0);
    await createPlatformAdmin({ email: 'ops@breach.test', name: 'Ops', password: 'a long admin passphrase' }, { directory, passwords, breached });
  });
});
