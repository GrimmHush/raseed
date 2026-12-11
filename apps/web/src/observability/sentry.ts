import type { Breadcrumb, ErrorEvent } from '@sentry/react';

/**
 * Opt-in web error tracking (M9, checklist 16). Off unless the build sets VITE_SENTRY_DSN. Nothing is
 * collected beyond what `scrubWebEvent` lets through; ids allowed are the user id and the request id.
 */

type Init = typeof import('@sentry/react').init;
type CaptureException = typeof import('@sentry/react').captureException;
type BreadcrumbsIntegration = typeof import('@sentry/react').breadcrumbsIntegration;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/]+@/gi;

function scrubText(text: string): string {
  return text.replace(URL_CREDENTIALS, '$1[redacted]@').replace(BEARER, 'Bearer [redacted]').replace(EMAIL, '[email]');
}

function stripQuery(url: string): string {
  return url.split(/[?#]/)[0] ?? url;
}

function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb {
  const out: Breadcrumb = { ...crumb };
  if (typeof out.message === 'string') out.message = scrubText(out.message);
  if (out.data) {
    const data: Record<string, unknown> = { ...out.data };
    // fetch/xhr `url`, navigation `from`/`to`: keep the path, drop the query and fragment.
    for (const key of ['url', 'from', 'to']) if (typeof data[key] === 'string') data[key] = stripQuery(data[key]);
    for (const [key, value] of Object.entries(data)) if (typeof value === 'string' && !['url', 'from', 'to'].includes(key)) data[key] = scrubText(value);
    out.data = data;
  }
  return out;
}

/** Runs last, on the SDK's real event (`beforeSend`). Returns the event with personal data removed. */
export function scrubWebEvent(event: ErrorEvent): ErrorEvent | null {
  const out: ErrorEvent = { ...event };

  if (out.request) {
    const { url, method } = out.request;
    // Headers (cookie, authorization, ...) are dropped whole.
    out.request = { ...(url === undefined ? {} : { url: stripQuery(url) }), ...(method === undefined ? {} : { method }) };
  }

  if (out.user?.id !== undefined) out.user = { id: out.user.id };
  else delete out.user;

  if (out.message !== undefined) out.message = scrubText(out.message);
  if (out.logentry?.message !== undefined) out.logentry = { ...out.logentry, message: scrubText(out.logentry.message) };

  if (out.exception?.values) {
    out.exception = {
      ...out.exception,
      values: out.exception.values.map((ex) => {
        const next = { ...ex };
        if (next.value !== undefined) next.value = scrubText(next.value);
        if (next.stacktrace?.frames) {
          // Source context lines and local variables can hold a credential; file, function and line stay.
          next.stacktrace = {
            ...next.stacktrace,
            frames: next.stacktrace.frames.map(({ vars: _vars, pre_context: _pre, context_line: _line, post_context: _post, ...frame }) => frame),
          };
        }
        return next;
      }),
    };
  }

  // Typed text (ui.input) never leaves the browser.
  if (out.breadcrumbs) out.breadcrumbs = out.breadcrumbs.filter((c) => c.category !== 'ui.input').map(scrubBreadcrumb);
  delete out.extra;

  return out;
}

function buildOptions(breadcrumbsIntegration: BreadcrumbsIntegration): Parameters<Init>[0] {
  const env = import.meta.env;
  return {
    dsn: env.VITE_SENTRY_DSN,
    environment: env.VITE_SENTRY_ENVIRONMENT || env.MODE,
    release: env.VITE_RELEASE || undefined,
    tracesSampleRate: 0,
    // v11 has no sendDefaultPii: `dataCollection` with every category off is the equivalent.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      stackFrameVariables: false,
      frameContextLines: 0,
    },
    // No replay integration is added. The defaults stay, so the GlobalHandlers integration reports
    // uncaught errors and unhandled rejections. Console and DOM-click breadcrumbs are dropped
    // In 11.26.0 console capture is the separate default `Console` integration (Breadcrumbs has no console
    // option); its crumbs carry `arguments` that the scrub does not touch.
    integrations: (defaults) => [
      ...defaults.filter((i) => i.name !== 'Breadcrumbs' && i.name !== 'Console'),
      breadcrumbsIntegration({ dom: false }),
    ],
    beforeSend: scrubWebEvent,
  };
}

// Only the named bindings are kept, never the namespace: a namespace object keeps the whole SDK
// (replay, feedback, ...) out of reach of tree-shaking.
let sdk: { captureException: CaptureException } | null = null;
let queue: Array<[unknown, { requestId?: string } | undefined]> | null = [];

function capture(Sentry: { captureException: CaptureException }, err: unknown, ctx?: { requestId?: string }): void {
  Sentry.captureException(err, ctx?.requestId ? { tags: { requestId: ctx.requestId } } : undefined);
}

/**
 * Loads and starts the SDK. Callers must not await it before rendering. Never throws: offline the
 * SDK chunk may not be cached, and then error tracking stays off.
 */
export async function initErrorTracking(): Promise<void> {
  // A build-time constant: with no DSN at build, Rollup drops the import and no SDK code ships.
  if (!import.meta.env.VITE_SENTRY_DSN) return;
  try {
    const { init, captureException, breadcrumbsIntegration } = await import('./sentrySdk');
    init(buildOptions(breadcrumbsIntegration));
    sdk = { captureException };
    for (const [err, ctx] of queue ?? []) capture(sdk, err, ctx);
  } catch {
    // SDK unavailable: reportError stays a no-op.
  } finally {
    queue = null;
  }
}

/** Reports a handled error. Queued until init finishes; dropped when there is no DSN or init failed. */
export function reportError(err: unknown, ctx?: { requestId?: string }): void {
  if (sdk) capture(sdk, err, ctx);
  else if (queue && import.meta.env.VITE_SENTRY_DSN) queue.push([err, ctx]);
}
