import * as Sentry from '@sentry/node';
import { scrubEvent } from './common/errors/sentry-scrub';
import { getEnv, type Env } from './config/env';

/**
 * M20 (D-188): true for a request to the Better Stack ingest URL (same origin, under its path), so Sentry's fetch
 * integration neither records it as a breadcrumb nor adds its `sentry-trace`/`baggage` headers: the log shipper POSTs
 * about once a second and would fill every error event's breadcrumb trail. False when log shipping is off.
 */
export function isLogShippingRequest(shipperUrl: string | undefined): (url: string) => boolean {
  if (!shipperUrl) return () => false;
  const target = new URL(shipperUrl);
  return (url) => {
    try {
      const u = new URL(url);
      return u.origin === target.origin && u.pathname.startsWith(target.pathname);
    } catch {
      return false;
    }
  };
}

/**
 * The Sentry options (M9, checklist 16). Nothing is collected beyond what the exception filter hands over
 * on purpose (request id, company, user id, route, method); `beforeSend` scrubs the rest.
 */
export function buildSentryOptions(
  env: Pick<Env, 'SENTRY_DSN' | 'SENTRY_ENVIRONMENT' | 'RAILWAY_GIT_COMMIT_SHA' | 'NODE_ENV' | 'BETTERSTACK_LOGS_URL'>,
): Sentry.NodeOptions {
  return {
    dsn: env.SENTRY_DSN,
    release: env.RAILWAY_GIT_COMMIT_SHA ?? 'dev',
    environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
    tracesSampleRate: 0,
    // Nothing the SDK could pick up from a request, a cookie, a header or a local variable.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    },
    integrations: (defaults) => [
      // Console breadcrumbs would carry whatever anything logged.
      // 'strict' keeps Node's behaviour: log, flush, exit 1, so Railway restarts the process. The default
      // 'warn' mode keeps the process alive and prints the raw `reason.stack`, which bypasses toSafeError.
      ...defaults.filter((i) => i.name !== 'Console' && i.name !== 'RequestData' && i.name !== 'OnUnhandledRejection' && i.name !== 'NodeFetch'),
      Sentry.onUnhandledRejectionIntegration({ mode: 'strict' }),
      // M20 (D-188): the log shipper's POSTs are left out of breadcrumbs and trace propagation.
      Sentry.nativeNodeFetchIntegration({ ignoreOutgoingRequests: isLogShippingRequest(env.BETTERSTACK_LOGS_URL) }),
      Sentry.requestDataIntegration({ include: { data: false, cookies: false, query_string: false, headers: false, ip: false } }),
    ],
    beforeSend: scrubEvent,
  };
}

/** `overrides` is for the e2e test's stub transport. */
export function initSentry(overrides: Partial<Sentry.NodeOptions> = {}): void {
  Sentry.init({ ...buildSentryOptions(getEnv()), ...overrides });
}

/** M16-j: how long shutdown waits for Sentry to send what it still holds. */
export const SENTRY_CLOSE_MS = 2_000;

/** M16-j: flushes and disables the client on shutdown (main.ts, after `app.close()`). Resolves false without SENTRY_DSN. */
export function closeSentry(): Promise<boolean> {
  return Sentry.close(SENTRY_CLOSE_MS);
}

// Imported first by main.ts so instrumentation precedes every other module. A no-op without SENTRY_DSN.
if (getEnv().SENTRY_DSN) initSentry();
