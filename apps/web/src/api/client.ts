import { CLIENT_LEVEL, ERROR_CODES, MIN_CLIENT_HEADER } from '@raseed/shared';
import { markEngaged } from '../pwa/installStore';
import { requireUpdate } from '../pwa/updateStore';
import { reportError } from '../observability/sentry';

// Always the page's own origin. There is deliberately no VITE_API_URL: Vite reads
// .env from apps/web (not the repo root), so it never took effect, and a
// cross-origin base would break the refresh cookie (DECISIONS D-006). Production
// must reverse-proxy the API at /api on the web origin.
const BASE = '/api';

/** The code of a request that never reached the server (offline, DNS). Not an API code: client-side only. */
export const NETWORK_ERROR = 'NETWORK';

/**
 * Client-side only, status 401: a call made for one user found the session now belongs to another
 * (a refresh or reconnect adopted a sign-in made in another tab). Nothing was sent (D-046).
 */
export const USER_CHANGED = 'USER_CHANGED';

/**
 * A proxy (Caddy, Railway) answering 502/503/504 for an API that is not there: the same doubt as NETWORK, never an
 * answer from the API itself (M13-h fix round 1, T5-b; final review I3).
 */
export function isGatewayError(error: unknown): boolean {
  return error instanceof ApiError && [502, 503, 504].includes(error.status);
}

/** What `authedFetch` can be told beyond the request itself. */
export interface FetchOptions {
  /**
   * The user the call is made for. If the session (as held, or after a refresh or reconnect) is
   * another user's, the call is refused with USER_CHANGED before anything is sent.
   */
  expectUserId?: string;
}

/**
 * Runs `request` with an AbortSignal that fires after `ms`, and clears the timer once the request
 * settles. Built on setTimeout rather than `AbortSignal.timeout`, which not every supported browser
 * has (and which no test clock can drive). An aborted fetch surfaces as NETWORK.
 */
export async function withTimeout<T>(ms: number, request: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await request(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/** D-046: a sync or refresh call that hangs on a half-open site connection is given up after this. */
export const REQUEST_TIMEOUT_MS = 60_000;

type ReadOnlyListener = () => void;
const readOnlyListeners = new Set<ReadOnlyListener>();

/**
 * D-054: called whenever any API answer is SUBSCRIPTION_READ_ONLY, so the subscription state (the banner,
 * every disabled control) is read again from /me. Returns the unsubscribe.
 */
export function onSubscriptionReadOnly(listener: ReadOnlyListener): () => void {
  readOnlyListeners.add(listener);
  return () => { readOnlyListeners.delete(listener); };
}

export function notifySubscriptionReadOnly(): void {
  for (const listener of [...readOnlyListeners]) listener();
}

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly details?: Record<string, unknown>,
    /**
     * M15 (C9, D-127): the id the API gave the request (the error body's `requestId`, else the `x-request-id` header),
     * so a user can quote it and support can find the server log. Absent for a client-side error (NETWORK, ...).
     */
    readonly requestId?: string,
  ) {
    // The message is for developers only. User-facing text comes from
    // errors.json keyed on `code` (HANDOVER section 12).
    super(`${code} (${status})`);
    this.name = 'ApiError';
  }
}

/** A file the server sent as an attachment (report PDF and Excel, the item card PDF). */
export interface DownloadedFile {
  blob: Blob;
  /** The server's name for it, from Content-Disposition. */
  filename: string;
}

/** `filename*=UTF-8''...` first, then `filename="..."`; null when the header names none. */
export function filenameFrom(disposition: string | null): string | null {
  if (!disposition) return null;
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      // Fall through to the plain form.
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition);
  return plain?.[1]?.trim() ?? null;
}

let updateRequired = false;

/** Final review M7: the latch lasts one page load; a test is one page load. Never called by the app. */
export function resetClientLevelForTests(): void {
  updateRequired = false;
}

/** M13-e, advisory: a server asking for a newer client than this one prompts an update, once. Never refuses a request. */
function checkClientLevel(response: Response): void {
  if (updateRequired) return;
  const min = Number(response.headers.get(MIN_CLIENT_HEADER));
  if (Number.isFinite(min) && min > CLIENT_LEVEL) {
    updateRequired = true;
    requireUpdate();
  }
}

