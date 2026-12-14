import {
  ERROR_CODES, SYNC_BATCH_MAX, SyncResultStatus, syncResponseSchema, type SyncBatch, type SyncCommand, type SyncResponse,
  type SyncResultReceived,
} from '@raseed/shared';
import { ApiError } from '../api/client';
import { newId } from '../auth/deviceId';
import { db, type OutboxCommand, type SyncIssue } from './db';
import { listMine, notifyOutboxChange } from './outbox';
import { markReferenceStaleInTransaction } from './reference';

/**
 * The sync engine (D-046). Sends the signed-in user's queued entries, oldest first, in batches of at
 * most SYNC_BATCH_MAX entries and about SYNC_BATCH_BYTES of JSON, and files each answer:
 *
 *   APPLIED, DUPLICATE        the entry leaves the outbox
 *   REJECTED                  the entry moves to the sync issues, with code, details and fields
 *   no result, network, 5xx   the entry stays queued; the engine backs off 30 s, doubling to 5 min
 *   a status it does not know the entry stays queued, like no result (forward compatibility)
 *   REJECTED SUBSCRIPTION_READ_ONLY  the entry stays queued (no issue), the run stops, /me is re-read (D-049)
 *   403 PASSWORD_CHANGE_REQUIRED     the whole push refused (M8 Task 9): everything stays queued, nothing is
 *                                    narrowed or set aside, and the engine retries with its usual back-off; the
 *                                    provider holds the engine back until the password is changed
 *   session refused (401)     the engine stops for this session; everything is kept
 *
 * Never wedged (final wave I-1, Ruling F-1). A request refused as a whole with a 4xx other than a session
 * refusal, 408 or 429 (a 413 too large, a 422 envelope) is sent again at half the size, down to one entry;
 * one entry refused that way alone moves to the sync issues as SYNC_STUCK. So does a head entry that three
 * runs in a row stopped at (the server answered the request but not it). Network failures, 5xx and other
 * tabs' runs neither count towards the three nor reset them. The count lives in this engine, so a reload
 * starts it again. A SYNC_STUCK issue keeps the whole command and the last error, so Retry, Edit and retry
 * and Discard work as for any refusal; nothing is dropped.
 *
 * It runs on `online`, at start when online, after a queued submit, every 5 minutes while online with
 * entries queued, and on "Sync now". One runner across tabs (B1): `navigator.locks`, or a localStorage
 * lease where the browser has no Web Locks.
 */

export const SYNC_BACKOFF_START_MS = 30_000;
export const SYNC_BACKOFF_MAX_MS = 5 * 60_000;
export const SYNC_INTERVAL_MS = 5 * 60_000;
/** A batch's JSON is kept under this many UTF-8 bytes (one entry larger still goes alone); the server takes 2 MB. */
export const SYNC_BATCH_BYTES = 1_000_000;
/** Runs in a row stopped at the same head entry before it is set aside as SYNC_STUCK. */
export const SYNC_STUCK_RUNS = 3;
/** M13-f: the oldest queued entry has waited longer than this: the indicator and /sync warn. */
export const UNSYNCED_WARN_MS = 24 * 60 * 60 * 1000;

/** True when the oldest queued entry (ms) has waited more than UNSYNCED_WARN_MS. */
export function unsyncedTooLong(oldestPendingAt: number | null, now: number = Date.now()): boolean {
  return oldestPendingAt !== null && now - oldestPendingAt > UNSYNCED_WARN_MS;
}
const LOCK_NAME = 'raseed-sync';

export type RunOutcome =
  /** Nothing of this user's was queued. */
  | 'idle'
  /** Every queued entry got an answer. */
  | 'synced'
  /** Something stays queued for a later try (network, server error, a batch cut short, another tab busy). */
  | 'retry'
  /** The server refused the session: nothing more is sent with it. */
  | 'stopped'
  /** The device reports no connection: nothing was tried. */
  | 'offline';

