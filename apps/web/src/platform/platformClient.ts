import { useSyncExternalStore } from 'react';
import {
  ERROR_CODES,
  type PlatformAdmin,
  type PlatformLoginInput,
  type PlatformLoginResult,
  type PlatformMfaEnrollConfirmResult,
  type PlatformMfaEnrollStartResult,
  type PlatformMfaVerifyResult,
} from '@raseed/shared';
import { ApiError, apiFetch, clearRecentRequestIds } from '../api/client';

/**
 * D-053, D-054, Ruling M6-g: the platform admin's session lives in this module's memory and nowhere else:
 * not localStorage, not sessionStorage, not a cookie. A reload means signing in again. The token is one
 * hour, has no refresh, and is its own realm: it is never sent to a tenant route.
 */
interface PlatformSession {
  token: string;
  admin: PlatformAdmin;
}

let session: PlatformSession | null = null;
const listeners = new Set<() => void>();

function publish(next: PlatformSession | null): void {
  session = next;
  for (const listener of [...listeners]) listener();
}

export function setPlatformSession(token: string, admin: PlatformAdmin): void {
  publish({ token, admin });
}

/** A 401 and a test reset forget the token; the console's Sign out is `signOutPlatform`, which also clears the request ids. */
export function resetPlatformSession(): void {
  publish(null);
}

/**
 * The console's Sign out (final review Minor 4, D-167): a deliberate sign-out, so the request ids a problem report would
 * quote go too, as the tenant sign-out's do. A 401 (`platformFetch`) only forgets the token and keeps them.
 */
export function signOutPlatform(): void {
  clearRecentRequestIds();
  resetPlatformSession();
}

export function getPlatformToken(): string | null {
  return session?.token ?? null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The signed-in admin, or null. Re-renders on sign-in and on sign-out (a 401 included). */
export function usePlatformAdmin(): PlatformAdmin | null {
  return useSyncExternalStore(subscribe, () => session, () => null)?.admin ?? null;
}

const post = <T>(path: string, body: unknown) => apiFetch<T>(path, { method: 'POST', body: JSON.stringify(body) });

/**
 * M10 gap 7: the password step. It never returns a session, only a five-minute `mfaToken` for the second
 * step: `MFA_REQUIRED` (verify a code) or `MFA_ENROLL_REQUIRED` (set up an authenticator first, Ruling M10-b).
 * The mfaToken, like the secret and the recovery codes below, is held in the sign-in screen's state only.
 */
export function platformLogin(input: PlatformLoginInput): Promise<PlatformLoginResult> {
  return post<PlatformLoginResult>('/platform/auth/login', input);
}

/** A new authenticator secret for an admin who has none: the QR's `otpauthUri` and the base32 `secret`. */
export function platformEnrollStart(mfaToken: string): Promise<PlatformMfaEnrollStartResult> {
  return post<PlatformMfaEnrollStartResult>('/platform/auth/mfa/enroll/start', { mfaToken });
}

/**
 * The first code from the authenticator. The answer holds the session AND the 10 recovery codes; the session is
 * NOT published here, because the codes must be shown (once) before the console opens. The screen calls
 * `setPlatformSession` when the admin says they are saved.
 */
export function platformEnrollConfirm(mfaToken: string, code: string): Promise<PlatformMfaEnrollConfirmResult> {
  return post<PlatformMfaEnrollConfirmResult>('/platform/auth/mfa/enroll/confirm', { mfaToken, code });
}

/**
 * The second step for an enrolled admin: exactly one of a code and a recovery code. The caller publishes the
 * session (setPlatformSession), so a recovery-code sign-in can first say how many codes are left.
 */
export function platformVerify(
  input: { mfaToken: string } & ({ code: string } | { recoveryCode: string }),
): Promise<PlatformMfaVerifyResult> {
  return post<PlatformMfaVerifyResult>('/platform/auth/mfa/verify', input);
}

/**
 * A call to a /platform route with the in-memory token. A 401 (expired, revoked, or no token) clears the
 * session, which sends every screen back to /platform/login; the error is still thrown so the caller stops.
 */
export async function platformFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getPlatformToken();
  if (!token) throw new ApiError(ERROR_CODES.UNAUTHENTICATED, 401);
  try {
    return await apiFetch<T>(path, init, token);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) resetPlatformSession();
    throw error;
  }
}

export const platformPost = <T>(path: string, body?: unknown) =>
  platformFetch<T>(path, { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export const platformPut = <T>(path: string, body: unknown) => platformFetch<T>(path, { method: 'PUT', body: JSON.stringify(body) });
