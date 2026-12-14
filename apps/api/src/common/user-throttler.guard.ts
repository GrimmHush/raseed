import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { ThrottlerGuard, type ThrottlerOptions, type ThrottlerStorage } from '@nestjs/throttler';
import type { Request } from 'express';
import {
  EXPORT_THROTTLER,
  TENANT_RATE_LIMIT_KEY,
  TENANT_THROTTLERS,
  USER_THROTTLER,
  tenantThrottleLimits,
  type OptInThrottler,
  type TenantThrottler,
} from './throttle/tenant-throttle';

/**
 * M14-i (docs/DECISIONS.md D-111): the per-user and per-company rate limits on signed-in tenant routes.
 *
 * A SECOND guard class with its OWN throttler list (`user`, `sync`, `import`, `export`), not the
 * ThrottlerModule's: the route-level ThrottlerGuard on the auth routes reads the module's per-IP list
 * (login, signup, public, verify) and never these, and this guard never reads those. Registered as an
 * APP_GUARD right after JwtAuthGuard, so `req.auth` is set when it runs.
 *
 * - A request without `req.auth` (an `@Public` route: sign-in, signup, reset, `/auth/refresh`, health,
 *   webhooks, the platform console) is not counted here at all.
 * - `user` counts every other request; `sync`, `import` and `export` count only on routes marked with
 *   `@TenantRateLimit(...)`.
 * - The key is the bucket and the user id (`export`: the company id), NOT the route: the `user` budget
 *   is one budget across every route, and a company's PDF and Excel downloads share one `export` budget.
 *   Never the IP: a site office's phones share one NAT address.
 * - Over the limit: 429 RATE_LIMITED (AllExceptionsFilter maps the ThrottlerException).
 *
 * Built by a factory in AppModule (not by Nest's injector): the parent class's constructor is decorated
 * to inject the ThrottlerModule's options, which are the auth buckets.
 */
export class UserThrottlerGuard extends ThrottlerGuard {
  constructor(storage: ThrottlerStorage, reflector: Reflector) {
    super({ throttlers: TENANT_THROTTLERS.map((name) => throttlerFor(name, reflector)) }, storage, reflector);
  }

  protected override async shouldSkip(context: ExecutionContext): Promise<boolean> {
    return !context.switchToHttp().getRequest<Request>().auth;
  }

  /** Per user. `export` overrides this with the company (its own `getTracker`). */
  protected override async getTracker(req: Record<string, unknown>): Promise<string> {
    return `user:${(req as unknown as Request).auth!.sub}`;
  }

  /** One bucket per tracker, whatever the route; readable, as the per-account keys are (`acct:...`). */
  protected override generateKey(_context: ExecutionContext, tracker: string, name: string): string {
    return `tenant-rate:${name}:${tracker}`;
  }
}

function throttlerFor(name: TenantThrottler, reflector: Reflector): ThrottlerOptions {
  const options: ThrottlerOptions = { name, ...tenantThrottleLimits[name] };
  if (name !== USER_THROTTLER) {
    options.skipIf = (context) => {
      const buckets = reflector.getAllAndOverride<OptInThrottler[] | undefined>(TENANT_RATE_LIMIT_KEY, [
        context.getHandler(),
        context.getClass(),
      ]);
      return !buckets?.includes(name);
    };
  }
  if (name === EXPORT_THROTTLER) {
    options.getTracker = (req) => `company:${(req as unknown as Request).auth!.cid}`;
  }
  return options;
}