/** Why the last run left entries queued: the whole request failed with this code and status. */
export interface SyncFailure {
  code: string;
  /** 0 for a network failure or timeout. */
  status: number;
  /**
   * M15 (C9, D-127): the API's request id for the failed request, when it answered. Optional: an issue stored before
   * M15 has none, and still renders.
   */
  requestId?: string;
}

export interface SyncEngineDeps {
  userId: string;
  /**
   * `POST /sync/commands`, through the authenticated fetch (with `expectUserId: userId`), so a refused
   * session ends it and another user's session refuses to carry it.
   */
  sendCommands: (batch: SyncBatch) => Promise<SyncResponse>;
  /** Called after a run that applied anything (APPLIED or DUPLICATE). Failures are ignored. */
  refreshReference: () => Promise<unknown>;
  /** Every 5 minutes while online, beside the sync itself (the provider refreshes a stale cache). */
  onTick?: () => void;
  /** D-049: a command was refused SUBSCRIPTION_READ_ONLY. It stays queued and the run stops; the provider re-reads /me. */
  onReadOnly?: () => void;
  /** A run started or finished. */
  onChange?: () => void;
  isOnline?: () => boolean;
}

export interface SyncEngine {
  /** Wires the timers and the `online` listener, and runs once if online. */
  start(): void;
  /** Runs now unless the engine waits out a backoff; resolves when the run (and any rerun) is over. */
  trigger(): Promise<RunOutcome>;
  /** "Sync now", `online` and a queued submit: run at once, backoff or not. */
  syncNow(): Promise<RunOutcome>;
  readonly syncing: boolean;
  readonly stopped: boolean;
  /**
   * The last run's whole-request failure (or a storage failure filing answers). Each run replaces it:
   * null after any run whose requests were answered, even one the server cut short.
   */
  readonly lastError: SyncFailure | null;
  dispose(): void;
}

const isSessionRefusal = (error: unknown) =>
  error instanceof ApiError &&
  (error.status === 401 ||
    error.code === ERROR_CODES.SESSION_REPLACED ||
    error.code === ERROR_CODES.ACCOUNT_INACTIVE ||
    error.code === ERROR_CODES.UNAUTHENTICATED);

const defaultOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

/**
 * Files one batch's answers in a single transaction. Answers for ids that were not sent are ignored.
 * `complete` is false when some sent entry got no answer: the server stopped the batch there.
 */
async function applyResults(
  batch: OutboxCommand[],
  results: SyncResultReceived[],
): Promise<{ complete: boolean; applied: boolean; firstUnanswered: OutboxCommand | null; paused: boolean }> {
  const sent = new Map(batch.map((c) => [c.id, c]));
  const answered = new Set<string>();
  let applied = false;
  let paused = false;
  const now = new Date().toISOString();
  await db.transaction('rw', db.outbox, db.issues, db.reference, db.session, async () => {
    for (const result of results) {
      const command = sent.get(result.id);
      if (!command || answered.has(result.id)) continue;
      // A status this build does not know is no answer: the entry stays queued (M-3).
      if (!KNOWN_STATUSES.has(result.status)) continue;
      answered.add(result.id);
      if (result.status === SyncResultStatus.APPLIED || result.status === SyncResultStatus.DUPLICATE) {
        applied = true;
        await db.outbox.delete(command.id);
      } else if (result.status === SyncResultStatus.REJECTED && result.code === ERROR_CODES.SUBSCRIPTION_READ_ONLY) {
        // D-049: not a defect of the entry. It stays queued, answered for nothing, and the run stops.
        answered.delete(result.id);
        paused = true;
      } else if (result.status === SyncResultStatus.REJECTED) {
        const issue: SyncIssue = {
          id: command.id,
          command,
          userId: command.userId,
          code: result.code ?? ERROR_CODES.INTERNAL,
          ...(result.details ? { details: result.details } : {}),
          ...(result.fields ? { fields: result.fields } : {}),
          createdAt: now,
        };
        await db.issues.put(issue);
        await db.outbox.delete(command.id);
      }
    }
    // The cached balances no longer hold what was just applied, and the outbox no longer counts it:
    // the early check may not refuse on them until a refresh succeeds.
    if (applied) await markReferenceStaleInTransaction();
  });
  if (answered.size > 0) notifyOutboxChange();
  const firstUnanswered = batch.find((c) => !answered.has(c.id)) ?? null;
  return { complete: firstUnanswered === null, applied, firstUnanswered, paused };
}

