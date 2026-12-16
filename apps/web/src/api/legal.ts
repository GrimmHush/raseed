import { legalStatusSchema, type LegalStatus } from '@raseed/shared';
import type { FetchOptions } from './client';

type AuthedFetch = <T>(path: string, init?: RequestInit, options?: FetchOptions) => Promise<T>;

/** M17 (O2), M17c (C7): `GET /legal/status`. A body that does not parse is read as "nothing to show" (null). */
export async function legalStatusQuery(authedFetch: AuthedFetch): Promise<LegalStatus | null> {
  const parsed = legalStatusSchema.safeParse(await authedFetch<unknown>('/legal/status'));
  return parsed.success ? parsed.data : null;
}
