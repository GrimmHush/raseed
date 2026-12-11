import { useSyncExternalStore } from 'react';
import { ERROR_CODES, type PlatformAdmin, type PlatformLoginInput, type PlatformSession as PlatformSessionResult } from '@raseed/shared';
import { ApiError, apiFetch } from '../api/client';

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

/** Signing out, a 401, and a test reset are the same thing: forget the token. */
export function resetPlatformSession(): void {
  publish(null);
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

// TODO(M10 Task 8): /platform/auth/login now answers MFA_REQUIRED or MFA_ENROLL_REQUIRED with an mfaToken, and the
// full session comes from /platform/auth/mfa/verify or /enroll/confirm. Task 8 builds those screens.
export async function platformLogin(input: PlatformLoginInput): Promise<PlatformAdmin> {
  const result = await apiFetch<PlatformSessionResult>('/platform/auth/login', { method: 'POST', body: JSON.stringify(input) });
  setPlatformSession(result.accessToken, result.admin);
  return result.admin;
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
