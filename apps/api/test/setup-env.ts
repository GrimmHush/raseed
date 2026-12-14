import { config } from 'dotenv';

config({ path: `${__dirname}/../../../.env` });

// Point every connection at the test database. Loud failure beats quietly
// running the suite -- which truncates tables -- against the dev database.
const required = ['TEST_DATABASE_URL', 'TEST_MIGRATION_DATABASE_URL', 'TEST_AUTH_DATABASE_URL', 'TEST_PLATFORM_DATABASE_URL', 'TEST_ADMIN_DATABASE_URL'] as const;
for (const key of required) {
  if (!process.env[key]) throw new Error(`${key} must be set to run the e2e suite`);
}
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.MIGRATION_DATABASE_URL = process.env.TEST_MIGRATION_DATABASE_URL;
process.env.AUTH_DATABASE_URL = process.env.TEST_AUTH_DATABASE_URL;
process.env.PLATFORM_DATABASE_URL = process.env.TEST_PLATFORM_DATABASE_URL;
process.env.ADMIN_DATABASE_URL = process.env.TEST_ADMIN_DATABASE_URL;

// ---- Auth rate limits (docs/DECISIONS.md D-008) ----
// RAISED, not switched off. ThrottlerGuard still runs on every /auth/login and
// /auth/signup in this suite, still counts the hit and still sets the
// X-RateLimit-* headers; only the ceiling is lifted above what the suite does.
// It has to be: auth.e2e-spec.ts alone posts 20 signups and 17 logins from one
// IP, and the production defaults (5 signups / 15 min, 10 logins / min) would
// refuse most of them.
//
// The limits are read from the environment PER REQUEST (see
// src/auth/auth.throttle.ts), so a spec that wants the real thing lowers these
// and calls resetEnvCache() -- auth-throttle.e2e-spec.ts does, and proves the
// 429 fires. A suite that wants a clean bucket instead calls resetThrottle()
// from test/helpers/app.ts.
//
// An individual spec may override these before createTestApp(); whatever it
// sets wins, because nothing here is frozen into the built app.
process.env.AUTH_LOGIN_RATE_LIMIT ??= '200';
process.env.AUTH_LOGIN_RATE_TTL ??= '60';
process.env.AUTH_SIGNUP_RATE_LIMIT ??= '200';
process.env.AUTH_SIGNUP_RATE_TTL ??= '60';
process.env.AUTH_VERIFY_RATE_LIMIT ??= '200';
process.env.AUTH_VERIFY_RATE_TTL ??= '60';

// ---- Per-user and per-company limits (M14-i, docs/DECISIONS.md D-111) ----
// RAISED the same way: UserThrottlerGuard still runs on every signed-in request and still writes its
// bucket rows; only the ceiling is above what any suite does (the role matrix and the generated tenancy
// spec make thousands of signed-in calls as a handful of users). tenant-throttle.e2e-spec.ts lowers them
// per test and proves each 429.
process.env.USER_RATE_LIMIT ??= '100000';
process.env.USER_RATE_TTL ??= '60';
process.env.SYNC_RATE_LIMIT ??= '100000';
process.env.SYNC_RATE_TTL ??= '60';
process.env.IMPORT_RATE_LIMIT ??= '100000';
process.env.IMPORT_RATE_TTL ??= '60';
process.env.EXPORT_RATE_LIMIT ??= '100000';
process.env.EXPORT_RATE_TTL ??= '60';

// ---- Payments (docs/DECISIONS.md D-052) ----
// The suite runs against the fake provider, whose webhooks are HMAC-SHA256 signed with this
// secret. A spec that needs another provider (or none) changes PAYMENT_PROVIDER, calls
// resetEnvCache() before createTestApp(), and restores it afterwards (payments.e2e-spec.ts).
process.env.PAYMENT_PROVIDER ??= 'fake';
process.env.FAKE_PAYMENT_SECRET ??= 'test-fake-payment-secret-0123456789abcdef';

// ---- Platform admin (docs/DECISIONS.md D-053) ----
// Required at boot. A local .env sets its own; CI's .env block does too. This only fills a gap.
process.env.PLATFORM_JWT_SECRET ??= 'test-platform-jwt-secret-0123456789abcdef';
// M10 (R3): the TOTP-secret encryption key, a fixed non-secret value (base64 of 32 bytes).
process.env.PLATFORM_MFA_KEY ??= 'cmFzZWVkLWRldi1vbmx5LW1mYS1rZXktMDAwMDAwMDA=';
// M14 (D-110): the tenant users' TOTP-secret key, a fixed non-secret value (base64 of 32 bytes), not the platform's.
process.env.TENANT_MFA_KEY ??= 'cmFzZWVkLWRldi1vbmx5LXRlbmFudC1tZmEta2V5LTA=';

// ---- Email (M8 Task 11, R9) ----
// The suite runs against the fake email provider, which records every message in memory. A spec that needs
// none deletes EMAIL_PROVIDER, calls resetEnvCache() before createTestApp(), and restores it afterwards
// (password-reset.e2e-spec.ts).
process.env.EMAIL_PROVIDER ??= 'fake';
