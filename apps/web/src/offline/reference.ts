import { dec, type SyncReference } from '@raseed/shared';
import { db } from './db';
import { queueLocalWrite, readSnapshot } from './session';

/**
 * The offline reference cache (D-045, D-046): one row holding the whole `GET /sync/reference`
 * snapshot, tagged with the user it was read for. Each refresh replaces it whole.
 */
const ROW = 'snapshot';

/** B8: a cache older than this cannot refuse an entry, only warn about it. */
export const REFERENCE_STALE_MS = 60 * 60 * 1000;

export interface CachedReference {
  userId: string;
  /** The server instant the snapshot was read at (`data.asOf`), copied for quick reads. */
  asOf: string;
  data: SyncReference;
}

/**
 * Fetches the snapshot and replaces the cache with it, atomically.
 *
 * The response is not parsed with the strict shared schema at run time: an app shell older than the
 * server would then refuse a snapshot that only gained a field. The write goes through the local
 * write chain and re-checks, just before the put, that this device's snapshot still names `userId`.
 * A refresh that comes back after a sign-out (or a switch of user) therefore writes nothing.
 *
 * Throws what the fetch throws; the caller decides whether a failure matters.
 */
export async function refreshReference(fetchReference: () => Promise<SyncReference>, userId: string): Promise<boolean> {
  const data = await fetchReference();
  if (!data || typeof data.asOf !== 'string') return false;
  let written = false;
  await queueLocalWrite(async () => {
    const snapshot = await readSnapshot();
    if (snapshot?.user.id !== userId) return;
    await db.transaction('rw', db.reference, async () => {
      await db.reference.clear();
      const value: CachedReference = { userId, asOf: data.asOf, data };
      await db.reference.put({ key: ROW, value });
    });
    written = true;
  });
  return written;
}

/** The cache, if it was read for `userId`. Another user's cache (a race with a sign-out) is not theirs. */
export async function readReference(userId: string): Promise<CachedReference | null> {
  try {
    const row = await db.reference.get(ROW);
    const value = row?.value as CachedReference | undefined;
    return value && value.userId === userId ? value : null;
  } catch {
    return null;
  }
}

/** True when the cache is missing or older than one hour (B8). */
export function isReferenceStale(reference: CachedReference | null, now: number = Date.now()): boolean {
  if (!reference) return true;
  const asOf = Date.parse(reference.asOf);
  return Number.isNaN(asOf) || now - asOf > REFERENCE_STALE_MS;
}

/** The cached available qty of one ledger. A ledger with no row holds zero (D-045). */
export function cachedBalance(reference: CachedReference, projectId: string, itemId: string): string {
  const row = reference.data.balances.find((b) => b.projectId === projectId && b.itemId === itemId);
  return row ? dec(row.qty).toString() : '0';
}