const KNOWN_STATUSES = new Set<string>(Object.values(SyncResultStatus));

/**
 * Ruling F-1: moves an entry the server will not take to the sync issues as SYNC_STUCK, whole, with the
 * last error, so the entries behind it can sync. Only the user discards it.
 */
async function setAside(command: OutboxCommand, lastError: SyncFailure): Promise<void> {
  const moved = await db.transaction('rw', db.outbox, db.issues, async () => {
    if (!(await db.outbox.get(command.id))) return false;
    const issue: SyncIssue = {
      id: command.id,
      command,
      userId: command.userId,
      code: ERROR_CODES.SYNC_STUCK,
      details: {
        lastError: { code: lastError.code, status: lastError.status, ...(lastError.requestId ? { requestId: lastError.requestId } : {}) },
      },
      createdAt: new Date().toISOString(),
    };
    await db.issues.put(issue);
    await db.outbox.delete(command.id);
    return true;
  });
  if (moved) notifyOutboxChange();
}

const wireOf = ({ id, type, payload, createdAt, deviceId }: OutboxCommand): SyncCommand => ({ id, type, payload, createdAt, deviceId });

const encoder = new TextEncoder();
/** UTF-8 bytes, not string length: Arabic text is two bytes a character. */
const bytesOf = (command: SyncCommand) => encoder.encode(JSON.stringify(command)).length;

/** The next batch from `queue`: at most `cap` entries and about SYNC_BATCH_BYTES, and never empty. */
function takeBatch(queue: OutboxCommand[], cap: number): OutboxCommand[] {
  const batch: OutboxCommand[] = [];
  let bytes = 0;
  for (const command of queue) {
    if (batch.length >= cap) break;
    const size = bytesOf(wireOf(command)) + 1;
    if (batch.length > 0 && bytes + size > SYNC_BATCH_BYTES) break;
    batch.push(command);
    bytes += size;
  }
  return batch;
}

/**
 * A whole-request refusal that says this request will never be taken as sent: a 4xx other than a session
 * refusal (handled before), a timeout (408) or a rate limit (429).
 */
const isRequestRefusal = (error: unknown) =>
  error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;

/** How many runs in a row stopped at the same head entry (in-memory, per engine). */
interface StuckCount { id: string | null; runs: number }

const failureOf = (error: unknown): SyncFailure =>
  error instanceof ApiError
    ? { code: error.code, status: error.status, ...(error.requestId ? { requestId: error.requestId } : {}) }
    : { code: ERROR_CODES.INTERNAL, status: 0 };

interface RunResult { outcome: RunOutcome; applied: boolean; failure: SyncFailure | null }

/**
 * One pass over the user's queue. The queue is read once (and again after an entry is set aside), then
 * sent in order, batch after batch.
 */
