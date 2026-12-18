import { liveQuery } from 'dexie';
import { dec, type SyncReference } from '@raseed/shared';
import { balanceQty } from './balanceIndex';
import { db } from './db';
import { queueLocalWrite, readSnapshot } from './session';

/**
 * The offline reference cache (D-045, D-046): one row holding the whole `GET /sync/reference`
 * snapshot, tagged with the user it was read for. Each refresh replaces it whole.
 */
const ROW = 'snapshot';
/**
 * Bumped (in the same transaction) by every sync that applied something: the cached balances no
 * longer include those entries, and the outbox no longer counts them. A refresh that started before
 * the bump writes its data marked stale. Kept in the `session` table, which neither a refresh's
 * `reference.clear()` nor a sign-out's clear touches, so it only ever goes up.
 */
const GENERATION = 'referenceGeneration';

/** B8: a cache older than this cannot refuse an entry, only warn about it. */
export const REFERENCE_STALE_MS = 60 * 60 * 1000;

export interface CachedReference {
  userId: string;
  /** The server instant the snapshot was read at (`data.asOf`), for display only. */
  asOf: string;
  /**
   * Device-clock ms when the request for this snapshot started (T4-a). Age is measured from it on
   * the same clock, so a phone whose clock is skewed still judges staleness right. null: known stale
   * (a sync applied entries after this snapshot was read, and no refresh has succeeded since).
   */
  fetchedAt: number | null;
  data: SyncReference;
}

/** The stale counter; exported for tests. It only ever goes up. */
export async function readGeneration(): Promise<number> {
  try {
    const value = (await db.session.get(GENERATION))?.value;
    return typeof value === 'number' ? value : 0;
  } catch {
    return 0;
  }
}

/**
 * Marks the cache stale until the next refresh succeeds. Called inside the sync engine's transaction
 * that files applied results, which must include `db.reference` and `db.session`.
 */
export async function markReferenceStaleInTransaction(): Promise<void> {
  const generation = (await readGeneration()) + 1;
  await db.session.put({ key: GENERATION, value: generation });
  const row = await db.reference.get(ROW);
  if (row) await db.reference.put({ key: ROW, value: { ...(row.value as CachedReference), fetchedAt: null } });
}

/**
 * Fetches the snapshot and replaces the cache with it, atomically.
 *
 * The response is not parsed with the strict shared schema at run time: an app shell older than the
 * server would then refuse a snapshot that only gained a field. The write goes through the local
 * write chain and re-checks, inside the write transaction, that this device's snapshot still names `userId`.
 * A refresh that comes back after a sign-out (or a switch of user) therefore writes nothing.
 *
 * Throws what the fetch throws; the caller decides whether a failure matters.
 */
export async function refreshReference(fetchReference: () => Promise<SyncReference>, userId: string): Promise<boolean> {
  const generation = await readGeneration();
  const startedAt = Date.now();
  const data = await fetchReference();
  if (!data || typeof data.asOf !== 'string') return false;
  let written = false;
  await queueLocalWrite(async () => {
    written = await db.transaction('rw', db.reference, db.session, async () => {
      // Read inside the write transaction (M-1): another tab's sign-out is its own transaction over the same
      // tables, so it either committed before this one (no snapshot: nothing written) or waits for it (and
      // then clears what this wrote).
      const snapshot = await readSnapshot();
      if (snapshot?.user.id !== userId) return false;
      const now = await readGeneration();
      await db.reference.clear();
      // A sync applied entries while this was in flight: the data may predate them.
      const value: CachedReference = { userId, asOf: data.asOf, fetchedAt: now === generation ? startedAt : null, data };
      await db.reference.put({ key: ROW, value });
      return true;
    });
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

/**
 * Watches the cache for `userId` (a Dexie live query): `next` gets it now and after every change to it, `error` is
 * called when the read fails. Returns the unsubscribe function.
 */
export function watchReference(userId: string, next: (r: CachedReference | null) => void, error: () => void): () => void {
  const subscription = liveQuery(() => readReference(userId)).subscribe({ next, error });
  return () => subscription.unsubscribe();
}

/**
 * True when the cache is missing, marked stale, or fetched more than an hour ago by the device clock
 * (B8, T4-a). A clock that went backwards since the fetch also counts as stale: the age is unknown.
 */
export function isReferenceStale(reference: CachedReference | null, now: number = Date.now()): boolean {
  if (!reference || typeof reference.fetchedAt !== 'number') return true;
  const age = now - reference.fetchedAt;
  return age < 0 || age > REFERENCE_STALE_MS;
}

/** The cached available qty of one ledger. A ledger with no row holds zero (D-045). */
export function cachedBalance(reference: CachedReference, projectId: string, itemId: string): string {
  const qty = balanceQty(reference, projectId, itemId);
  return qty === undefined ? '0' : dec(qty).toString();
}
