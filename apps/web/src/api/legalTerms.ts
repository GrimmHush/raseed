import { termsCurrentSchema, type TermsVersion } from '@raseed/shared';
import { apiFetch } from './client';

/** M17c (T1, C3): the latest published Terms version, no token; null while none is (dormant). */
export async function fetchCurrentTerms(): Promise<TermsVersion | null> {
  return termsCurrentSchema.parse(await apiFetch<unknown>('/legal/terms/current')).current;
}
