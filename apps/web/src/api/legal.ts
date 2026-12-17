import { legalStatusSchema, type LegalStatus } from '@raseed/shared';
import type { FetchOptions } from './client';

type AuthedFetch = <T>(path: string, init?: RequestInit, options?: FetchOptions) => Promise<T>;

/** M17 (O2), M17c (C7): `GET /legal/status`. A body that does not parse is read as "nothing to show" (null). */
export async function legalStatusQuery(authedFetch: AuthedFetch): Promise<LegalStatus | null> {
  const parsed = legalStatusSchema.safeParse(await authedFetch<unknown>('/legal/status'));
  return parsed.success ? parsed.data : null;
}

/** M17c Task 3 (T3, C6): the terms banner was shown (`seen`) or dismissed (`dismiss`); the server takes the current version. */
export async function postTermsBanner(authedFetch: AuthedFetch, kind: 'seen' | 'dismiss'): Promise<void> {
  await authedFetch<void>(`/legal/banner-${kind}`, { method: 'POST' });
}
