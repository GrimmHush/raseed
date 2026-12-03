import { useCallback, useEffect, useRef, useState } from 'react';
import type { CustomFieldEntityValue, FieldDefinitionDto } from '@raseed/shared';
import { ApiError, NETWORK_ERROR } from '../api/client';
import type { Item, Project, ReturnableIssue, TransferView } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { useOffline } from './OfflineProvider';
import { onOutboxChange } from './outbox';
import { readReference, type CachedReference } from './reference';

/**
 * The entry screens' reads of the reference cache (D-045, D-046). In offline mode they read only the
 * cache; online they read the server as before and fall back to the cache when the request fails with
 * NETWORK. With no cache, the original failure stands.
 */

export const isNetworkFailure = (error: unknown): boolean => error instanceof ApiError && error.code === NETWORK_ERROR;

/**
 * True when the screens should work from the cache and queue: the app is in offline mode, or (inside
 * the OfflineProvider) the device reports no connection.
 */
export function useWorkOffline(): boolean {
  const { offline } = useAuth();
  const ctx = useOffline();
  return offline || (ctx !== null && !ctx.online);
}

/**
 * Offline: the cached value, or a NETWORK failure when the cache does not hold it. Online: the server's
 * answer; on NETWORK, the cached value if there is one, else that failure.
 */
export async function readWithCache<T>(
  userId: string | undefined,
  offline: boolean,
  fetchOnline: () => Promise<T>,
  pick: (reference: CachedReference) => T | null | undefined,
): Promise<T> {
  const fromCache = async (): Promise<T | null> => {
    if (!userId) return null;
    const reference = await readReference(userId);
    const value = reference ? pick(reference) : null;
    return value === undefined ? null : value;
  };
  if (offline) {
    const value = await fromCache();
    if (value === null) throw new ApiError(NETWORK_ERROR, 0);
    return value;
  }
  try {
    return await fetchOnline();
  } catch (failure) {
    if (!isNetworkFailure(failure)) throw failure;
    const value = await fromCache();
    if (value === null) throw failure;
    return value;
  }
}

/**
 * `readWithCache` bound to the signed-in user and the offline state. `read` changes only when the offline state
 * does (or, offline, when the user does), so an effect that depends on it re-reads on going offline or back, but not
 * when a session merely arrives online: online the user only matters for a NETWORK fallback.
 */
export function useCacheRead(): {
  offline: boolean;
  read: <T>(fetchOnline: () => Promise<T>, pick: (reference: CachedReference) => T | null | undefined) => Promise<T>;
} {
  const userId = useAuth().session?.user.id;
  const offline = useWorkOffline();
  const current = useRef(userId);
  current.current = userId;
  const offlineUser = offline ? userId : null;
  const read = useCallback(
    <T,>(fetchOnline: () => Promise<T>, pick: (reference: CachedReference) => T | null | undefined) =>
      readWithCache(offlineUser ?? current.current, offline, fetchOnline, pick),
    [offline, offlineUser],
  );
  return { offline, read };
}

/** The signed-in user's cache, re-read when the outbox changes (a sync may have refreshed it). undefined while it loads. */
export function useCachedReference(): CachedReference | null | undefined {
  const userId = useAuth().session?.user.id;
  const [reference, setReference] = useState<CachedReference | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const read = () => {
      if (!userId) {
        setReference(null);
        return;
      }
      void readReference(userId).then((value) => { if (live) setReference(value); });
    };
    read();
    const off = onOutboxChange(read);
    return () => { live = false; off(); };
  }, [userId]);
  return reference;
}

// ---- cached shapes as the screens' types ------------------------------------------------------

type CachedItem = CachedReference['data']['items'][number];
type CachedProject = CachedReference['data']['projects'][number];

/**
 * A cached item as the screens' `Item`. The snapshot carries ACTIVE items only, and only what entry
 * needs; the fields it leaves out are not read by the entry screens.
 */
export function itemFromCache(item: CachedItem): Item {
  return {
    id: item.id, code: item.code, nameEn: item.nameEn, nameAr: item.nameAr, unit: item.unit, tracksExpiry: item.tracksExpiry,
    customFields: item.customFields, active: true,
    categoryId: '', minQty: null, dimensions: null, pcsPerBox: null, m2PerBox: null, imageUrl: null, notes: null, createdAt: '', updatedAt: '',
  };
}

export function projectFromCache(project: CachedProject): Project {
  return {
    id: project.id, name: project.name, status: project.status,
    storekeeperCanEnterPrices: project.storekeeperCanEnterPrices, requireApprovalOverPlan: project.requireApprovalOverPlan,
    extraSeats: 0, createdAt: '', updatedAt: '',
  };
}

export function definitionsFromCache(reference: CachedReference, entity: CustomFieldEntityValue): FieldDefinitionDto[] {
  return reference.data.customFields.filter((d) => d.entity === entity);
}

export function returnableFromCache(reference: CachedReference, projectId: string, itemId: string): ReturnableIssue[] {
  return reference.data.returnableIssues
    .filter((r) => r.projectId === projectId && r.itemId === itemId)
    .map(({ projectId: _p, itemId: _i, ...issue }) => issue);
}

export function transferFromCache(reference: CachedReference, id: string): TransferView | null {
  return (reference.data.incomingTransfers.find((t) => t.id === id) as TransferView | undefined) ?? null;
}
