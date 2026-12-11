import type { ThrottlerModuleOptions } from '@nestjs/throttler';
import { getEnv } from '../config/env';
import type { PgThrottlerStorage } from './pg-throttler.storage';

/**
 * Throttler names. One bucket each, so a burst of signups cannot lock out logins and a burst of
 * public price reads (`GET /public/plans`, D-064) can spend neither.
 */
export const LOGIN_THROTTLER = 'login';
export const SIGNUP_THROTTLER = 'signup';
export const PUBLIC_THROTTLER = 'public';
/** M11 Task 4: `POST /auth/verify-email`, its own bucket so a burst of link clicks spends no login budget. */
export const VERIFY_THROTTLER = 'verify';

/** Every bucket. A route skips all but its own: `@SkipThrottle(skipAllBut(LOGIN_THROTTLER))`. */
export const ALL_THROTTLERS = [LOGIN_THROTTLER, SIGNUP_THROTTLER, PUBLIC_THROTTLER, VERIFY_THROTTLER] as const;

/**
 * The `@SkipThrottle` map for a route on one bucket. Every route under `ThrottlerGuard` is counted by EVERY named
 * throttler it does not skip, so a hand-written map misses each bucket added after it; this one cannot.
 */
export function skipAllBut(bucket: (typeof ALL_THROTTLERS)[number]): Record<string, boolean> {
  return Object.fromEntries(ALL_THROTTLERS.filter((name) => name !== bucket).map((name) => [name, true]));
}

/**
 * Rate limits for `POST /auth/login`, `POST /auth/signup` (HANDOVER section 13,
 * docs/DECISIONS.md D-008), the public `GET /public/plans` (D-064) and `POST /auth/verify-email` (M11 Task 4):
 * four buckets, and every route opts out of the ones it does not use with `@SkipThrottle(skipAllBut(...))`. `POST /auth/refresh` is deliberately NOT throttled: it
 * authenticates with a signed cookie, so it is not an online guessing surface, and
 * throttling it would log out whoever shares an IP with a busy tab.
 *
 * THE NUMBERS LIVE IN THE ENVIRONMENT (`AUTH_LOGIN_RATE_LIMIT` and friends,
 * apps/api/src/config/env.ts, defaults 10/60s for login, 5/900s for signup and 60/60s for `PUBLIC_RATE_*`).
 * Read that block before changing one: the limit is the count that SUCCEEDS, every
 * request counts whether or not it succeeded, and the bucket is keyed on `req.ip`,
 * which is only meaningful if `TRUST_PROXY` matches the real hop count.
 *
 * `limit` and `ttl` are passed as FUNCTIONS, not numbers. The throttler resolves
 * them per request, so the limits are read from the environment on each call rather
 * than frozen when the module was built. That is what lets the e2e suite retune them
 * (`resetEnvCache()`) without rebuilding the app, instead of switching the control
 * off in the environment where it is tested.
 *
 * SHARED BY EVERY INSTANCE: the buckets live in Postgres (`storage`, PgThrottlerStorage,
 * D-085), not in the default per-process Map, so N instances count against one limit.
 */
export function authThrottlerOptions(storage: PgThrottlerStorage): ThrottlerModuleOptions {
  return {
    storage,
    throttlers: [
      {
        name: LOGIN_THROTTLER,
        limit: () => getEnv().AUTH_LOGIN_RATE_LIMIT,
        ttl: () => getEnv().AUTH_LOGIN_RATE_TTL * 1000,
      },
      {
        name: SIGNUP_THROTTLER,
        limit: () => getEnv().AUTH_SIGNUP_RATE_LIMIT,
        ttl: () => getEnv().AUTH_SIGNUP_RATE_TTL * 1000,
      },
      {
        name: PUBLIC_THROTTLER,
        limit: () => getEnv().PUBLIC_RATE_LIMIT,
        ttl: () => getEnv().PUBLIC_RATE_TTL * 1000,
      },
      {
        name: VERIFY_THROTTLER,
        limit: () => getEnv().AUTH_VERIFY_RATE_LIMIT,
        ttl: () => getEnv().AUTH_VERIFY_RATE_TTL * 1000,
      },
    ],
  };
}
