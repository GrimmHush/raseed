import { parseEnv } from './env';

const base = {
  DATABASE_URL: 'postgresql://raseed_app:p@localhost:5433/raseed_dev?schema=public',
  MIGRATION_DATABASE_URL: 'postgresql://raseed:p@localhost:5433/raseed_dev?schema=public',
  AUTH_DATABASE_URL: 'postgresql://raseed_auth:p@localhost:5433/raseed_dev?schema=public',
  PLATFORM_DATABASE_URL: 'postgresql://raseed_platform:p@localhost:5433/raseed_dev?schema=public',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  PLATFORM_JWT_SECRET: 'p'.repeat(32),
  CORS_ORIGINS: 'http://localhost:5173',
  PUBLIC_WEB_URL: 'http://localhost:5173',
  MAIL_FROM: 'no-reply@raseed.local',
};

describe('parseEnv', () => {
  it('applies defaults for the optional values', () => {
    const env = parseEnv(base);
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.JWT_ACCESS_TTL).toBe(900);
    expect(env.JWT_REFRESH_TTL).toBe(2_592_000);
  });

  it('defaults the auth rate limits so an existing .env still boots (D-008)', () => {
    const env = parseEnv(base);
    expect(env.AUTH_LOGIN_RATE_LIMIT).toBe(10);
    expect(env.AUTH_LOGIN_RATE_TTL).toBe(60);
    expect(env.AUTH_SIGNUP_RATE_LIMIT).toBe(5);
    expect(env.AUTH_SIGNUP_RATE_TTL).toBe(900);
  });

  it('reads the auth rate limits from the environment', () => {
    const env = parseEnv({ ...base, AUTH_LOGIN_RATE_LIMIT: '3', AUTH_SIGNUP_RATE_TTL: '30' });
    expect(env.AUTH_LOGIN_RATE_LIMIT).toBe(3);
    expect(env.AUTH_SIGNUP_RATE_TTL).toBe(30);
  });

  it.each(['0', '-1', 'none', '1.5'])('rejects a nonsense auth rate limit %j at boot', (bad) => {
    // A limit of 0 would refuse every login, and a negative TTL would never
    // expire: both must fail at boot rather than at the first login attempt.
    expect(() => parseEnv({ ...base, AUTH_LOGIN_RATE_LIMIT: bad })).toThrow(/AUTH_LOGIN_RATE_LIMIT/);
  });

  it('defaults TRUST_PROXY to 0 (trust nothing)', () => {
    expect(parseEnv(base).TRUST_PROXY).toBe(0);
  });

  it('accepts a hop count for TRUST_PROXY', () => {
    expect(parseEnv({ ...base, TRUST_PROXY: '1' }).TRUST_PROXY).toBe(1);
  });

  it.each(['true', 'false', '-1', '1.5', 'loopback', ''])('rejects TRUST_PROXY=%j at boot', (bad) => {
    expect(() => parseEnv({ ...base, TRUST_PROXY: bad })).toThrow(/TRUST_PROXY/);
  });

  it('splits CORS_ORIGINS into a trimmed list', () => {
    const env = parseEnv({ ...base, CORS_ORIGINS: 'http://a.test , http://b.test,' });
    expect(env.CORS_ORIGINS).toEqual(['http://a.test', 'http://b.test']);
  });

  it('coerces numeric strings', () => {
    expect(parseEnv({ ...base, PORT: '8080' }).PORT).toBe(8080);
  });

  it('rejects a missing database url', () => {
    const { DATABASE_URL, ...rest } = base;
    expect(() => parseEnv(rest)).toThrow(/DATABASE_URL/);
  });

  it('rejects a missing platform database url (D-055)', () => {
    const { PLATFORM_DATABASE_URL, ...rest } = base;
    expect(() => parseEnv(rest)).toThrow(/PLATFORM_DATABASE_URL/);
  });

  it('rejects a short jwt secret', () => {
    expect(() => parseEnv({ ...base, JWT_ACCESS_SECRET: 'tooshort' })).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('rejects identical access and refresh secrets', () => {
    // Reusing one secret means a refresh token is accepted as an access token.
    expect(() => parseEnv({ ...base, JWT_REFRESH_SECRET: base.JWT_ACCESS_SECRET })).toThrow(
      /must differ/,
    );
  });

  describe('platform admin token secret (D-053)', () => {
    it('is required', () => {
      const { PLATFORM_JWT_SECRET, ...rest } = base;
      expect(() => parseEnv(rest)).toThrow(/PLATFORM_JWT_SECRET/);
    });

    it('needs 32+ characters, like the tenant secrets', () => {
      expect(() => parseEnv({ ...base, PLATFORM_JWT_SECRET: 'tooshort' })).toThrow(/PLATFORM_JWT_SECRET/);
    });

    it.each(['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const)('must differ from %s', (key) => {
      // One secret for both realms would make a tenant token verify as a platform token (and back).
      expect(() => parseEnv({ ...base, PLATFORM_JWT_SECRET: base[key] })).toThrow(/PLATFORM_JWT_SECRET/);
    });
  });

  it('rejects an empty CORS allowlist', () => {
    expect(() => parseEnv({ ...base, CORS_ORIGINS: '  ,  ' })).toThrow(/CORS_ORIGINS/);
  });

  it('reports every problem at once rather than the first', () => {
    expect(() => parseEnv({ ...base, PORT: 'abc', MAIL_FROM: 'nope' })).toThrow(/PORT[\s\S]*MAIL_FROM|MAIL_FROM[\s\S]*PORT/);
  });

  describe('payment provider (D-052)', () => {
    const fakeSecret = 'f'.repeat(32);

    it('is optional: unset means no provider', () => {
      expect(parseEnv(base).PAYMENT_PROVIDER).toBeUndefined();
      expect(parseEnv({ ...base, PAYMENT_PROVIDER: '' }).PAYMENT_PROVIDER).toBeUndefined();
    });

    it('accepts fake with FAKE_PAYMENT_SECRET, and paystack with PAYSTACK_SECRET_KEY', () => {
      expect(parseEnv({ ...base, NODE_ENV: 'development', PAYMENT_PROVIDER: 'fake', FAKE_PAYMENT_SECRET: fakeSecret }).PAYMENT_PROVIDER).toBe('fake');
      expect(parseEnv({ ...base, NODE_ENV: 'test', PAYMENT_PROVIDER: 'fake', FAKE_PAYMENT_SECRET: fakeSecret }).PAYMENT_PROVIDER).toBe('fake');
      expect(parseEnv({ ...base, PAYMENT_PROVIDER: 'paystack', PAYSTACK_SECRET_KEY: 'sk_test_x' }).PAYMENT_PROVIDER).toBe('paystack');
    });

    it('rejects an unknown provider', () => {
      expect(() => parseEnv({ ...base, PAYMENT_PROVIDER: 'mpesa' })).toThrow(/PAYMENT_PROVIDER/);
    });

    it('requires FAKE_PAYMENT_SECRET (16+ chars) for fake and PAYSTACK_SECRET_KEY for paystack', () => {
      expect(() => parseEnv({ ...base, NODE_ENV: 'test', PAYMENT_PROVIDER: 'fake' })).toThrow(/FAKE_PAYMENT_SECRET/);
      expect(() => parseEnv({ ...base, NODE_ENV: 'test', PAYMENT_PROVIDER: 'fake', FAKE_PAYMENT_SECRET: 'short' })).toThrow(/FAKE_PAYMENT_SECRET/);
      expect(() => parseEnv({ ...base, PAYMENT_PROVIDER: 'paystack' })).toThrow(/PAYSTACK_SECRET_KEY/);
    });

    it('refuses to boot with PAYMENT_PROVIDER=fake in production', () => {
      expect(() => parseEnv({ ...base, NODE_ENV: 'production', PAYMENT_PROVIDER: 'fake', FAKE_PAYMENT_SECRET: fakeSecret })).toThrow(
        /PAYMENT_PROVIDER: .*production/,
      );
      expect(parseEnv({ ...base, NODE_ENV: 'production', PAYMENT_PROVIDER: 'paystack', PAYSTACK_SECRET_KEY: 'sk_live_x' }).NODE_ENV).toBe('production');
    });

    it('M6: refuses fake unless NODE_ENV is EXPLICITLY development or test: an unset or empty NODE_ENV is refused', () => {
      // NODE_ENV defaults to development for everything else, but a server started without it (a forgotten
      // variable on a real host) must not get a provider that marks invoices paid on request.
      expect(() => parseEnv({ ...base, PAYMENT_PROVIDER: 'fake', FAKE_PAYMENT_SECRET: fakeSecret })).toThrow(
        /PAYMENT_PROVIDER: fake is refused unless NODE_ENV is explicitly development or test/,
      );
      // Without the fake provider an unset NODE_ENV still boots as development.
      expect(parseEnv({ ...base, PAYMENT_PROVIDER: 'paystack', PAYSTACK_SECRET_KEY: 'sk_test_x' }).NODE_ENV).toBe('development');
    });
  });
});
