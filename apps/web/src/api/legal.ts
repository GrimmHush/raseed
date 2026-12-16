import { legalStatusSchema, type LegalStatus, type TermsAcceptanceInput } from '@raseed/shared';
import type { FetchOptions } from './client';

type AuthedFetch = <T>(path: string, init?: RequestInit, options?: FetchOptions) => Promise<T>;

/** M17 (O2): `GET /legal/status`. A body that does not parse is read as "nothing to show" (null). */
export async function legalStatusQuery(authedFetch: AuthedFetch): Promise<LegalStatus | null> {
  const parsed = legalStatusSchema.safeParse(await authedFetch<unknown>('/legal/status'));
  return parsed.success ? parsed.data : null;
}

/** M17 (O2): `POST /company/terms-acceptance` (MANAGEMENT). Answers the fresh status. */
export async function acceptTermsMutation(authedFetch: AuthedFetch, input: TermsAcceptanceInput): Promise<LegalStatus | null> {
  const parsed = legalStatusSchema.safeParse(
    await authedFetch<unknown>('/company/terms-acceptance', { method: 'POST', body: JSON.stringify(input) }),
  );
  return parsed.success ? parsed.data : null;
}
