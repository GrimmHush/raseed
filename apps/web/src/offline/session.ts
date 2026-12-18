import type { Session } from '../auth/AuthProvider';
import { db } from './db';
import { clearEngaged } from '../pwa/installStore';
import { clearLocalUserState } from './localUserState';
import { clearBalanceIndex } from './balanceIndex';
import { clearSearchMemo } from './search';

/**
 * The session snapshot (D-046): what an offline cold start needs to show who is signed in. Only what
 * the UI shows -- never the access token, which lives in React state alone (Global Constraints,
 * "No secrets at rest").
 */
export interface SessionSnapshot {
  user: Session['user'];
  company: Session['company'];
  /** The device the snapshot was taken on; an offline boot on another device id does not use it. */
  deviceId: string;
  savedAt: string;
}

const SNAPSHOT = 'snapshot';
const PERSISTED = 'storagePersisted';
const LOGOUT_PENDING = 'logoutPending';

/**
 * Every write goes through one chain, in call order, so a late snapshot save can never land after the
 * clear that a sign-out queued behind it. A storage failure never breaks sign-in: it is swallowed here.
 */
let chain: Promise<void> = Promise.resolve();
function enqueue(work: () => Promise<unknown>): Promise<void> {
  chain = chain.then(work).then(() => undefined, () => undefined);
  return chain;
}

/**
 * Queues another module's write (the reference cache, D-045) on the same chain, so it can never land
 * after a sign-out's clear that was asked for before it ran.
 */
export function queueLocalWrite(work: () => Promise<unknown>): Promise<void> {
  return enqueue(work);
}

/** Resolves once every queued write has finished. */
export function settled(): Promise<void> {
  return chain;
}

/**
 * Queued at call time, so a save asked for before a sign-out lands before that sign-out's clear, even
 * while the device id is still being resolved.
 */
export function saveSnapshot(session: Session, deviceId: string | Promise<string>): Promise<void> {
  const savedAt = new Date().toISOString();
  return enqueue(async () => {
    // Built field by field rather than by spreading the session, so a token can never ride along.
    const value: SessionSnapshot = {
      user: { ...session.user },
      company: { ...session.company },
      deviceId: await deviceId,
      savedAt,
    };
    await db.session.put({ key: SNAPSHOT, value });
  });
}

export async function readSnapshot(): Promise<SessionSnapshot | null> {
  try {
    const row = await db.session.get(SNAPSHOT);
    return (row?.value as SessionSnapshot | undefined) ?? null;
  } catch {
    return null;
  }
}

/**
 * Sign-out, a replaced session and an inactive account (B7) all end here: the snapshot and the
 * reference cache go, the outbox and the device's own rows (`deviceId`, `storagePersisted`) stay.
 * The offline search's folded keys and the balance index (held in memory) go with the reference cache, and the per-user
 * localStorage state (recent items, remembered tags) goes with the snapshot.
 */
export function clearSessionData(): Promise<void> {
  clearSearchMemo();
  clearBalanceIndex();
  clearLocalUserState();
  clearEngaged(); // the next user on this page needs a save or sync of their own (M13-g)
  return enqueue(() => db.transaction('rw', db.session, db.reference, async () => {
    await db.session.delete(SNAPSHOT);
    await db.reference.clear();
  }));
}

/** The signed-in user's queued commands; another user's on a shared phone are not theirs to count. */
export async function countOutbox(userId: string): Promise<number> {
  try {
    return await db.outbox.where('userId').equals(userId).count();
  } catch {
    return 0;
  }
}

/**
 * B5: ask the browser once to keep this origin's storage under pressure, and record the answer for
 * the sync page (Task 7). Absent API: nothing recorded, so `readStoragePersisted` stays null.
 *
 * The ask itself stays OUT of the write chain: a browser may answer with a permission prompt the user
 * leaves open indefinitely, and a sign-out's clear queued behind it would never run. Only the answer
 * is queued.
 */
export async function requestPersistentStorage(): Promise<void> {
  try {
    if ((await readStoragePersisted()) !== null) return;
    const storage = typeof navigator === 'undefined' ? undefined : navigator.storage;
    if (typeof storage?.persist !== 'function') return;
    const granted = await storage.persist();
    await enqueue(() => db.session.put({ key: PERSISTED, value: granted }));
  } catch {
    // Not knowing is fine: the sync page then shows nothing about it.
  }
}

/** true granted, false refused, null never asked (or no storage manager). */
export async function readStoragePersisted(): Promise<boolean | null> {
  try {
    const row = await db.session.get(PERSISTED);
    return typeof row?.value === 'boolean' ? row.value : null;
  } catch {
    return null;
  }
}

/**
 * A sign-out that could not reach the server leaves the refresh cookie valid. The flag makes the next
 * online boot finish the job instead of restoring the session for whoever holds the phone.
 */
export function setLogoutPending(pending: boolean): Promise<void> {
  return enqueue(() => (pending ? db.session.put({ key: LOGOUT_PENDING, value: true }) : db.session.delete(LOGOUT_PENDING)));
}

export async function isLogoutPending(): Promise<boolean> {
  try {
    return (await db.session.get(LOGOUT_PENDING))?.value === true;
  } catch {
    return false;
  }
}

/** Test isolation: wait for queued writes, then empty every table. */
export async function resetLocalStore(): Promise<void> {
  await settled();
  await Promise.all(db.tables.map((table) => table.clear()));
}
