import type { Breadcrumb, ErrorEvent, EventHint } from '@sentry/node';

/**
 * What may leave the process for Sentry (M9, checklist 16). The allowed ids are request id, companyId,
 * userId, route, method and status; never a body, cookie, query string, header value, email or token.
 * `beforeSend` runs this last, on the SDK's real event, so it also catches anything an integration adds.
 */

/** The only request header kept. Everything else (authorization, cookie, user-agent, x-device-id, ...) is dropped (M16-i: a user-agent is device data). */
const KEPT_HEADERS: ReadonlySet<string> = new Set(['x-request-id']);

/** `scheme://userinfo@host` -> `scheme://[redacted]@host`. Greedy to the LAST `@` of the authority, so a password containing `@` goes too. */
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/]+@/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;

/** Free text (an exception message, a breadcrumb message) with credentials, emails and bearer tokens replaced. */
export function scrubText(text: string): string {
  return text
    .replace(URL_CREDENTIALS, '$1[redacted]@')
    .replace(BEARER, 'Bearer [redacted]')
    .replace(EMAIL, '[email]');
}

function stripQuery(url: string): string {
  return url.split(/[?#]/)[0] ?? url;
}

function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb {
  const out: Breadcrumb = { ...crumb };
  if (typeof out.message === 'string') out.message = scrubText(out.message);
  if (out.data) {
    const data: Record<string, unknown> = { ...out.data };
    // A query string may carry an email or a token: keep the URL, drop what follows `?`.
    if (typeof data.url === 'string') data.url = stripQuery(data.url);
    delete data['http.query'];
    delete data['http.fragment'];
    for (const [key, value] of Object.entries(data)) if (typeof value === 'string' && key !== 'url') data[key] = scrubText(value);
    out.data = data;
  }
  return out;
}

const PRISMA_CLIENT_ERROR = /^PrismaClient\w*Error$/;

/**
 * An exception value of a `PrismaClient*Error`. Its message prints the whole call with the argument
 * values (names, phones), which scrubText cannot recognise. The exception filter already reduces these
 * with toSafeError, but Sentry's global handlers (an unhandled rejection, an uncaught exception) report the
 * raw error and bypass the filter, so the value is cut here too: the type name, plus the code when the
 * original exception carries one. A value already in toSafeError's shape (`<type>[ code=..][ target=..]`)
 * is kept, so the filter path loses nothing.
 */
function prismaValue(type: string, value: string, original: unknown): string {
  const safeShape = new RegExp(`^${type}(?: code=[A-Za-z0-9_]+)?(?: target=[\\w,.]+)?$`);
  if (safeShape.test(value)) return value;
  const code = typeof original === 'object' && original !== null ? (original as { code?: unknown }).code : undefined;
  return typeof code === 'string' && /^[A-Za-z0-9_]+$/.test(code) ? `${type} code=${code}` : type;
}

export function scrubEvent(event: ErrorEvent, hint?: EventHint): ErrorEvent | null {
  const out: ErrorEvent = { ...event };

  if (out.request) {
    const { url, headers, method } = out.request;
    const kept: Record<string, string> = {};
    for (const [name, value] of Object.entries(headers ?? {})) {
      if (KEPT_HEADERS.has(name.toLowerCase())) kept[name] = value;
    }
    out.request = {
      ...(url === undefined ? {} : { url: stripQuery(url) }),
      ...(method === undefined ? {} : { method }),
      ...(Object.keys(kept).length > 0 ? { headers: kept } : {}),
    };
  }

  // Id only: email, username and IP address are personal data.
  if (out.user?.id !== undefined) out.user = { id: out.user.id };
  else delete out.user;

  if (out.message !== undefined) out.message = scrubText(out.message);
  if (out.logentry?.message !== undefined) out.logentry = { ...out.logentry, message: scrubText(out.logentry.message) };

  if (out.exception?.values) {
    out.exception = {
      ...out.exception,
      values: out.exception.values.map((ex) => {
        const next = { ...ex };
        if (next.value !== undefined) {
          next.value =
            typeof next.type === 'string' && PRISMA_CLIENT_ERROR.test(next.type)
              ? prismaValue(next.type, next.value, hint?.originalException)
              : scrubText(next.value);
        }
        if (next.stacktrace?.frames) {
          // `vars` are local variable values and the context lines are source text: either can hold a
          // credential (the real SDK event carried the throwing line verbatim). File, function and line stay.
          next.stacktrace = {
            ...next.stacktrace,
            frames: next.stacktrace.frames.map(({ vars: _vars, pre_context: _pre, context_line: _line, post_context: _post, ...frame }) => frame),
          };
        }
        return next;
      }),
    };
  }

  if (out.breadcrumbs) out.breadcrumbs = out.breadcrumbs.map(scrubBreadcrumb);
  delete out.extra;

  return out;
}
