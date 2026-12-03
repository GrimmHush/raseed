import {
  ERROR_CODES, SYNC_BATCH_MAX, SyncResultStatus, syncResponseSchema, type SyncBatch, type SyncResponse, type SyncResult,
} from '@raseed/shared';
import { ApiError } from '../api/client';
import { newId } from '../auth/deviceId';
import { db, type OutboxCommand, type SyncIssue } from './db';
import { listMine, notifyOutboxChange } from './outbox';
import { markReferenceStaleInTransaction } from './reference';

/**
 * The sync engine (D-046). Sends the signed-in user's queued entries, oldest first, in batches of
 * SYNC_BATCH_MAX, and files each answer:
 *
 *   APPLIED, DUPLICATE        the entry leaves the outbox
 *   REJECTED                  the entry moves to the sync issues, with code, details and fields
 *   no result, network, 5xx   the entry stays queued; the engine backs off 30 s, doubling to 5 min
 *   session refused (401)     the engine stops for this session; everything is kept
 *
 * It runs on `online`, at start when online, after a queued submit, every 5 minutes while online with
 * entries queued, and on "Sync now". One runner across tabs (B1): `navigator.locks`, or a localStorage
 * lease where the browser has no Web Locks.
 */

export const SYNC_BACKOFF_START_MS = 30_000;
export const SYNC_BACKOFF_MAX_MS = 5 * 60_000;
export const SYNC_INTERVAL_MS = 5 * 60_000;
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
async function applyResults(batch: OutboxCommand[], results: SyncResult[]): Promise<{ complete: boolean; applied: boolean }> {
  const sent = new Map(batch.map((c) => [c.id, c]));
  const answered = new Set<string>();
  let applied = false;
  const now = new Date().toISOString();
  await db.transaction('rw', db.outbox, db.issues, db.reference, db.session, async () => {
    for (const result of results) {
      const command = sent.get(result.id);
      if (!command || answered.has(result.id)) continue;
      answered.add(result.id);
      if (result.status === SyncResultStatus.APPLIED || result.status === SyncResultStatus.DUPLICATE) {
        applied = true;
        await db.outbox.delete(command.id);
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
  return { complete: batch.every((c) => answered.has(c.id)), applied };
}

/** One pass over the user's queue. The queue is read once, then sent in order, batch after batch. */
const failureOf = (error: unknown): SyncFailure =>
  error instanceof ApiError ? { code: error.code, status: error.status } : { code: ERROR_CODES.INTERNAL, status: 0 };

interface RunResult { outcome: RunOutcome; applied: boolean; failure: SyncFailure | null }

async function runOnce(deps: SyncEngineDeps, ended: () => boolean): Promise<RunResult> {
  const mine = await listMine(deps.userId);
  if (mine.length === 0) return { outcome: 'idle', applied: false, failure: null };
  let applied = false;
  for (let start = 0; start < mine.length; start += SYNC_BATCH_MAX) {
    // A disposed engine (its user signed out, or another signed in) sends nothing more: the next
    // batch would go out under whatever session is current, not the one these entries belong to.
    if (ended()) return { outcome: 'stopped', applied, failure: null };
    const batch = mine.slice(start, start + SYNC_BATCH_MAX);
    let response: unknown;
    try {
      response = await deps.sendCommands({
        commands: batch.map(({ id, type, payload, createdAt, deviceId }) => ({ id, type, payload, createdAt, deviceId })),
      });
    } catch (error) {
      // Whole-request failure: nothing was answered, so nothing changes here.
      return { outcome: isSessionRefusal(error) ? 'stopped' : 'retry', applied, failure: failureOf(error) };
    }
    const parsed = syncResponseSchema.safeParse(response);
    if (!parsed.success) return { outcome: 'retry', applied, failure: { code: ERROR_CODES.INTERNAL, status: 200 } };
    const filed = await applyResults(batch, parsed.data.results);
    applied ||= filed.applied;
    // Never skip ahead: a later entry may depend on the one that went unanswered (B3).
    if (!filed.complete) return { outcome: 'retry', applied, failure: null };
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
        result = await withSyncLock(() => runOnce(deps, () => disposed || stopped));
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
