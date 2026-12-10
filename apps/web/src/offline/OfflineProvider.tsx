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
  discardIssue as outboxDiscardIssue, enqueueCommand, enqueueReplacingIssue, hasPending as outboxHasPending, onOutboxChange, outboxCounts,
  retryIssue as outboxRetryIssue, type WaitingFor,
} from './outbox';
import { isReferenceStale, readReference, refreshReference } from './reference';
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

/**
 * Online state, outbox counts and the sync engine for the signed-in user (D-046). One engine per
 * user session; a refused session stops it and the next sign-in makes a new one. The reference cache
 * (D-045) is refreshed when a session is had online (sign-in, boot, leaving offline mode), on
 * `online`, after a sync that applied anything, and on the 5-minute tick when older than an hour.
 */
export function OfflineProvider({ children }: { children: ReactNode }) {
  const { session, offline } = useAuth();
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

  const refreshCounts = useCallback(async () => {
    if (!userId) {
      setCounts({ pending: 0, issues: 0, waitingFor: [] });
      return;
    }
    const next = await outboxCounts(userId);
    setCounts(next);
  }, [userId]);

  useEffect(() => {
    void refreshCounts();
    return onOutboxChange(() => { void refreshCounts(); });
  }, [refreshCounts]);

  const refreshCache = useCallback(async (onlyIfStale: boolean) => {
    if (!userId || gated) return;
    if (onlyIfStale && !isReferenceStale(await readReference(userId))) return;
    await refreshReference(() => api.syncReference({ expectUserId: userId }), userId).catch(() => false);
  }, [api, userId, gated]);

  useEffect(() => {
    if (!userId || gated) return undefined;
    const engine = createSyncEngine({
      userId,
      sendCommands: (batch) => (currentUser.current === userId
        ? api.syncCommands(batch, { expectUserId: userId })
        : Promise.reject(new ApiError(ERROR_CODES.UNAUTHENTICATED, 401))),
      refreshReference: () => refreshCache(false),
      // D-049: the sync paused on a read-only subscription; the banner and the screens re-read /me.
      onReadOnly: notifySubscriptionReadOnly,
      onTick: () => { void refreshCache(true); },
      onChange: () => setEngineState({ syncing: engine.syncing, stopped: engine.stopped, lastError: engine.lastError }),
    });
    engineRef.current = engine;
    setEngineState({ syncing: false, stopped: false, lastError: null });
    engine.start();
    return () => {
      engine.dispose();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, [api, userId, gated, refreshCache]);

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
    () => ({ online, ...counts, ...engineState, syncNow, enqueue, retryIssue, discardIssue, hasPending }),
    [online, counts, engineState, syncNow, enqueue, retryIssue, discardIssue, hasPending],
  );
  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}

/** The offline state, or null outside an OfflineProvider (screens rendered alone in tests). */
export function useOffline(): OfflineValue | null {
  return useContext(OfflineContext);
}
