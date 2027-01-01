import { useMemo, useRef } from 'react';
import type { ItemCodeSuggestion, ItemSameName } from '@raseed/shared';
import { useAuth } from '../auth/AuthProvider';
import { qs, type Fetcher } from './queries';

/**
 * The two questions only the item form asks (M37, D-235). Apart from `createApi`, which loads with the app's start and
 * has no room left in its budget.
 */
export function useItemChecks() {
  const { authedFetch } = useAuth();
  const latest = useRef<Fetcher>(authedFetch);
  latest.current = authedFetch;
  return useMemo(() => ({
    suggestCode: (categoryId: string) => latest.current<ItemCodeSuggestion>(`/catalog/items/code-suggestion${qs({ categoryId })}`),
    sameName: (query: { nameEn: string; nameAr: string; excludeId: string | undefined }) => latest.current<ItemSameName>(`/catalog/items/same-name${qs({ ...query })}`),
  }), []);
}
