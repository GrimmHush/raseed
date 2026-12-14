import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { ERROR_CODES } from '@raseed/shared';
import { resetEnvCache } from '../src/config/env';
import { createTestApp, resetDb, resetThrottle, type TestApp } from './helpers/app';

/**
 * HANDOVER section 13 requires rate-limited login; docs/DECISIONS.md D-008 is the
 * decision. This suite exists because a control that is switched off in every test
 * run is a control nobody has seen work: test/setup-env.ts RAISES the limits for the
 * other 21 suites, and this one lowers them to something a test can actually reach
 * and proves the refusal.
 *
 * The limits are read from the environment per request (src/auth/auth.throttle.ts),
 * so setting them here and calling resetEnvCache() is enough -- no separate build,
 * no test-only code path in the application.
 */
const LOGIN_LIMIT = 3;
const SIGNUP_LIMIT = 2;
const VERIFY_LIMIT = 2;

const founder = {
  companyName: 'Throttle Contractors Ltd',
  name: 'Saif',
  email: 'throttle@example.com',
  password: 'correct horse battery',
  locale: 'en',
};

const LIMIT_KEYS = [
  'AUTH_LOGIN_RATE_LIMIT',
  'AUTH_LOGIN_RATE_TTL',
  'AUTH_SIGNUP_RATE_LIMIT',
  'AUTH_SIGNUP_RATE_TTL',
  'PUBLIC_RATE_LIMIT',
  'PUBLIC_RATE_TTL',
  'AUTH_VERIFY_RATE_LIMIT',
  'AUTH_VERIFY_RATE_TTL',
] as const;

describe('auth rate limiting (D-008)', () => {
  let ctx: TestApp;
  let app: INestApplication;
  const saved: Partial<Record<(typeof LIMIT_KEYS)[number], string | undefined>> = {};

  beforeAll(async () => {
    // Jest shares one process across spec files (maxWorkers: 1), so process.env
    // must be put back or every later suite inherits a 3-login ceiling.
    for (const key of LIMIT_KEYS) saved[key] = process.env[key];
    process.env.AUTH_LOGIN_RATE_LIMIT = String(LOGIN_LIMIT);
    process.env.AUTH_LOGIN_RATE_TTL = '60';
    process.env.AUTH_SIGNUP_RATE_LIMIT = String(SIGNUP_LIMIT);
    process.env.AUTH_SIGNUP_RATE_TTL = '60';
    process.env.PUBLIC_RATE_LIMIT = '3';
    process.env.PUBLIC_RATE_TTL = '60';
    process.env.AUTH_VERIFY_RATE_LIMIT = String(VERIFY_LIMIT);
    process.env.AUTH_VERIFY_RATE_TTL = '60';
    resetEnvCache();
    ctx = await createTestApp();
    app = ctx.app;
  });

  afterAll(async () => {
    try {
      await ctx.close();
    } finally {
      for (const key of LIMIT_KEYS) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      resetEnvCache();
    }
  });

  beforeEach(async () => {
    await resetDb(ctx);
    // Twice, deliberately: once so the arrangement signup is not refused by what
    // the previous case spent, and once so each case starts from empty buckets
    // rather than from the arrangement's own hit.
    await resetThrottle(ctx);
    await request(app.getHttpServer()).post('/auth/signup').send(founder).expect(201);
    await resetThrottle(ctx);
  });

  const login = (password: string) =>
    request(app.getHttpServer())
      .post('/auth/login')
      .send({ identifier: founder.email, password, deviceId: 'device-a' });

  it('lets the configured number of attempts through, then answers 429 RATE_LIMITED', async () => {
    for (let i = 0; i < LOGIN_LIMIT; i += 1) {
      const res = await login('wrong password entirely');
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.INVALID_CREDENTIALS });
    }

    const refused = await login('wrong password entirely');
    expect(refused.status).toBe(429);
    // The code is the point, not the status: without the HTTP_STATUS_TO_CODE entry
    // this body would read INTERNAL and the user would be told the service broke.
    expect(refused.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.RATE_LIMITED });
    expect(refused.headers['retry-after-login']).toBeDefined();
  });

  it('refuses the CORRECT password too once the limit is reached: it is a lockout, not a credential check', async () => {
    // This is what HANDOVER section 13 asks for. A limiter that still answers a
    // correct password would not slow online guessing down at all.
    for (let i = 0; i < LOGIN_LIMIT + 1; i += 1) await login('wrong password entirely');
    const res = await login(founder.password);
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.RATE_LIMITED });
  });

  it('counts successful logins too, so the limit cannot be dodged by getting the password right', async () => {
    for (let i = 0; i < LOGIN_LIMIT; i += 1) expect((await login(founder.password)).status).toBe(200);
    expect((await login(founder.password)).status).toBe(429);
  });

  it('keeps the signup and login buckets separate', async () => {
    for (let i = 0; i < LOGIN_LIMIT + 1; i += 1) await login('wrong password entirely');
    expect((await login(founder.password)).status).toBe(429);

    // Login is blocked; signup must not be, or one abusive login loop would shut
    // the product's front door.
    const res = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({ ...founder, companyName: 'Second Ltd', email: 'second@example.com' });
    expect(res.status).toBe(201);
  });

  it('throttles signup on its own limit', async () => {
    for (let i = 0; i < SIGNUP_LIMIT; i += 1) {
      const res = await request(app.getHttpServer())
        .post('/auth/signup')
        .send({ ...founder, companyName: `Co ${i}`, email: `co-${i}@example.com` });
      expect(res.status).toBe(201);
    }
    const refused = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({ ...founder, companyName: 'Too many', email: 'too-many@example.com' });
    expect(refused.status).toBe(429);
    expect(refused.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.RATE_LIMITED });
  });

  it('throttles POST /auth/verify-email on its own bucket, leaving the login budget whole (M11 Task 4)', async () => {
    const verify = () => request(app.getHttpServer()).post('/auth/verify-email').send({ token: 'A'.repeat(43) });
    for (let i = 0; i < VERIFY_LIMIT; i += 1) expect((await verify()).body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.VERIFICATION_TOKEN_INVALID });
    const refused = await verify();
    expect(refused.status).toBe(429);
    expect(refused.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.RATE_LIMITED });
    // The verify bucket is spent; login's is untouched (LOGIN_LIMIT successes still pass).
    for (let i = 0; i < LOGIN_LIMIT; i += 1) expect((await login(founder.password)).status).toBe(200);
  });

  it('does not throttle POST /auth/refresh (D-008 scope)', async () => {
    const res = await login(founder.password).expect(200);
    const cookie = (res.headers['set-cookie'] as unknown as string[])
      .find((c) => c.startsWith('raseed_rt='))!
      .split(';')[0]!;

    // Comfortably past the login limit. Refresh authenticates with a signed cookie,
    // so it is not a guessing surface, and throttling it would log out whoever
    // shares an address with a busy tab.
    for (let i = 0; i < LOGIN_LIMIT + 3; i += 1) {
      const refreshed = await request(app.getHttpServer()).post('/auth/refresh').set('Cookie', cookie);
      expect(refreshed.status).not.toBe(429);
    }
  });

  it('resetThrottle() empties the bucket without switching the guard off', async () => {
    // The harness escape hatch the other suites rely on. If this stopped working,
    // raising a limit would be the only option left and the control would drift
    // towards being disabled in test.
    for (let i = 0; i < LOGIN_LIMIT + 1; i += 1) await login('wrong password entirely');
    expect((await login(founder.password)).status).toBe(429);

    await resetThrottle(ctx);
    expect((await login(founder.password)).status).toBe(200);

    // Still counting, so this was a reset and not a disable.
    for (let i = 0; i < LOGIN_LIMIT; i += 1) await login('wrong password entirely');
    expect((await login(founder.password)).status).toBe(429);
  });

  it('publishes the remaining allowance on an allowed login', async () => {
    const res = await login(founder.password).expect(200);
    expect(res.headers['x-ratelimit-limit-login']).toBe(String(LOGIN_LIMIT));
    expect(res.headers['x-ratelimit-remaining-login']).toBe(String(LOGIN_LIMIT - 1));
  });

  it('has a translated message for RATE_LIMITED in both catalogues', async () => {
    // The chain this closes: API returns the code -> the web app looks it up in
    // errors.json. Read from disk rather than imported, because apps/web is outside
    // this package's tsconfig rootDir. (locales.test.ts enforces key parity across
    // the two files; this asserts the specific key the throttle produces.)
    const read = (locale: string): Record<string, string> =>
      JSON.parse(readFileSync(`${__dirname}/../../web/src/locales/${locale}/errors.json`, 'utf8')) as Record<
        string,
        string
      >;
    const [en, ar] = [read('en'), read('ar')];
    const refused = await (async () => {
      for (let i = 0; i < LOGIN_LIMIT + 1; i += 1) await login('wrong password entirely');
      return login('wrong password entirely');
    })();

    expect(refused.status).toBe(429);
    const code = (refused.body as { code: string }).code;
    expect(code).toBe(ERROR_CODES.RATE_LIMITED);
    expect(en[code]).toEqual(expect.stringMatching(/\S/));
    expect(ar[code]).toEqual(expect.stringMatching(/[؀-ۿ]/));
    // Not the generic failure message, which is what a missing entry would render.
    expect(en[code]).not.toBe(en[ERROR_CODES.INTERNAL]);
    expect(ar[code]).not.toBe(ar[ERROR_CODES.INTERNAL]);
  });
});