/**
 * M13-g (ruling T8-b): any successful write is the engagement the install prompt waits for. Session endpoints are
 * not a save, nor is the sync, which marks it only when it applied something (OfflineProvider), nor the platform realm.
 * Final review M4: nor a preference (switching language) or resending the verification email: neither is work saved.
 * M14 (D-110): nor the user's own two-step sign-in settings (`/me/mfa/...`).
 * M17c Task 3: nor the terms banner's impression or dismissal (`/legal/banner-seen`, `/legal/banner-dismiss`).
 */
const NOT_A_SAVE = /^\/((auth|sync|platform)(\/|$)|me\/(locale|verification-email|mfa\/[a-z/-]+)$|legal\/banner-(seen|dismiss)$)/;
function noteSave(path: string, method: string | undefined): void {
  if (!/^(POST|PUT|PATCH|DELETE)$/i.test(method ?? 'GET') || NOT_A_SAVE.test(path)) return;
  markEngaged();
}

/** How many request ids "Report a problem" carries (M18 Task 10, D-167). */
export const RECENT_REQUEST_IDS = 5;
/** The API's request id is a UUID (`request-id.middleware.ts` `assignRequestId`); anything else is never kept. */
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let recentIds: readonly string[] = [];

/**
 * M18 Task 10 (D-167): the ids of the last few API answers, newest first, for "Report a problem" to quote so support can
 * find the server log. Every answer counts, success or error. A deliberate sign-out, the platform console's Sign out and
 * a tenant session accepted for another user clear them (clearRecentRequestIds); a session the server ended (a 401)
 * keeps them, because that 401 is often the one worth quoting. Ids only, never a path, body or header.
 */
export function recentRequestIds(): readonly string[] {
  return recentIds;
}

/**
 * M18 T10 review M1 and final review Minor 4: called by a deliberate sign-out (AuthProvider `logout`), by AuthProvider
 * `acceptAs` when another user's session is accepted, and by `signOutPlatform`, so the next user's report starts empty.
 */
export function clearRecentRequestIds(): void {
  recentIds = [];
}

function noteRequestId(id: string | null | undefined): void {
  if (!id || !REQUEST_ID.test(id)) return;
  recentIds = Object.freeze([id, ...recentIds.filter((kept) => kept !== id)].slice(0, RECENT_REQUEST_IDS));
}

export async function apiFetch<T>(path: string, init: RequestInit = {}, accessToken?: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      ...init,
      // Needed for the httpOnly refresh cookie on /auth routes.
      credentials: 'include',
      headers: {
        // A FormData body (the import upload) must carry the browser's own multipart content-type,
        // boundary included; any value set here would replace it and the server could not split the parts.
        ...(init.body instanceof FormData ? {} : { 'content-type': 'application/json' }),
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
  } catch {
    // Offline or DNS failure. A distinct code so the UI can say "no
    // connection" rather than "something went wrong".
    throw new ApiError(NETWORK_ERROR, 0);
  }

  checkClientLevel(response);
  noteRequestId(response.headers.get('x-request-id'));

  if (response.ok) noteSave(path, init.method);

  if (!response.ok) {
    let body: { code?: string; details?: Record<string, unknown>; requestId?: unknown } = {};
    try {
      body = (await response.json()) as typeof body;
    } catch {
      // A proxy error page is not JSON.
    }
    const code = body.code ?? ERROR_CODES.INTERNAL;
    if (code === ERROR_CODES.SUBSCRIPTION_READ_ONLY) notifySubscriptionReadOnly();
    const requestId = typeof body.requestId === 'string' && body.requestId !== '' ? body.requestId : (response.headers.get('x-request-id') ?? undefined);
    // The body's id is the one the user is shown; it leads the list even when the header named another.
    noteRequestId(requestId);
    const error = new ApiError(code, response.status, body.details, requestId);
    // M15 (C9): an unexpected server failure is reported once, here, tagged with its request id so the web event and the
    // API's own report meet. A gateway 502/503/504 is not: it is the same doubt as being offline (isGatewayError).
    if (code === ERROR_CODES.INTERNAL && !isGatewayError(error)) reportError(error, requestId ? { requestId } : undefined);
    throw error;
  }

  if (response.status === 204) return undefined as T;
  // A server attachment is a file, not JSON: the caller asked for a download.
  const disposition = response.headers.get('content-disposition');
  if (disposition && /^\s*attachment/i.test(disposition)) {
    return { blob: await response.blob(), filename: filenameFrom(disposition) ?? 'download' } as T;
  }
  return (await response.json()) as T;
}
