import { ERROR_CODES } from '@raseed/shared';

// Always the page's own origin. There is deliberately no VITE_API_URL: Vite reads
// .env from apps/web (not the repo root), so it never took effect, and a
// cross-origin base would break the refresh cookie (DECISIONS D-006). Production
// must reverse-proxy the API at /api on the web origin.
const BASE = '/api';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly details?: Record<string, unknown>,
  ) {
    // The message is for developers only. User-facing text comes from
    // errors.json keyed on `code` (HANDOVER section 12).
    super(`${code} (${status})`);
    this.name = 'ApiError';
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}, accessToken?: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      ...init,
      // Needed for the httpOnly refresh cookie on /auth routes.
      credentials: 'include',
      headers: {
        'content-type': 'application/json',
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
  } catch {
    // Offline or DNS failure. A distinct code so the UI can say "no
    // connection" rather than "something went wrong".
    throw new ApiError('NETWORK', 0);
  }

  if (!response.ok) {
    let body: { code?: string; details?: Record<string, unknown> } = {};
    try {
      body = (await response.json()) as typeof body;
    } catch {
      // A proxy error page is not JSON.
    }
    throw new ApiError(body.code ?? ERROR_CODES.INTERNAL, response.status, body.details);
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