describe('auth rate limiting across instances (D-085)', () => {
  // Two apps on one database stand in for two API instances behind the load balancer. With the old
  // per-process store each had its own bucket, so the effective limit was N x instances.
  const LIMIT = 10;
  let one: TestApp;
  let two: TestApp;
  const saved: Partial<Record<(typeof LIMIT_KEYS)[number], string | undefined>> = {};

  beforeAll(async () => {
    for (const key of LIMIT_KEYS) saved[key] = process.env[key];
    process.env.AUTH_LOGIN_RATE_LIMIT = String(LIMIT);
    process.env.AUTH_LOGIN_RATE_TTL = '60';
    resetEnvCache();
    one = await createTestApp();
    two = await createTestApp();
  });

  afterAll(async () => {
    try {
      await Promise.all([one.close(), two.close()]);
    } finally {
      for (const key of LIMIT_KEYS) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      resetEnvCache();
    }
  });

  it('the limit holds across two app instances', async () => {
    await resetDb(one);
    await request(one.app.getHttpServer()).post('/auth/signup').send(founder).expect(201);
    await resetThrottle(one); // empties the shared table, so both apps start from zero

    const login = (ctx: TestApp) =>
      request(ctx.app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: founder.email, password: 'wrong password entirely', deviceId: 'device-a' });

    // Same client address on both: supertest connects over loopback.
    for (let i = 0; i < 6; i += 1) expect((await login(one)).status).toBe(401);
    for (let i = 0; i < 4; i += 1) expect((await login(two)).status).toBe(401);
    const last = await login(two);
    // The 11th attempt overall, and only the 5th this instance has seen.
    expect(last.status).toBe(429);
    expect(last.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.RATE_LIMITED });
    // And the first instance refuses too: the block is shared, not just the count.
    expect((await login(one)).status).toBe(429);
  });
});
