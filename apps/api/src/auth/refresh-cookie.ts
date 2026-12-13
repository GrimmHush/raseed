import type { CookieOptions, Request, Response } from 'express';
import type { Env } from '../config/env';

/**
 * The refresh cookie (D-006, amended by D-108 under Ruling M14-e).
 *
 * Wherever the cookie is `Secure` it is named with the `__Host-` prefix: the browser then refuses it unless it is
 * Secure, has `Path=/` and no `Domain`, so a sibling subdomain or a plain-http response cannot plant or overwrite
 * it. Where it is not Secure (dev and test over http) it keeps the plain name: a `__Host-` cookie without Secure
 * is silently dropped.
 */
export const REFRESH_COOKIE = '__Host-raseed_refresh';
/** The name before M14, and the name wherever the cookie is not Secure. */
export const LEGACY_REFRESH_COOKIE = 'raseed_rt';
/** Must be '/' (D-006, and `__Host-` requires it); shared so set and clear cannot drift. */
export const REFRESH_COOKIE_PATH = '/';

/** The one condition for Secure, and so for the `__Host-` name (Ruling M14-e: not a separate test). */
export function refreshCookieIsSecure(env: Pick<Env, 'NODE_ENV'>): boolean {
  return env.NODE_ENV === 'production';
}

function attributes(secure: boolean): CookieOptions {
  return {
    httpOnly: true,
    // CSRF: SameSite=Lax is the first CSRF control for /auth/refresh (docs/DECISIONS.md D-006); the Sec-Fetch-Site /
    // Origin check (D-108, assertSameOriginRequest) is the second. Changing this to 'none', or adding any cross-site
    // non-GET flow, requires a CSRF token in the same change.
    // Lax, not Strict: the PWA is navigated to from the installed icon and a Strict cookie is withheld on that
    // first cross-site navigation.
    sameSite: 'lax',
    secure,
    // Path is '/', not '/auth': the browser requests /api/auth/refresh (the proxy strips /api only on the outbound
    // hop), so a '/auth' cookie never matches under RFC 6265 and is never sent. See D-006. Setting and clearing
    // must use the same path or logout will not clear it. No `domain`, ever: `__Host-` forbids it.
    path: REFRESH_COOKIE_PATH,
  };
}

/**
 * Sets the refresh cookie. Where it is Secure, BOTH names are written with the same value (Ruling M14-e), so a
 * rollback to an API that reads only `raseed_rt` signs nobody out.
 */
export function setRefreshCookies(res: Response, token: string, env: Pick<Env, 'NODE_ENV' | 'JWT_REFRESH_TTL'>): void {
  const secure = refreshCookieIsSecure(env);
  const options = { ...attributes(secure), maxAge: env.JWT_REFRESH_TTL * 1000 };
  if (secure) res.cookie(REFRESH_COOKIE, token, options);
  // TODO(2027-01-13, D-108): write the legacy name only where the cookie is not Secure (`else` above); every
  // cookie issued before M14 has expired by then (30-day JWT_REFRESH_TTL).
  res.cookie(LEGACY_REFRESH_COOKIE, token, options);
}

/**
 * Clears both names. The `__Host-` deletion is always sent with Secure and Path=/: a browser ignores a `__Host-`
 * Set-Cookie without them, deletions included, so logout would otherwise leave it in place.
 */
export function clearRefreshCookies(res: Response, env: Pick<Env, 'NODE_ENV'>): void {
  res.clearCookie(REFRESH_COOKIE, attributes(true));
  res.clearCookie(LEGACY_REFRESH_COOKIE, attributes(refreshCookieIsSecure(env)));
}

/**
 * The refresh token from either name, the `__Host-` one first: a plain-named cookie can be planted by a sibling
 * subdomain, a `__Host-` one cannot, so where both are present the one that cannot be planted wins.
 */
export function readRefreshCookie(req: Request): string | undefined {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  for (const name of [REFRESH_COOKIE, LEGACY_REFRESH_COOKIE]) {
    // TODO(2027-01-13, D-108): read only the name refreshCookieIsSecure picks.
    const value = cookies?.[name];
    if (typeof value === 'string') return value;
  }
  return undefined;
}
