import { useMemo, useRef } from 'react';
import type { ItemCodeSuggestion, ItemSameName } from '@raseed/shared';
import { useAuth } from '../auth/AuthProvider';
import { qs, type CompanySettings, type Fetcher } from './queries';

/**
 * What only the item form asks or sets (M37, D-235). Apart from `createApi`, which loads with the app's start and
 * has no room left in its budget.
 */
export function useItemChecks() {
  const { authedFetch } = useAuth();
  const latest = useRef<Fetcher>(authedFetch);
  latest.current = authedFetch;
  return useMemo(() => ({
    suggestCode: (categoryId: string) => latest.current<ItemCodeSuggestion>(`/catalog/items/code-suggestion${qs({ categoryId })}`),
    setAutoCodes: (on: boolean) => latest.current<CompanySettings>('/company/item-codes', { method: 'PATCH', body: JSON.stringify({ autoItemCodes: on }) }),
    sameName: (query: { nameEn: string; nameAr: string; excludeId: string | undefined }) => latest.current<ItemSameName>(`/catalog/items/same-name${qs({ ...query })}`),
  }), []);
}
