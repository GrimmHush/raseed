import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from 'react';
import { ERROR_CODES } from '@raseed/shared';
import { ApiError, notifySubscriptionReadOnly } from '../api/client';
import { useApi } from '../api/queries';
import { useAuth } from '../auth/AuthProvider';
import { resolveDeviceId } from '../auth/deviceId';
import type { OutboxCommand } from './db';
import {
  discardIssue as outboxDiscardIssue, enqueueCommand, enqueueReplacingIssue, hasPending as outboxHasPending, listMine, onOutboxChange, outboxCounts,
  retryIssue as outboxRetryIssue, type WaitingFor,
} from './outbox';
import { isReferenceStale, readReference, refreshReference } from './reference';
import { markEngaged } from '../pwa/installStore';
import { createSyncEngine, type RunOutcome, type SyncEngine, type SyncFailure } from './sync';

export interface OfflineValue {
  /** The device has a connection and the app is not in offline mode (D-046). */
  online: boolean;
  /** The signed-in user's queued entries. */
  pending: number;
  /** The signed-in user's sync issues. */
  issues: number;
  /** Other users' queued entries on this phone ("waiting for <name> to sign in"). */
  waitingFor: WaitingFor[];
  syncing: boolean;
  /** The server refused this session: nothing more syncs until the user signs in again. */
  stopped: boolean;
  /**
   * Why the last sync left entries queued (a whole-request failure: NETWORK, a timeout, a 5xx, or a 408 or
   * 429; any other 4xx narrows the batch and sets a lone refused entry aside as SYNC_STUCK); null after any
   * sync whose requests were answered, even in part. For the sync page (Task 7).
   */
  lastError: SyncFailure | null;
  /** "Sync now": runs at once, whatever the backoff. */
  syncNow: () => Promise<RunOutcome>;
  /**
   * Queues an entry as the signed-in user on this device, then syncs at once if it can. With
   * `replacesIssueId` (Edit and retry, B3) the sync issue is deleted in the same transaction; an issue
   * already gone throws `IssueGoneError` and queues nothing.
   */
  enqueue: (input: { type: string; payload: unknown; id?: string; replacesIssueId?: string }) => Promise<OutboxCommand>;
  /** B3 Retry: the issue's content queued again under a new id, original `occurredAt`; then syncs. Null when it is gone. */
  retryIssue: (issueId: string) => Promise<OutboxCommand | null>;
  /** Removes one of the user's sync issues (only the user discards, Global Constraints). */
  discardIssue: (issueId: string) => Promise<void>;
  /** B3: while true, a new submit must be queued even online, so it cannot overtake earlier entries. */
  hasPending: () => Promise<boolean>;
  /**
   * When the reference cache was last refreshed: its `fetchedAt`, device-clock ms (the clock its age is
   * judged on, T4-a). Null with no cache, or while it is marked stale after a sync applied entries.
   */
  lastRefreshedAt: number | null;
  /** The `createdAt` of the signed-in user's oldest queued entry, ms; null with nothing queued (M13-f). */
  oldestPendingAt: number | null;
}

const OfflineContext = createContext<OfflineValue | null>(null);

function useNavigatorOnline(): boolean {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  return online;
}

const pageVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';

/**
 * Online state, outbox counts and the sync engine for the signed-in user (D-046). One engine per
 * user session; a refused session stops it and the next sign-in makes a new one. The reference cache
 * (D-045) is refreshed when a session is had online (sign-in, boot, leaving offline mode), on
 * `online`, after a sync that applied anything, on the 5-minute tick and on coming back to the app
 * (`visibilitychange`) when older than an hour.
 *
 * M13-h: whether the server answers is AuthProvider's `offline`, the one flag. While it is set and the
 * browser says online, the 5-minute tick and coming back to the app ping through `checkConnection`,
 * which reconnects once the server answers. A request that fails with NETWORK online pings there too.
 */
