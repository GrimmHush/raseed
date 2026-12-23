import { CLIENT_LEVEL } from '@raseed/shared';
import { argon2Params, parseEnv } from './env';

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
    expect(env.PUBLIC_RATE_LIMIT).toBe(60);
    expect(env.PUBLIC_RATE_TTL).toBe(60);
    expect(env.AUTH_VERIFY_RATE_LIMIT).toBe(10);
    expect(env.AUTH_VERIFY_RATE_TTL).toBe(60);
  });

  it('defaults the per-user and per-company limits to M14-i (D-111)', () => {
    const env = parseEnv(base);
    expect([env.USER_RATE_LIMIT, env.USER_RATE_TTL]).toEqual([600, 60]);
    expect([env.SYNC_RATE_LIMIT, env.SYNC_RATE_TTL]).toEqual([60, 60]);
    expect([env.IMPORT_RATE_LIMIT, env.IMPORT_RATE_TTL]).toEqual([20, 600]);
    expect([env.EXPORT_RATE_LIMIT, env.EXPORT_RATE_TTL]).toEqual([30, 60]);
    expect(() => parseEnv({ ...base, EXPORT_RATE_LIMIT: '0' })).toThrow(/EXPORT_RATE_LIMIT/);
  });

  it('M14-a (D-113): defaults argon2id to the OWASP minimum, reads raises, and refuses below the floor or above the cap', () => {
    const env = parseEnv(base);
    expect([env.ARGON2_MEMORY_KIB, env.ARGON2_TIME_COST]).toEqual([19_456, 2]);
    const raised = parseEnv({ ...base, ARGON2_MEMORY_KIB: '65536', ARGON2_TIME_COST: '3' });
    expect([raised.ARGON2_MEMORY_KIB, raised.ARGON2_TIME_COST]).toEqual([65_536, 3]);
    expect(() => parseEnv({ ...base, ARGON2_MEMORY_KIB: '19455' })).toThrow(/ARGON2_MEMORY_KIB/);
    expect(() => parseEnv({ ...base, ARGON2_TIME_COST: '1' })).toThrow(/ARGON2_TIME_COST/);
    expect(() => parseEnv({ ...base, ARGON2_MEMORY_KIB: '262145' })).toThrow(/ARGON2_MEMORY_KIB/);
    expect(() => parseEnv({ ...base, ARGON2_TIME_COST: '11' })).toThrow(/ARGON2_TIME_COST/);
  });

  it('M14-a: argon2Params reads only the two argon2 fields, for the CLIs that build PasswordService without a full env', () => {
    expect(argon2Params({})).toEqual({ ARGON2_MEMORY_KIB: 19_456, ARGON2_TIME_COST: 2 });
    expect(argon2Params({ ARGON2_TIME_COST: '4' }).ARGON2_TIME_COST).toBe(4);
    expect(() => argon2Params({ ARGON2_MEMORY_KIB: '1024' })).toThrow(/ARGON2_MEMORY_KIB/);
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

  it('a bad TRUST_PROXY skips the cross-key checks, as on zod 3 (M25)', () => {
    let message = '';
    try {
      parseEnv({ ...base, TRUST_PROXY: 'true', PLATFORM_JWT_SECRET: base.JWT_ACCESS_SECRET });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/TRUST_PROXY/);
    expect(message).not.toMatch(/PLATFORM_JWT_SECRET/);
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

    describe('paddle (M31, D-201)', () => {
      const ids = Object.fromEntries(['BASIC', 'PROFESSIONAL', 'ENTERPRISE', 'EXTRA_SEAT', 'EXTRA_PROJECT'].map((k, i) => [k, `pro_${String(i).repeat(26)}`]));
      const paddle = {
        ...base,
        PAYMENT_PROVIDER: 'paddle',
        PADDLE_ENV: 'sandbox',
        PADDLE_API_KEY: 'pdl_sdbx_apikey_x',
        PADDLE_WEBHOOK_SECRET: 'pdl_ntfset_x',
        PADDLE_CLIENT_TOKEN: 'test_x',
        PADDLE_PRODUCT_IDS: JSON.stringify(ids),
      };

      it('accepts a complete sandbox or live configuration, with the product ids as an object', () => {
        expect(parseEnv(paddle).PADDLE_PRODUCT_IDS).toEqual(ids);
        expect(parseEnv({ ...paddle, PADDLE_ENV: 'live', PADDLE_API_KEY: 'pdl_live_apikey_x', PADDLE_CLIENT_TOKEN: 'live_x' }).PADDLE_ENV).toBe('live');
      });

      it.each(['PADDLE_ENV', 'PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRET', 'PADDLE_CLIENT_TOKEN', 'PADDLE_PRODUCT_IDS'])('requires %s, set and not empty', (key) => {
        for (const value of [undefined, '']) expect(() => parseEnv({ ...paddle, [key]: value })).toThrow(new RegExp(`${key}: required when PAYMENT_PROVIDER=paddle`));
      });

      it('refuses a key of the other environment, without printing it', () => {
        expect(() => parseEnv({ ...paddle, PADDLE_ENV: 'live' })).toThrow(/PADDLE_API_KEY: must start with pdl_live_apikey_[\s\S]*PADDLE_CLIENT_TOKEN: must start with live_/);
        expect(() => parseEnv({ ...paddle, PADDLE_API_KEY: 'pdl_live_apikey_hidden' })).toThrow(/^(?![\s\S]*hidden)[\s\S]*PADDLE_API_KEY/);
      });

      it.each([
        ['not JSON', 'pro_1'],
        ['a missing product', JSON.stringify({ ...ids, EXTRA_SEAT: undefined })],
        ['an unknown product', JSON.stringify({ ...ids, SETUP: `pro_${'9'.repeat(26)}` })],
        ['one id twice', JSON.stringify({ ...ids, EXTRA_SEAT: ids.BASIC })],
        ['a price id', JSON.stringify({ ...ids, BASIC: `pri_${'0'.repeat(26)}` })],
      ])('refuses product ids with %s', (_label, value) => {
        expect(() => parseEnv({ ...paddle, PADDLE_PRODUCT_IDS: value })).toThrow(/PADDLE_PRODUCT_IDS: must be JSON/);
      });

      it('asks for nothing of Paddle when it is not the provider', () => {
        expect(parseEnv(base).PADDLE_ENV).toBeUndefined();
      });
    });

    it('refuses to boot with PAYMENT_PROVIDER=fake in production', () => {
      expect(() => parseEnv({ ...base, NODE_ENV: 'production', PAYMENT_PROVIDER: 'fake', FAKE_PAYMENT_SECRET: fakeSecret })).toThrow(
        /PAYMENT_PROVIDER: .*production/,
      );
      expect(
        parseEnv({
          ...base,
          NODE_ENV: 'production',
          TRUST_PROXY: '1',
          CORS_ORIGINS: 'https://app.raseed.example',
          PUBLIC_WEB_URL: 'https://app.raseed.example',
          DATABASE_URL: `${base.DATABASE_URL}&connection_limit=10`,
          PAYMENT_PROVIDER: 'paystack',
          PAYSTACK_SECRET_KEY: 'sk_live_x',
          PLATFORM_MFA_KEY: Buffer.alloc(32, 7).toString('base64'),
          TENANT_MFA_KEY: Buffer.alloc(32, 9).toString('base64'),
        }).NODE_ENV,
      ).toBe('production');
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
  describe('email provider (M8 Task 11, R9)', () => {
    const resend = { EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test_x', EMAIL_FROM: 'Raseed <no-reply@raseed.example>' };

    it('is optional: unset or empty means no provider', () => {
      expect(parseEnv(base).EMAIL_PROVIDER).toBeUndefined();
      expect(parseEnv({ ...base, EMAIL_PROVIDER: '' }).EMAIL_PROVIDER).toBeUndefined();
    });

    it('accepts fake in development or test, and resend with RESEND_API_KEY and EMAIL_FROM', () => {
      expect(parseEnv({ ...base, NODE_ENV: 'test', EMAIL_PROVIDER: 'fake' }).EMAIL_PROVIDER).toBe('fake');
      expect(parseEnv({ ...base, NODE_ENV: 'development', EMAIL_PROVIDER: 'fake' }).EMAIL_PROVIDER).toBe('fake');
      const env = parseEnv({ ...base, ...resend });
      expect(env).toMatchObject({ EMAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_test_x', EMAIL_FROM: 'Raseed <no-reply@raseed.example>' });
      expect(parseEnv({ ...base, ...resend, EMAIL_FROM: 'no-reply@raseed.example' }).EMAIL_FROM).toBe('no-reply@raseed.example');
    });

    it('rejects an unknown provider', () => {
      expect(() => parseEnv({ ...base, EMAIL_PROVIDER: 'smtp' })).toThrow(/EMAIL_PROVIDER/);
    });

    it('requires RESEND_API_KEY and a valid EMAIL_FROM for resend', () => {
      expect(() => parseEnv({ ...base, ...resend, RESEND_API_KEY: undefined })).toThrow(/RESEND_API_KEY: required when EMAIL_PROVIDER=resend/);
      expect(() => parseEnv({ ...base, ...resend, EMAIL_FROM: undefined })).toThrow(/EMAIL_FROM: required when EMAIL_PROVIDER=resend/);
      expect(() => parseEnv({ ...base, ...resend, EMAIL_FROM: 'not an address' })).toThrow(/EMAIL_FROM/);
    });

    it('refuses fake in production, and unless NODE_ENV is explicitly development or test', () => {
      expect(() => parseEnv({ ...base, NODE_ENV: 'production', EMAIL_PROVIDER: 'fake' })).toThrow(/EMAIL_PROVIDER: fake is refused/);
      expect(() => parseEnv({ ...base, EMAIL_PROVIDER: 'fake' })).toThrow(/EMAIL_PROVIDER: fake is refused/);
    });
  });

  describe('production guard (M7)', () => {
    const prod = {
      ...base,
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://raseed_app:p@db:5432/raseed?schema=public&connection_limit=10',
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'b'.repeat(32),
      PLATFORM_JWT_SECRET: 'p'.repeat(32),
      TRUST_PROXY: '1',
      CORS_ORIGINS: 'https://app.raseed.example',
      PUBLIC_WEB_URL: 'https://app.raseed.example',
      PLATFORM_MFA_KEY: Buffer.alloc(32, 7).toString('base64'),
      TENANT_MFA_KEY: Buffer.alloc(32, 9).toString('base64'),
    };

    it('M10: requires PLATFORM_MFA_KEY in production, as base64 of exactly 32 bytes', () => {
      expect(() => parseEnv({ ...prod, PLATFORM_MFA_KEY: undefined })).toThrow(/PLATFORM_MFA_KEY: required in production/);
      expect(() => parseEnv({ ...prod, PLATFORM_MFA_KEY: '' })).toThrow(/PLATFORM_MFA_KEY: required in production/);
      expect(() => parseEnv({ ...prod, PLATFORM_MFA_KEY: Buffer.alloc(16).toString('base64') })).toThrow(/PLATFORM_MFA_KEY: must be base64 of exactly 32 bytes/);
      expect(() => parseEnv({ ...prod, PLATFORM_MFA_KEY: Buffer.alloc(33).toString('base64') })).toThrow(/PLATFORM_MFA_KEY: must be base64/);
      expect(() => parseEnv({ ...prod, PLATFORM_MFA_KEY: 'not base64 at all!' })).toThrow(/PLATFORM_MFA_KEY: must be base64/);
      expect(parseEnv(prod).PLATFORM_MFA_KEY).toBe(prod.PLATFORM_MFA_KEY);
    });

    it('M10: refuses the published dev PLATFORM_MFA_KEY in production (base64 hides "dev-only")', () => {
      const devKey = Buffer.from('raseed-dev-only-mfa-key-00000000').toString('base64');
      expect(() => parseEnv({ ...prod, PLATFORM_MFA_KEY: devKey })).toThrow(/PLATFORM_MFA_KEY: .*dev-only/);
      expect(parseEnv({ ...base, NODE_ENV: 'test', PLATFORM_MFA_KEY: devKey }).PLATFORM_MFA_KEY).toBe(devKey);
    });

    it('M14 (D-110): requires TENANT_MFA_KEY in production, as base64 of exactly 32 bytes', () => {
      expect(() => parseEnv({ ...prod, TENANT_MFA_KEY: undefined })).toThrow(/TENANT_MFA_KEY: required in production/);
      expect(() => parseEnv({ ...prod, TENANT_MFA_KEY: '' })).toThrow(/TENANT_MFA_KEY: required in production/);
      expect(() => parseEnv({ ...prod, TENANT_MFA_KEY: Buffer.alloc(16).toString('base64') })).toThrow(/TENANT_MFA_KEY: must be base64 of exactly 32 bytes/);
      expect(() => parseEnv({ ...prod, TENANT_MFA_KEY: 'not base64 at all!' })).toThrow(/TENANT_MFA_KEY: must be base64/);
      expect(parseEnv(prod).TENANT_MFA_KEY).toBe(prod.TENANT_MFA_KEY);
    });

    it('M14 (D-110): refuses the published dev TENANT_MFA_KEY in production, and a tenant key equal to the platform key', () => {
      const devKey = Buffer.from('raseed-dev-only-tenant-mfa-key-0').toString('base64');
      expect(() => parseEnv({ ...prod, TENANT_MFA_KEY: devKey })).toThrow(/TENANT_MFA_KEY: .*dev-only/);
      expect(parseEnv({ ...base, NODE_ENV: 'test', TENANT_MFA_KEY: devKey }).TENANT_MFA_KEY).toBe(devKey);
      expect(() => parseEnv({ ...prod, TENANT_MFA_KEY: prod.PLATFORM_MFA_KEY })).toThrow(/TENANT_MFA_KEY: must differ from PLATFORM_MFA_KEY/);
    });

    it('M14 (D-110): TENANT_MFA_KEY_PREVIOUS is optional, held to the same form in production, and must differ from the current key', () => {
      expect(parseEnv(prod).TENANT_MFA_KEY_PREVIOUS).toBeUndefined();
      const previous = Buffer.alloc(32, 3).toString('base64');
      expect(parseEnv({ ...prod, TENANT_MFA_KEY_PREVIOUS: previous }).TENANT_MFA_KEY_PREVIOUS).toBe(previous);
      expect(() => parseEnv({ ...prod, TENANT_MFA_KEY_PREVIOUS: Buffer.alloc(8).toString('base64') })).toThrow(/TENANT_MFA_KEY_PREVIOUS: must be base64/);
      expect(() => parseEnv({ ...prod, TENANT_MFA_KEY_PREVIOUS: prod.TENANT_MFA_KEY })).toThrow(/TENANT_MFA_KEY_PREVIOUS/);
      expect(() => parseEnv({ ...base, NODE_ENV: 'test', TENANT_MFA_KEY: previous, TENANT_MFA_KEY_PREVIOUS: previous })).toThrow(
        /TENANT_MFA_KEY_PREVIOUS/,
      );
    });

    it('M10: outside production PLATFORM_MFA_KEY is optional', () => {
      expect(parseEnv(base).PLATFORM_MFA_KEY).toBeUndefined();
      expect(parseEnv(base).TENANT_MFA_KEY).toBeUndefined();
      expect(parseEnv({ ...base, NODE_ENV: 'test', PLATFORM_MFA_KEY: '' }).PLATFORM_MFA_KEY).toBeUndefined();
    });

    it('M10 gap 10: BREACHED_PASSWORD_CHECK defaults to hibp in production and off elsewhere; an explicit value wins', () => {
      expect(parseEnv(prod).BREACHED_PASSWORD_CHECK).toBe('hibp');
      expect(parseEnv({ ...prod, BREACHED_PASSWORD_CHECK: 'off' }).BREACHED_PASSWORD_CHECK).toBe('off');
      expect(parseEnv({ ...prod, BREACHED_PASSWORD_CHECK: '' }).BREACHED_PASSWORD_CHECK).toBe('hibp');
      expect(parseEnv(base).BREACHED_PASSWORD_CHECK).toBe('off');
      expect(parseEnv({ ...base, NODE_ENV: 'test' }).BREACHED_PASSWORD_CHECK).toBe('off');
      expect(parseEnv({ ...base, BREACHED_PASSWORD_CHECK: 'hibp' }).BREACHED_PASSWORD_CHECK).toBe('hibp');
      expect(() => parseEnv({ ...base, BREACHED_PASSWORD_CHECK: 'maybe' })).toThrow(/BREACHED_PASSWORD_CHECK/);
    });

    it('M13-e: MIN_CLIENT_LEVEL defaults to CLIENT_LEVEL, is a non-negative integer, and empty means the default', () => {
      expect(parseEnv(base).MIN_CLIENT_LEVEL).toBe(CLIENT_LEVEL);
      expect(parseEnv({ ...base, MIN_CLIENT_LEVEL: '' }).MIN_CLIENT_LEVEL).toBe(CLIENT_LEVEL);
      expect(parseEnv({ ...base, MIN_CLIENT_LEVEL: '3' }).MIN_CLIENT_LEVEL).toBe(3);
      expect(() => parseEnv({ ...base, MIN_CLIENT_LEVEL: '1.5' })).toThrow(/MIN_CLIENT_LEVEL/);
      expect(() => parseEnv({ ...base, MIN_CLIENT_LEVEL: '-1' })).toThrow(/MIN_CLIENT_LEVEL/);
      expect(() => parseEnv({ ...base, MIN_CLIENT_LEVEL: 'new' })).toThrow(/MIN_CLIENT_LEVEL/);
    });

    it('accepts a sound production configuration', () => {
      expect(parseEnv(prod).NODE_ENV).toBe('production');
    });

    it.each(['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'PLATFORM_JWT_SECRET'])('refuses a dev-only %s in production', (name) => {
      expect(() => parseEnv({ ...prod, [name]: `dev-only-${'x'.repeat(30)}` })).toThrow(new RegExp(`${name}: .*dev-only`));
      // Outside production a dev-only secret is what the checked-in .env uses.
      expect(parseEnv({ ...prod, NODE_ENV: 'development', [name]: `dev-only-${'x'.repeat(30)}` }).NODE_ENV).toBe('development');
    });

    it('refuses a secret shorter than 32 in production', () => {
      expect(() => parseEnv({ ...prod, PLATFORM_JWT_SECRET: 'short' })).toThrow(/PLATFORM_JWT_SECRET/);
    });

    it('refuses two secrets that are equal', () => {
      expect(() => parseEnv({ ...prod, JWT_REFRESH_SECRET: prod.JWT_ACCESS_SECRET })).toThrow(/must differ/);
      expect(() => parseEnv({ ...prod, PLATFORM_JWT_SECRET: prod.JWT_ACCESS_SECRET })).toThrow(/PLATFORM_JWT_SECRET/);
    });

    it('refuses TRUST_PROXY=0 in production (behind a proxy every client shares one rate-limit bucket)', () => {
      expect(() => parseEnv({ ...prod, TRUST_PROXY: '0' })).toThrow(/TRUST_PROXY: .*production/);
      expect(() => parseEnv({ ...prod, TRUST_PROXY: undefined })).toThrow(/TRUST_PROXY: .*production/);
      expect(() => parseEnv({ ...prod, TRUST_PROXY: '00' })).toThrow(/TRUST_PROXY: .*production/);
      expect(() => parseEnv({ ...prod, TRUST_PROXY: ' 0' })).toThrow(/TRUST_PROXY/);
      expect(parseEnv({ ...prod, TRUST_PROXY: '2' }).TRUST_PROXY).toBe(2);
    });

    it('refuses a non-https PUBLIC_WEB_URL or CORS origin in production', () => {
      expect(() => parseEnv({ ...prod, PUBLIC_WEB_URL: 'http://app.raseed.example' })).toThrow(/PUBLIC_WEB_URL: .*https/);
      expect(() => parseEnv({ ...prod, CORS_ORIGINS: 'https://app.raseed.example,http://other.example' })).toThrow(/CORS_ORIGINS: .*https/);
    });

    it('allows http only for the exact hosts localhost and 127.0.0.1 (the staging smoke test, A3)', () => {
      const local = { ...prod, CORS_ORIGINS: 'http://localhost:8080', PUBLIC_WEB_URL: 'http://localhost:8080' };
      expect(parseEnv(local).CORS_ORIGINS).toEqual(['http://localhost:8080']);
      expect(parseEnv({ ...local, CORS_ORIGINS: 'http://127.0.0.1:8080' }).NODE_ENV).toBe('production');
      expect(() => parseEnv({ ...local, PUBLIC_WEB_URL: 'http://localhost.evil.example' })).toThrow(/PUBLIC_WEB_URL/);
      expect(() => parseEnv({ ...local, CORS_ORIGINS: 'http://localhost@evil.example' })).toThrow(/CORS_ORIGINS/);
      expect(() => parseEnv({ ...local, PUBLIC_WEB_URL: 'http://staging.example:8080' })).toThrow(/PUBLIC_WEB_URL/);
    });

    it('refuses an app DATABASE_URL without connection_limit in production', () => {
      expect(() => parseEnv({ ...prod, DATABASE_URL: 'postgresql://raseed_app:p@db:5432/raseed?schema=public' })).toThrow(/DATABASE_URL: .*connection_limit/);
    });

    it.each(['0', '00'])('refuses connection_limit=%s in production (a pool of zero serves nothing)', (zero) => {
      expect(() => parseEnv({ ...prod, DATABASE_URL: `postgresql://raseed_app:p@db:5432/raseed?schema=public&connection_limit=${zero}` })).toThrow(/DATABASE_URL: .*connection_limit/);
      expect(parseEnv({ ...prod, DATABASE_URL: 'postgresql://raseed_app:p@db:5432/raseed?connection_limit=1' }).NODE_ENV).toBe('production');
    });

    it('lists every problem at once', () => {
      let message = '';
      try {
        parseEnv({
          ...prod,
          JWT_ACCESS_SECRET: `dev-only-${'x'.repeat(30)}`,
          TRUST_PROXY: '0',
          PUBLIC_WEB_URL: 'http://app.raseed.example',
          CORS_ORIGINS: 'http://app.raseed.example',
          DATABASE_URL: 'postgresql://raseed_app:p@db:5432/raseed',
        });
      } catch (e) {
        message = (e as Error).message;
      }
      for (const name of ['JWT_ACCESS_SECRET', 'TRUST_PROXY', 'PUBLIC_WEB_URL', 'CORS_ORIGINS', 'DATABASE_URL']) expect(message).toContain(name);
    });
  });

  describe('Sentry (M9)', () => {
    const dsn = 'https://abc123@o0.ingest.de.sentry.io/4500';

    it('is off when unset or empty, and never adds a production failure', () => {
      expect(parseEnv(base).SENTRY_DSN).toBeUndefined();
      expect(parseEnv({ ...base, SENTRY_DSN: '', SENTRY_ENVIRONMENT: '' }).SENTRY_DSN).toBeUndefined();
    });

    it('accepts a DSN and an environment name', () => {
      const env = parseEnv({ ...base, SENTRY_DSN: dsn, SENTRY_ENVIRONMENT: 'staging', RAILWAY_GIT_COMMIT_SHA: 'abc' });
      expect(env).toMatchObject({ SENTRY_DSN: dsn, SENTRY_ENVIRONMENT: 'staging', RAILWAY_GIT_COMMIT_SHA: 'abc' });
    });

    it.each(['not-a-url', 'https://o0.ingest.de.sentry.io/4500', 'ftp://abc@host/1', 'https://abc@host'])(
      'refuses the malformed DSN %s, naming SENTRY_DSN',
      (bad) => {
        let message = '';
        try {
          parseEnv({ ...base, SENTRY_DSN: bad });
        } catch (e) {
          message = (e as Error).message;
        }
        expect(message).toMatch(/SENTRY_DSN: must look like https:\/\/<public-key>@<host>\/<project-id>/);
      },
    );

    // Global Constraints / D-079: events go to Sentry's EU region only.
    it.each(['https://abc@o0.ingest.sentry.io/4500', 'https://abc@o0.ingest.us.sentry.io/4500', 'https://abc@sentry.example.com/1', 'https://abc@ingest.de.sentry.io.evil.test/1'])(
      'refuses the well-formed but non-EU DSN %s, naming the EU requirement',
      (bad) => {
        let message = '';
        try {
          parseEnv({ ...base, SENTRY_DSN: bad });
        } catch (e) {
          message = (e as Error).message;
        }
        expect(message).toMatch(/SENTRY_DSN: must be an EU-region DSN \(host \*\.ingest\.de\.sentry\.io/);
        expect(message).not.toContain('abc@');
      },
    );
  });

  describe('the maintenance window (M26)', () => {
    const starts = '2027-01-10T21:00:00+03:00';
    const ends = '2027-01-10T23:00:00+03:00';
    const failure = (source: Record<string, string>): string => {
      try {
        parseEnv({ ...base, ...source });
      } catch (e) {
        return (e as Error).message;
      }
      return '';
    };

    it('both unset (or empty) is valid', () => {
      for (const env of [parseEnv(base), parseEnv({ ...base, MAINTENANCE_STARTS_AT: '', MAINTENANCE_ENDS_AT: '' })]) {
        expect([env.MAINTENANCE_STARTS_AT, env.MAINTENANCE_ENDS_AT]).toEqual([undefined, undefined]);
      }
    });

    it('only MAINTENANCE_STARTS_AT set is refused, naming MAINTENANCE_ENDS_AT', () => {
      expect(failure({ MAINTENANCE_STARTS_AT: starts })).toMatch(/MAINTENANCE_ENDS_AT: MAINTENANCE_ENDS_AT must be set with the other/);
    });

    it('only MAINTENANCE_ENDS_AT set is refused, naming MAINTENANCE_STARTS_AT', () => {
      expect(failure({ MAINTENANCE_ENDS_AT: ends })).toMatch(/MAINTENANCE_STARTS_AT: MAINTENANCE_STARTS_AT must be set with the other/);
    });

    it('the end at or before the start is refused', () => {
      expect(failure({ MAINTENANCE_STARTS_AT: ends, MAINTENANCE_ENDS_AT: starts })).toMatch(/MAINTENANCE_ENDS_AT: must be after MAINTENANCE_STARTS_AT/);
      expect(failure({ MAINTENANCE_STARTS_AT: starts, MAINTENANCE_ENDS_AT: starts })).toMatch(/MAINTENANCE_ENDS_AT: must be after MAINTENANCE_STARTS_AT/);
    });

    it("a value without an offset ('2027-01-10T21:00:00') is refused", () => {
      expect(failure({ MAINTENANCE_STARTS_AT: '2027-01-10T21:00:00', MAINTENANCE_ENDS_AT: ends })).toMatch(/MAINTENANCE_STARTS_AT/);
    });

    it('a start and end with an offset are accepted', () => {
      expect(parseEnv({ ...base, MAINTENANCE_STARTS_AT: starts, MAINTENANCE_ENDS_AT: ends })).toMatchObject({ MAINTENANCE_STARTS_AT: starts, MAINTENANCE_ENDS_AT: ends });
    });
  });

  describe('Better Stack log shipping (M20, D-188)', () => {
    const url = 'https://in.logs.example.test';
    const token = 'src-token-123';
    const failure = (source: Record<string, string>): string => {
      try {
        parseEnv({ ...base, ...source });
      } catch (e) {
        return (e as Error).message;
      }
      return '';
    };

    it('is off when both are unset or both empty', () => {
      for (const env of [parseEnv(base), parseEnv({ ...base, BETTERSTACK_LOGS_URL: '', BETTERSTACK_LOGS_TOKEN: '' })]) {
        expect([env.BETTERSTACK_LOGS_URL, env.BETTERSTACK_LOGS_TOKEN]).toEqual([undefined, undefined]);
      }
    });

    it('accepts an https URL with a token, with or without a path', () => {
      expect(parseEnv({ ...base, BETTERSTACK_LOGS_URL: url, BETTERSTACK_LOGS_TOKEN: token })).toMatchObject({ BETTERSTACK_LOGS_URL: url, BETTERSTACK_LOGS_TOKEN: token });
      expect(parseEnv({ ...base, BETTERSTACK_LOGS_URL: `${url}/ingest`, BETTERSTACK_LOGS_TOKEN: token }).BETTERSTACK_LOGS_URL).toBe(`${url}/ingest`);
    });

    it.each([
      ['only the URL', { BETTERSTACK_LOGS_URL: url }],
      ['only the token', { BETTERSTACK_LOGS_TOKEN: token }],
      ['the URL and an empty token', { BETTERSTACK_LOGS_URL: url, BETTERSTACK_LOGS_TOKEN: '' }],
    ])('refuses %s, naming both keys', (_name, source) => {
      expect(failure(source)).toMatch(/BETTERSTACK_LOGS_URL and BETTERSTACK_LOGS_TOKEN must be set together/);
    });

    it.each(['http://in.logs.example.test', 'https://u:p@in.logs.example.test', 'https://in.logs.example.test/?x=1', 'https://in.logs.example.test/?', 'https://in.logs.example.test/#h', 'not-a-url'])(
      'refuses the URL %s without echoing it',
      (bad) => {
        const message = failure({ BETTERSTACK_LOGS_URL: bad, BETTERSTACK_LOGS_TOKEN: token });
        expect(message).toMatch(/BETTERSTACK_LOGS_URL: must be an https:\/\/ URL/);
        expect(message).not.toContain(bad);
      },
    );

    it('refuses a token with whitespace without echoing it', () => {
      const message = failure({ BETTERSTACK_LOGS_URL: url, BETTERSTACK_LOGS_TOKEN: 'abc def' });
      expect(message).toMatch(/BETTERSTACK_LOGS_TOKEN: must have no whitespace/);
      expect(message).not.toContain('abc def');
    });
  });
  describe('scheduled jobs (M15, C17, A1, D-122)', () => {
    const token = 't'.repeat(32);
    const a = '11111111-1111-4111-8111-111111111111';
    const b = '22222222-2222-4222-8222-222222222222';
    const messageOf = (source: Record<string, string | undefined>) => {
      try {
        parseEnv(source);
        return '';
      } catch (e) {
        return (e as Error).message;
      }
    };

    it('JOBS_TOKEN is optional (unset or empty: the job route answers 404), and needs 32+ characters when set', () => {
      expect(parseEnv(base).JOBS_TOKEN).toBeUndefined();
      expect(parseEnv({ ...base, JOBS_TOKEN: '' }).JOBS_TOKEN).toBeUndefined();
      expect(parseEnv({ ...base, JOBS_TOKEN: token }).JOBS_TOKEN).toBe(token);
      const message = messageOf({ ...base, JOBS_TOKEN: 'short-secret-value' });
      expect(message).toMatch(/JOBS_TOKEN: .*32/);
      expect(message).not.toContain('short-secret-value');
      // No boot guard (A1): production starts without it, the release step sets it.
      expect(messageOf({ ...base, NODE_ENV: 'production' })).not.toContain('JOBS_TOKEN');
    });

    it('JOBS_SKIP_COMPANY_IDS is an optional comma-separated list of uuids, trimmed, empty entries dropped', () => {
      expect(parseEnv(base).JOBS_SKIP_COMPANY_IDS).toEqual([]);
      expect(parseEnv({ ...base, JOBS_SKIP_COMPANY_IDS: '' }).JOBS_SKIP_COMPANY_IDS).toEqual([]);
      expect(parseEnv({ ...base, JOBS_SKIP_COMPANY_IDS: ` ${a} ,${b},` }).JOBS_SKIP_COMPANY_IDS).toEqual([a, b]);
      expect(parseEnv({ ...base, JOBS_SKIP_COMPANY_IDS: a.toUpperCase() }).JOBS_SKIP_COMPANY_IDS).toEqual([a]);
      expect(messageOf({ ...base, JOBS_SKIP_COMPANY_IDS: `${a},not-a-uuid` })).toMatch(/JOBS_SKIP_COMPANY_IDS: /);
    });
  });

  /**
   * M25 Task 5: pinned on zod 3 before the zod 4 move, unchanged after it. One key of each shape: absent, empty and
   * set. A boot that reads a value differently breaks every deploy, and typecheck cannot see it.
   */
  describe('each key shape: absent, empty and set (zod 4 move)', () => {
    const outcome = (source: Record<string, string | undefined>, key: string): unknown => {
      try {
        return { value: (parseEnv(source) as Record<string, unknown>)[key] };
      } catch (e) {
        const line = (e as Error).message.split('\n').find((l) => l.startsWith(`  ${key}:`));
        return { refused: line !== undefined };
      }
    };

    it.each([
      // z.preprocess('' -> undefined, z.string().max(64).optional())
      ['SENTRY_ENVIRONMENT', { value: undefined }, { value: undefined }, 'staging', { value: 'staging' }],
      // z.preprocess('' -> undefined, z.enum([...]).optional()), resolved after the object: the local boolean
      ['BREACHED_PASSWORD_CHECK', { value: 'off' }, { value: 'off' }, 'hibp', { value: 'hibp' }],
      // z.preprocess('' -> undefined, z.coerce.number().int().min(0).default(CLIENT_LEVEL))
      ['MIN_CLIENT_LEVEL', { value: CLIENT_LEVEL }, { value: CLIENT_LEVEL }, '7', { value: 7 }],
      // z.coerce.number().int().min(1).max(65_536).default(256): an empty string coerces to 0, below the minimum
      ['LEDGER_CHECKPOINT_EVERY', { value: 256 }, { refused: true }, '16', { value: 16 }],
      // z.string().regex(digits).default('0').transform(Number)
      ['TRUST_PROXY', { value: 0 }, { refused: true }, '2', { value: 2 }],
      // z.string().min(1).optional(), no preprocess: empty is refused
      ['PAYSTACK_SECRET_KEY', { value: undefined }, { refused: true }, 'sk_test_x', { value: 'sk_test_x' }],
      // z.preprocess('' -> undefined, z.string().max(320).optional()).refine(sender address)
      ['EMAIL_FROM', { value: undefined }, { value: undefined }, 'Raseed <no-reply@raseed.local>', { value: 'Raseed <no-reply@raseed.local>' }],
      // z.string().min(1), required
      ['DATABASE_URL', { refused: true }, { refused: true }, base.DATABASE_URL, { value: base.DATABASE_URL }],
    ] as const)('%s', (key, absent, empty, set, setOutcome) => {
      const { [key]: _drop, ...without } = { ...base } as Record<string, string | undefined>;
      expect(outcome(without, key)).toEqual(absent);
      expect(outcome({ ...without, [key]: '' }, key)).toEqual(empty);
      expect(outcome({ ...without, [key]: set }, key)).toEqual(setOutcome);
    });

    it('an unset optional key is absent from the parsed env, not present as undefined', () => {
      const env = parseEnv(base) as Record<string, unknown>;
      for (const key of ['SENTRY_DSN', 'SENTRY_ENVIRONMENT', 'LOG_LEVEL', 'PAYMENT_PROVIDER', 'EMAIL_PROVIDER', 'TENANT_MFA_KEY', 'JOBS_TOKEN']) {
        expect(Object.prototype.hasOwnProperty.call(env, key)).toBe(false);
      }
    });

    it('the superRefine failure text for half a Better Stack configuration, and for equal tenant keys', () => {
      expect(() => parseEnv({ ...base, BETTERSTACK_LOGS_TOKEN: 'tok' })).toThrow(
        'Invalid environment configuration:\n  BETTERSTACK_LOGS_URL: BETTERSTACK_LOGS_URL and BETTERSTACK_LOGS_TOKEN must be set together (both or neither)',
      );
      const key = Buffer.alloc(32, 1).toString('base64');
      expect(() => parseEnv({ ...base, TENANT_MFA_KEY: key, TENANT_MFA_KEY_PREVIOUS: key })).toThrow(
        'Invalid environment configuration:\n  TENANT_MFA_KEY_PREVIOUS: must differ from TENANT_MFA_KEY',
      );
    });

    it('a missing required key does not run the object refinements (one line, not two)', () => {
      const { DATABASE_URL: _d, ...without } = base;
      const message = (() => {
        try {
          parseEnv({ ...without, BETTERSTACK_LOGS_TOKEN: 'tok' });
          return '';
        } catch (e) {
          return (e as Error).message;
        }
      })();
      expect(message.split('\n').slice(1).map((l) => l.split(':')[0]!.trim())).toEqual(['DATABASE_URL']);
    });
  });
});
