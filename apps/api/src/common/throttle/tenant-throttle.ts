import { SetMetadata } from '@nestjs/common';
import { getEnv } from '../../config/env';

/**
 * M14-i (docs/DECISIONS.md D-111): the rate limits on SIGNED-IN tenant routes, counted by
 * UserThrottlerGuard (src/common/user-throttler.guard.ts). They are a separate list from the per-IP auth
 * buckets in src/auth/auth.throttle.ts, read by a separate guard class: the route-level ThrottlerGuard
 * on login, signup and friends never sees these names, and this guard never sees theirs, so no route is
 * counted by a bucket it was not meant for (audit-10 B, "Design traps").
 *
 * - `user`: every authenticated tenant route, per user (`auth.sub`).
 * - `sync`, `import`, `export`: only on routes that opt in with `@TenantRateLimit(...)`; per user, except
 *   `export`, which is per company (`auth.cid`): one company's downloads share one budget.
 *
 * Never keyed on the IP: a site office's phones share one NAT address.
 */
export const USER_THROTTLER = 'user';
export const SYNC_THROTTLER = 'sync';
export const IMPORT_THROTTLER = 'import';
export const EXPORT_THROTTLER = 'export';

export const TENANT_THROTTLERS = [USER_THROTTLER, SYNC_THROTTLER, IMPORT_THROTTLER, EXPORT_THROTTLER] as const;
export type TenantThrottler = (typeof TENANT_THROTTLERS)[number];
/** The buckets a route must opt into; `user` applies everywhere. */
export type OptInThrottler = Exclude<TenantThrottler, typeof USER_THROTTLER>;

export const TENANT_RATE_LIMIT_KEY = 'raseed:tenantRateLimit';

/**
 * Puts a route (or every route of a controller) under the named stricter buckets, on top of `user`.
 * A handler's own list replaces its controller's.
 */
export const TenantRateLimit = (...buckets: OptInThrottler[]) => SetMetadata(TENANT_RATE_LIMIT_KEY, buckets);

/**
 * The `@SkipThrottle` map for a route that none of these buckets may count (M14-i: `/auth/refresh`,
 * health and the payment webhooks, which are `@Public` and so already passed for want of `req.auth`; and
 * `POST /auth/logout`, which is signed in and is skipped by this map alone: signing out must always work).
 */
export const SKIP_TENANT_THROTTLERS: Record<TenantThrottler, true> = { user: true, sync: true, import: true, export: true };

/** Limit and window (ms) per bucket, read from the environment per request, as auth.throttle.ts does. */
export const tenantThrottleLimits: Record<TenantThrottler, { limit: () => number; ttl: () => number }> = {
  user: { limit: () => getEnv().USER_RATE_LIMIT, ttl: () => getEnv().USER_RATE_TTL * 1000 },
  sync: { limit: () => getEnv().SYNC_RATE_LIMIT, ttl: () => getEnv().SYNC_RATE_TTL * 1000 },
  import: { limit: () => getEnv().IMPORT_RATE_LIMIT, ttl: () => getEnv().IMPORT_RATE_TTL * 1000 },
  export: { limit: () => getEnv().EXPORT_RATE_LIMIT, ttl: () => getEnv().EXPORT_RATE_TTL * 1000 },
};