export function OfflineProvider({ children }: { children: ReactNode }) {
  const { session, offline, checkConnection } = useAuth();
  // Read by the engine's tick: a dependency would make a new engine (and reset its backoff) on every change.
  const offlineRef = useRef(offline);
  offlineRef.current = offline;
  const api = useApi();
  const navOnline = useNavigatorOnline();
  const online = navOnline && !offline;
  const userId = session?.user.id ?? null;
  const userName = session?.user.name ?? '';
  // M8 Task 10 (Review Focus 1): while a temporary password must change, the server refuses every push and
  // reference read. No engine runs meanwhile (the outbox is untouched); clearing the flag starts one.
  const gated = session?.user.mustChangePassword === true;
  const [counts, setCounts] = useState({ pending: 0, issues: 0, waitingFor: [] as WaitingFor[] });
  const [engineState, setEngineState] = useState<{ syncing: boolean; stopped: boolean; lastError: SyncFailure | null }>(
    { syncing: false, stopped: false, lastError: null },
  );
  const engineRef = useRef<SyncEngine | null>(null);
  // The user the session holds right now. `useApi` always sends with the current token, so an engine
  // must refuse to send once its user is no longer the one signed in (D-044: the token's user owns
  // every command it carries).
  const currentUser = useRef(userId);
  currentUser.current = userId;

  // A read of the local store can outlive the provider (sign-out, a closing test): its answer then has nowhere to go.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const [meta, setMeta] = useState<{ lastRefreshedAt: number | null; oldestPendingAt: number | null }>(
    { lastRefreshedAt: null, oldestPendingAt: null },
  );

  /**
   * The counts and the oldest entry's age, read together and set in one render; with `withReference`, the cache's
   * time too. The cache row holds the whole snapshot, so it is read only where its time can have changed: at start
   * and after each refresh attempt (an applied sync marks it stale, then refreshes it), never per queued entry.
   */
  const refreshCounts = useCallback(async (withReference = false) => {
    if (!userId) {
      setCounts({ pending: 0, issues: 0, waitingFor: [] });
      setMeta({ lastRefreshedAt: null, oldestPendingAt: null });
      return;
    }
    const [next, mine, reference] = await Promise.all([
      outboxCounts(userId), listMine(userId), withReference ? readReference(userId) : Promise.resolve(undefined),
    ]);
    if (!mounted.current) return;
    setCounts(next);
    if (currentUser.current !== userId) return;
    const oldest = mine[0] ? Date.parse(mine[0].createdAt) : Number.NaN;
    const oldestPendingAt = Number.isFinite(oldest) ? oldest : null;
    setMeta((current) => {
      const lastRefreshedAt = reference === undefined
        ? current.lastRefreshedAt
        : typeof reference?.fetchedAt === 'number' ? reference.fetchedAt : null;
      return current.lastRefreshedAt === lastRefreshedAt && current.oldestPendingAt === oldestPendingAt
        ? current
        : { lastRefreshedAt, oldestPendingAt };
    });
  }, [userId]);

  useEffect(() => {
    void refreshCounts(true);
    return onOutboxChange(() => { void refreshCounts(); });
  }, [refreshCounts]);

  const refreshCache = useCallback(async (onlyIfStale: boolean) => {
    if (!userId || gated) return;
    if (onlyIfStale && !isReferenceStale(await readReference(userId))) return;
    await refreshReference(() => api.syncReference({ expectUserId: userId }), userId).catch(() => false);
    // Nothing notifies on a reference write: read its time again here.
    await refreshCounts(true);
  }, [api, userId, gated, refreshCounts]);

  useEffect(() => {
    if (!userId || gated) return undefined;
    const engine = createSyncEngine({
      userId,
      sendCommands: (batch) => (currentUser.current === userId
        ? api.syncCommands(batch, { expectUserId: userId })
        : Promise.reject(new ApiError(ERROR_CODES.UNAUTHENTICATED, 401))),
      // The engine calls this only after a run that applied a command: the install prompt's engagement (M13-g).
      refreshReference: () => { markEngaged(); return refreshCache(false); },
      // D-049: the sync paused on a read-only subscription; the banner and the screens re-read /me.
      onReadOnly: notifySubscriptionReadOnly,
      // Offline mode with the browser online: ask whether the server is back (M13-h). Not the cache refresh,
      // which would reconnect through authedFetch a second time.
      onTick: () => { void (offlineRef.current ? checkConnection() : refreshCache(true)); },
      onChange: () => setEngineState({ syncing: engine.syncing, stopped: engine.stopped, lastError: engine.lastError }),
    });
    engineRef.current = engine;
    setEngineState({ syncing: false, stopped: false, lastError: null });
    engine.start();
    return () => {
      engine.dispose();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, [api, userId, gated, refreshCache, checkConnection]);

  // Coming back to the app (audit 07; SubscriptionProvider's pattern): sync, and renew a stale cache. In
  // offline mode, ask whether the server is back instead: the reconnect it makes then refills the cache.
  useEffect(() => {
    if (!userId || gated) return undefined;
    const onVisibility = () => {
      if (!pageVisible() || !navOnline) return;
      if (offlineRef.current) {
        void checkConnection();
        return;
      }
      void engineRef.current?.syncNow();
      void refreshCache(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [userId, gated, navOnline, checkConnection, refreshCache]);

  // A session had online (sign-in, a boot refresh, leaving offline mode): fill or renew the cache.
  useEffect(() => {
    if (userId && !offline && navOnline) void refreshCache(false);
  }, [userId, offline, navOnline, refreshCache]);

  const syncNow = useCallback(() => engineRef.current?.syncNow() ?? Promise.resolve<RunOutcome>('idle'), []);

  const enqueue = useCallback(async ({ replacesIssueId, ...input }: { type: string; payload: unknown; id?: string; replacesIssueId?: string }) => {
    if (!userId) throw new Error('enqueue needs a signed-in user');
    const row = { ...input, userId, userName, deviceId: await resolveDeviceId() };
    const command = replacesIssueId ? await enqueueReplacingIssue(replacesIssueId, row) : await enqueueCommand(row);
    void engineRef.current?.syncNow();
    return command;
  }, [userId, userName]);

  const retryIssue = useCallback(async (issueId: string) => {
    if (!userId) return null;
    const command = await outboxRetryIssue(issueId, await resolveDeviceId(), userId);
    if (command) void engineRef.current?.syncNow();
    return command;
  }, [userId]);

  // Only the signed-in user's own issue is removed (fix round 1).
  const discardIssue = useCallback((issueId: string) => (userId ? outboxDiscardIssue(issueId, userId) : Promise.resolve()), [userId]);

  const hasPending = useCallback(() => (userId ? outboxHasPending(userId) : Promise.resolve(false)), [userId]);

  const value = useMemo<OfflineValue>(
    () => ({ online, ...counts, ...engineState, ...meta, syncNow, enqueue, retryIssue, discardIssue, hasPending }),
    [online, counts, engineState, meta, syncNow, enqueue, retryIssue, discardIssue, hasPending],
  );
  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}

/** The offline state, or null outside an OfflineProvider (screens rendered alone in tests). */
export function useOffline(): OfflineValue | null {
  return useContext(OfflineContext);
}
