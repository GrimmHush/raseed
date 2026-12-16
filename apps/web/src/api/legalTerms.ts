import { termsCurrentMetaSchema, type TermsVersionMeta } from '@raseed/shared';
import { apiFetch } from './client';

/**
 * M17c (T1, C3): the latest published Terms version's label and dates, no token; null while none is (dormant). Fix
 * round 1 (M8): the light route, without the bodies, cacheable for 60 s: the signup form reads it on every visit.
 */
export async function fetchCurrentTerms(): Promise<TermsVersionMeta | null> {
  return termsCurrentMetaSchema.parse(await apiFetch<unknown>('/legal/terms/current/meta')).current;
}