async function runOnce(deps: SyncEngineDeps, ended: () => boolean, stuck: StuckCount): Promise<RunResult> {
  let mine = await listMine(deps.userId);
  if (mine.length === 0) return { outcome: 'idle', applied: false, failure: null };
  let applied = false;
  let cap = SYNC_BATCH_MAX;
  let start = 0;
  while (start < mine.length) {
    // A disposed engine (its user signed out, or another signed in) sends nothing more: the next
    // batch would go out under whatever session is current, not the one these entries belong to.
    if (ended()) return { outcome: 'stopped', applied, failure: null };
    const batch = takeBatch(mine.slice(start), cap);
    let response: unknown;
    try {
      response = await deps.sendCommands({ commands: batch.map(wireOf) });
    } catch (error) {
      if (isSessionRefusal(error)) return { outcome: 'stopped', applied, failure: failureOf(error) };
      if (error instanceof ApiError && error.code === ERROR_CODES.SUBSCRIPTION_READ_ONLY) {
        // Refused as a whole (a server that gates the route): the same pause, nothing set aside.
        deps.onReadOnly?.();
        return { outcome: 'retry', applied, failure: failureOf(error) };
      }
      if (error instanceof ApiError && error.code === ERROR_CODES.PASSWORD_CHANGE_REQUIRED) {
        // The refusal is about the user (a temporary password), not this request: never narrowed, never set
        // aside. authedFetch has flagged the session, and the provider starts a new engine after the change.
        return { outcome: 'retry', applied, failure: failureOf(error) };
      }
      if (isRequestRefusal(error)) {
        // Refused as a whole (too large, a malformed envelope): narrow it until the entry it is about is alone.
        if (batch.length > 1) {
          cap = Math.max(1, Math.floor(batch.length / 2));
          continue;
        }
        await setAside(batch[0]!, failureOf(error));
        start += 1;
        cap = SYNC_BATCH_MAX;
        continue;
      }
      // Whole-request failure (network, timeout, 5xx): nothing was answered, so nothing changes here.
      return { outcome: 'retry', applied, failure: failureOf(error) };
    }
    const parsed = syncResponseSchema.safeParse(response);
    if (!parsed.success) return { outcome: 'retry', applied, failure: { code: ERROR_CODES.INTERNAL, status: 200 } };
    const filed = await applyResults(batch, parsed.data.results);
    applied ||= filed.applied;
    if (filed.paused) {
      // The pause is no stuck head: it says nothing about the entry. A later run sends it again.
      stuck.id = null;
      stuck.runs = 0;
      deps.onReadOnly?.();
      return { outcome: 'retry', applied, failure: { code: ERROR_CODES.SUBSCRIPTION_READ_ONLY, status: 403 } };
    }
    if (filed.firstUnanswered) {
      const head = filed.firstUnanswered;
      stuck.runs = stuck.id === head.id ? stuck.runs + 1 : 1;
      stuck.id = head.id;
      // Never skip ahead: a later entry may depend on the one that went unanswered (B3) ...
      if (stuck.runs < SYNC_STUCK_RUNS) return { outcome: 'retry', applied, failure: null };
      // ... unless the server has left it unanswered run after run (Ruling F-1).
      await setAside(head, { code: ERROR_CODES.INTERNAL, status: 200 });
      stuck.id = null;
      stuck.runs = 0;
      mine = await listMine(deps.userId);
      start = 0;
      cap = SYNC_BATCH_MAX;
      continue;
    }
    start += batch.length;
  }
  return { outcome: 'synced', applied, failure: null };
}

// ---- one runner across tabs (B1) ------------------------------------------------------------

const LEASE_KEY = 'raseed.syncLease';
const LEASE_MS = 60_000;
const tabId = newId();
const BUSY = Symbol('busy');

interface Lease { owner: string; until: number }

function readLease(): Lease | null {
  try {
    const raw = localStorage.getItem(LEASE_KEY);
    return raw ? (JSON.parse(raw) as Lease) : null;
  } catch {
    return null;
  }
}

/** Runs `work` while holding the cross-tab sync lock; BUSY when another tab holds the lease. */
export async function withSyncLock<T>(work: () => Promise<T>): Promise<T | typeof BUSY> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (typeof locks?.request === 'function') {
    // Waits its turn: the other tab's run ends, then this one finds what is left (often nothing).
    return locks.request(LOCK_NAME, () => work()) as Promise<T>;
  }
  let storage: Storage;
  try {
    storage = localStorage;
  } catch {
    return work(); // No storage at all: one tab is all this browser can coordinate anyway.
  }
  const held = readLease();
  if (held && held.owner !== tabId && held.until > Date.now()) return BUSY;
  const take = () => storage.setItem(LEASE_KEY, JSON.stringify({ owner: tabId, until: Date.now() + LEASE_MS }));
  try {
    take();
  } catch {
    return work();
  }
  if (readLease()?.owner !== tabId) return BUSY;
  const renew = setInterval(() => { try { take(); } catch { /* the lease lapses; the server stays idempotent */ } }, LEASE_MS / 3);
  try {
    return await work();
  } finally {
    clearInterval(renew);
    try {
      if (readLease()?.owner === tabId) storage.removeItem(LEASE_KEY);
    } catch {
      // It expires on its own.
    }
  }
}

