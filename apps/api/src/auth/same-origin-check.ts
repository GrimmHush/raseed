import { HttpStatus } from '@nestjs/common';
import type { Request } from 'express';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../common/errors/domain.exception';

/** A URL's origin, normalised (lower case, default port dropped); null when it is not one. */
function originOf(value: string): string | null {
  try {
    const origin = new URL(value).origin;
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

/**
 * The origin this request was addressed to: the scheme and host the client used. Behind a trusted proxy
 * (`trust proxy`, TRUST_PROXY hops, D-007) both come from the forwarded headers, as Express's own
 * `req.protocol` and `req.hostname` do; `req.hostname` drops the port, so the host is read here the same way
 * with the port kept. An untrusted peer's `X-Forwarded-Host` is ignored.
 */
export function requestOrigin(req: Request): string | null {
  const trust = req.app.get('trust proxy fn') as ((addr: string | undefined, hop: number) => boolean) | undefined;
  let host = req.get('x-forwarded-host');
  if (host === undefined || trust?.(req.socket.remoteAddress, 0) !== true) host = req.get('host');
  else host = host.split(',')[0]!.trim();
  if (host === undefined || host === '') return null;
  return originOf(`${req.protocol}://${host}`);
}

/**
 * D-108 (Ruling M14-f): the second CSRF control on the cookie routes, POST /auth/refresh and POST /auth/logout,
 * after SameSite=Lax (D-006).
 *
 * - `Sec-Fetch-Site` present: decisive. `same-origin` and `none` (typed in, a bookmark) pass; anything else
 *   (`same-site`, `cross-site`, an unknown value) is refused.
 * - Absent (Safari before 16.4 is inside the browser floor): an `Origin`, if sent, must be the request's own
 *   origin (the web reaches the API same-origin through /api, and production's CORS_ORIGINS may not list it) or
 *   one in CORS_ORIGINS.
 * - Neither header: passes, so stale clients, curl and server-side callers keep working; a browser that sends
 *   neither is protected by SameSite only.
 *
 * Refused with 403 CSRF_REJECTED, not 401, so the web client does not read it as a refused session and sign out.
 * The browser sets both headers whatever the bundle, so no client change is needed (no custom header).
 */
export function assertSameOriginRequest(req: Request, corsOrigins: readonly string[]): void {
  const site = req.get('sec-fetch-site');
  if (site !== undefined) {
    if (site === 'same-origin' || site === 'none') return;
    throw csrfRejected();
  }
  const origin = req.get('origin');
  if (origin === undefined) return;
  const claimed = originOf(origin);
  if (claimed !== null && (claimed === requestOrigin(req) || corsOrigins.some((o) => originOf(o) === claimed))) return;
  throw csrfRejected();
}

function csrfRejected(): DomainException {
  return new DomainException(ERROR_CODES.CSRF_REJECTED, HttpStatus.FORBIDDEN);
}
