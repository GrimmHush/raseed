import { termsCurrentMetaSchema, termsVersionListSchema, termsVersionSchema, type TermsVersion, type TermsVersionMeta } from '@raseed/shared';
import { apiFetch } from './client';

/**
 * M17c (T1, C3): the latest published Terms version's label and dates, no token; null while none is (dormant). Fix
 * round 1 (M8): the light route, without the bodies, cacheable for 60 s: the signup form reads it on every visit.
 * `fresh` (Task 3) skips the browser's cached copy: signup asks again after the server refused a stale version.
 */
export async function fetchCurrentTerms(options: { fresh?: boolean } = {}): Promise<TermsVersionMeta | null> {
  const init: RequestInit = options.fresh ? { cache: 'reload' } : {};
  return termsCurrentMetaSchema.parse(await apiFetch<unknown>('/legal/terms/current/meta', init)).current;
}

/** M17c Task 3: every published version's label and dates, newest first (`GET /legal/terms`), for the public page. */
export async function fetchTermsList(): Promise<TermsVersionMeta[]> {
  return termsVersionListSchema.parse(await apiFetch<unknown>('/legal/terms')).versions;
}

/** M17c Task 3: one version with its summaries and bodies (`GET /legal/terms/:version`); 404 NOT_FOUND for an unknown label. */
export async function fetchTermsVersion(version: string): Promise<TermsVersion> {
  return termsVersionSchema.parse(await apiFetch<unknown>(`/legal/terms/${encodeURIComponent(version)}`));
}