// ---- the engine -----------------------------------------------------------------------------

export function createSyncEngine(deps: SyncEngineDeps): SyncEngine {
  const isOnline = deps.isOnline ?? defaultOnline;
  let disposed = false;
  let stopped = false;
  let running: Promise<RunOutcome> | null = null;
  let rerun = false;
  let failures = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let intervalTimer: ReturnType<typeof setInterval> | null = null;
  let lastError: SyncFailure | null = null;
  const stuck: StuckCount = { id: null, runs: 0 };

  const clearRetry = () => {
    if (retryTimer !== null) clearTimeout(retryTimer);
    retryTimer = null;
  };

  const scheduleRetry = (escalate: boolean) => {
    clearRetry();
    if (disposed || stopped) return;
    if (escalate) failures += 1;
    const delay = Math.min(SYNC_BACKOFF_START_MS * 2 ** Math.max(failures - 1, 0), SYNC_BACKOFF_MAX_MS);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void run();
    }, delay);
  };

  async function loop(): Promise<RunOutcome> {
    let outcome: RunOutcome = 'idle';
    let applied = false;
    do {
      rerun = false;
      if (disposed || stopped) break;
      if (!isOnline()) {
        outcome = 'offline';
        break;
      }
      let result: RunResult | typeof BUSY;
      try {
        result = await withSyncLock(() => runOnce(deps, () => disposed || stopped, stuck));
      } catch (error) {
        // Filing the answers failed (storage): nothing was removed, so try again later.
        result = { outcome: 'retry', applied: false, failure: failureOf(error) };
      }
      if (result === BUSY) {
        // Another tab is sending; look again later without counting it as a failure.
        outcome = 'retry';
        scheduleRetry(false);
        break;
      }
      applied ||= result.applied;
      outcome = result.outcome;
      lastError = result.failure;
      if (outcome === 'stopped') {
        stopped = true;
        clearRetry();
        break;
      }
      if (outcome === 'retry') {
        scheduleRetry(true);
        break;
      }
      failures = 0;
      clearRetry();
    } while (rerun);
    if (applied && !stopped && !disposed) {
      try {
        await deps.refreshReference();
      } catch {
        // The cache refreshes again on the next applied sync, reconnect or tick.
      }
    }
    return outcome;
  }

  function run(): Promise<RunOutcome> {
    if (disposed || stopped) return Promise.resolve(stopped ? 'stopped' : 'idle');
    if (running) {
      rerun = true;
      return running;
    }
    running = loop().finally(() => {
      running = null;
      deps.onChange?.();
    });
    deps.onChange?.();
    return running;
  }

  const onOnline = () => { void engine.syncNow(); };

  const engine: SyncEngine = {
    start() {
      if (disposed) return;
      window.addEventListener('online', onOnline);
      intervalTimer = setInterval(() => {
        if (disposed || stopped || !isOnline()) return;
        deps.onTick?.();
        // While a backoff is pending, it decides when the next try is.
        if (retryTimer === null) void run();
      }, SYNC_INTERVAL_MS);
      if (isOnline()) void run();
    },
    trigger() {
      // A pending backoff decides, unless the caller means "now".
      if (retryTimer !== null) return Promise.resolve('retry');
      return run();
    },
    syncNow() {
      clearRetry();
      return run();
    },
    get syncing() { return running !== null; },
    get stopped() { return stopped; },
    get lastError() { return lastError; },
    dispose() {
      disposed = true;
      clearRetry();
      if (intervalTimer !== null) clearInterval(intervalTimer);
      intervalTimer = null;
      window.removeEventListener('online', onOnline);
    },
  };
  return engine;
}
