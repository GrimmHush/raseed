import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, PING_CONFIRM_MS, RECHECK_DELAYS_MS, useAuth } from '../auth/AuthProvider';
import { initI18n } from '../i18n';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { resolveDeviceId } from '../auth/deviceId';
import { OfflineProvider, useOffline } from './OfflineProvider';
import { enqueueCommand, hasPending, listIssues } from './outbox';
import { readReference } from './reference';
import { saveSnapshot, settled } from './session';
import { db } from './db';
import { SYNC_INTERVAL_MS } from './sync';
import { readInstall, resetInstallStore } from '../pwa/installStore';

const session = {
  accessToken: 'tok',
  user: { id: 'u1', name: 'Saif', role: 'STOREKEEPER', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'X', defaultLocale: 'en', timezone: 'Asia/Riyadh' },
};

const snapshot = {
  asOf: new Date().toISOString(),
  writable: true,
  company: { name: 'X', timezone: 'Asia/Riyadh', currency: 'KES', backdateLimitDays: 3, hiddenIssueFields: [] },
  projects: [], projectLists: {}, items: [], customFields: [], balances: [], returnableIssues: [], incomingTransfers: [],
};

function Probe() {
  const { session: s, notice, offline } = useAuth();
  const sync = useOffline();
  return (
    <>
      <p data-testid="auth">{s ? `in:${s.user.id}:${offline ? 'offline' : 'online'}` : `out:${notice ?? 'none'}`}</p>
      <p data-testid="sync">{sync?.stopped ? 'stopped' : 'running'}:{sync?.lastError?.code ?? 'none'}</p>
      <p data-testid="syncing">{sync?.syncing ? 'syncing' : 'idle'}</p>
      <p data-testid="net">{sync?.online ? 'up' : 'down'}</p>
    </>
  );
}

const u2 = { ...session, accessToken: 'tok2', user: { ...session.user, id: 'u2', name: 'Ali' } };
const authOf = (init: RequestInit) => (init.headers as Record<string, string> | undefined)?.authorization;

function renderProviders() {
  return render(<AuthProvider><OfflineProvider><Probe /></OfflineProvider></AuthProvider>);
}

describe('OfflineProvider (D-046)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('fills the reference cache when a session is had online', async () => {
    stubApi({ '/auth/refresh': reply(200, session), '/sync/reference': reply(200, snapshot) });
    renderProviders();
    await waitFor(async () => expect(await readReference('u1')).not.toBeNull());
  });

  describe('the install prompt engagement (M13-g)', () => {
    beforeEach(() => {
      vi.stubGlobal('navigator', { ...navigator, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1', standalone: false });
      resetInstallStore();
    });

    it('a sync that applied a command makes the prompt visible', async () => {
      await enqueueCommand({ type: 'ISSUE', payload: { qty: '1' }, userId: 'u1', userName: 'Saif', deviceId: 'd' });
      stubApi({
        '/auth/refresh': reply(200, session),
        '/sync/reference': reply(200, snapshot),
        '/sync/commands': (init) => {
          const { commands } = JSON.parse(init.body as string) as { commands: { id: string }[] };
          return reply(200, { results: commands.map((c) => ({ id: c.id, status: 'APPLIED', resultId: 'm' })) });
        },
      });
      renderProviders();
      await waitFor(() => expect(readInstall().visible).toBe(true));
    });

    it('signing in and reading the reference, with nothing to send, does not', async () => {
      const fetch = stubApi({ '/auth/refresh': reply(200, session), '/sync/reference': reply(200, snapshot) });
      renderProviders();
      await waitFor(() => expect(callsTo(fetch, '/sync/reference').length).toBeGreaterThan(0));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(readInstall().visible).toBe(false);
    });
  });

  it('a SESSION_REPLACED on sync ends the session through authedFetch, keeps the outbox and sends nothing more', async () => {
    await enqueueCommand({ type: 'ISSUE', payload: { qty: '1' }, userId: 'u1', userName: 'Saif', deviceId: 'd' });
    const fetch = stubApi({
      '/auth/refresh': reply(200, session),
      '/sync/reference': reply(200, snapshot),
      '/sync/commands': reply(401, { code: 'SESSION_REPLACED' }),
    });
    renderProviders();

    await waitFor(() => expect(screen.getByTestId('auth')).toHaveTextContent('out:SESSION_REPLACED'));
    expect(await hasPending('u1')).toBe(true);
    expect(callsTo(fetch, '/sync/commands')).toHaveLength(1);
    window.dispatchEvent(new Event('online'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(callsTo(fetch, '/sync/commands')).toHaveLength(1);
  });

  describe('never sends one user’s queue under another user’s session', () => {
    it('online: a token refresh that comes back as another user refuses the replay', async () => {
      await enqueueCommand({ type: 'ISSUE', payload: { qty: '1' }, userId: 'u1', userName: 'Saif', deviceId: 'd' });
      let refreshes = 0;
      const fetch = stubApi({
        // Boot: u1. The replay's refresh: u2, who signed in from another tab.
        '/auth/refresh': () => { refreshes += 1; return reply(200, refreshes === 1 ? session : u2); },
        '/sync/reference': reply(200, snapshot),
        '/sync/commands': (init) => (authOf(init) === 'Bearer tok'
          ? reply(401, { code: 'UNAUTHENTICATED' })
          : reply(200, { results: [] })),
      });
      renderProviders();

      await waitFor(() => expect(screen.getByTestId('auth')).toHaveTextContent('in:u2'));
      await waitFor(() => expect(refreshes).toBe(2));
      await new Promise((resolve) => setTimeout(resolve, 20));
      const tokens = callsTo(fetch, '/sync/commands').map(([, init]) => authOf(init as RequestInit));
      expect(tokens).toEqual(['Bearer tok']);
      expect(await hasPending('u1')).toBe(true);
    });

    it('offline mode: a reconnect that comes back as another user sends nothing', async () => {
      await enqueueCommand({ type: 'ISSUE', payload: { qty: '1' }, userId: 'u1', userName: 'Saif', deviceId: 'd' });
      await saveSnapshot(session as never, resolveDeviceId());
      await settled();
      let refreshes = 0;
      const fetch = stubApi({
        '/auth/refresh': () => {
          refreshes += 1;
          if (refreshes === 1) return Promise.reject(new TypeError('offline'));
          return reply(200, u2);
        },
        '/sync/reference': reply(200, snapshot),
        '/sync/commands': reply(200, { results: [] }),
      });
      renderProviders();

      await waitFor(() => expect(screen.getByTestId('auth')).toHaveTextContent('in:u2:online'));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(refreshes).toBe(2);
      expect(callsTo(fetch, '/sync/commands')).toHaveLength(0);
      expect(await hasPending('u1')).toBe(true);
    });
  });

  it('exposes a transient whole-request 4xx (429) as lastError', async () => {
    await enqueueCommand({ type: 'ISSUE', payload: { qty: '1' }, userId: 'u1', userName: 'Saif', deviceId: 'd' });
    stubApi({
      '/auth/refresh': reply(200, session),
      '/sync/reference': reply(200, snapshot),
      '/sync/commands': reply(429, { code: 'RATE_LIMITED' }),
    });
    renderProviders();
    await waitFor(() => expect(screen.getByTestId('sync')).toHaveTextContent('running:RATE_LIMITED'));
    expect(await hasPending('u1')).toBe(true);
  });

  it('exposes stopped after the server refused the session', async () => {
    await enqueueCommand({ type: 'ISSUE', payload: { qty: '1' }, userId: 'u1', userName: 'Saif', deviceId: 'd' });
    let refreshes = 0;
    stubApi({
      '/auth/refresh': () => { refreshes += 1; return refreshes === 1 ? reply(200, session) : reply(401, { code: 'SESSION_REPLACED' }); },
      '/sync/reference': reply(200, snapshot),
      // An expired token: the refresh then finds the session replaced.
      '/sync/commands': reply(401, { code: 'UNAUTHENTICATED' }),
    });
    renderProviders();
    await waitFor(() => expect(screen.getByTestId('auth')).toHaveTextContent('out:SESSION_REPLACED'));
    expect(screen.getByTestId('sync')).toHaveTextContent('stopped');
    expect(await hasPending('u1')).toBe(true);
  });

  it('gives up a refresh that never settles after 60 s: the engine retries and stops showing syncing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    /** React and fake-indexeddb settle on setImmediate, which stays real. */
    const until = async (check: () => boolean) => {
      for (let i = 0; i < 500; i += 1) {
        if (check()) return;
        await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
      }
      throw new Error('until: condition never held');
    };
    try {
      await enqueueCommand({ type: 'ISSUE', payload: { qty: '1' }, userId: 'u1', userName: 'Saif', deviceId: 'd' });
      let refreshes = 0;
      stubApi({
        '/auth/refresh': (init) => {
          refreshes += 1;
          if (refreshes === 1) return reply(200, session);
          // A half-open connection: no answer, ever, unless the request is aborted.
          return new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
          });
        },
        '/sync/reference': reply(200, snapshot),
        // An expired token, so the engine's call refreshes first.
        '/sync/commands': reply(401, { code: 'UNAUTHENTICATED' }),
      });
      renderProviders();

      await until(() => refreshes === 2 && screen.getByTestId('syncing').textContent === 'syncing');
      await act(async () => { await vi.advanceTimersByTimeAsync(59_999); });
      expect(screen.getByTestId('syncing')).toHaveTextContent('syncing');
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      await until(() => screen.getByTestId('syncing').textContent === 'idle');

      expect(screen.getByTestId('sync')).toHaveTextContent('running:NETWORK');
      // A missing connection is not a refused session: still signed in, entry kept.
      expect(screen.getByTestId('auth')).toHaveTextContent('in:u1');
      expect(await hasPending('u1')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('OfflineProvider: honest connectivity (M13-h, Review Focus 2)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** React and fake-indexeddb settle on setImmediate, which stays real under these fake timers. */
  const until = async (check: () => boolean) => {
    for (let i = 0; i < 500; i += 1) {
      if (check()) return;
      await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
    }
    throw new Error('until: condition never held');
  };
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
  };
  const fakeTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });

  it('a visibilitychange to visible syncs and refreshes a stale cache', async () => {
    const fetch = stubApi({
      '/auth/refresh': reply(200, session),
      '/sync/reference': reply(200, snapshot),
      // A whole-request server error: nothing applied, so the engine itself refreshes nothing.
      '/sync/commands': reply(503, { code: 'INTERNAL' }),
    });
    renderProviders();
    await waitFor(async () => expect(await readReference('u1')).not.toBeNull());
    await waitFor(() => expect(callsTo(fetch, '/sync/reference')).toHaveLength(1));
    // Queued behind the provider's back (no sync triggered), and a cache fetched two hours ago.
    await enqueueCommand({ type: 'ISSUE', payload: { qty: '1' }, userId: 'u1', userName: 'Saif', deviceId: 'd' });
    const cached = await readReference('u1');
    await db.reference.put({ key: 'snapshot', value: { ...cached!, fetchedAt: Date.now() - 2 * 60 * 60 * 1000 } });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(callsTo(fetch, '/sync/commands')).toHaveLength(0);

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });

    await waitFor(() => expect(callsTo(fetch, '/sync/commands')).toHaveLength(1));
    await waitFor(() => expect(callsTo(fetch, '/sync/reference')).toHaveLength(2));
  });

  it('a visibilitychange to visible leaves a fresh cache alone, and a hidden one does nothing', async () => {
    const fetch = stubApi({ '/auth/refresh': reply(200, session), '/sync/reference': reply(200, snapshot) });
    renderProviders();
    await waitFor(() => expect(callsTo(fetch, '/sync/reference')).toHaveLength(1));
    await waitFor(async () => expect(await readReference('u1')).not.toBeNull());
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    visibility.mockReturnValue('visible');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(callsTo(fetch, '/sync/reference')).toHaveLength(1);
  });

  it('while offline, the tick and the backoff ping, and a 200 calls reconnect once', async () => {
    fakeTimers();
    await saveSnapshot(session as never, resolveDeviceId());
    await settled();
    let refreshes = 0;
    let serverUp = false;
    const fetch = stubApi({
      '/auth/refresh': () => {
        refreshes += 1;
        return serverUp ? reply(200, session) : Promise.reject(new TypeError('Failed to fetch'));
      },
      '/health/live': () => (serverUp ? reply(200, { status: 'ok' }) : Promise.reject(new TypeError('Failed to fetch'))),
      '/sync/reference': reply(200, snapshot),
    });
    renderProviders();
    await until(() => screen.getByTestId('auth').textContent === 'in:u1:offline');
    expect(refreshes).toBe(1);
    expect(screen.getByTestId('net')).toHaveTextContent('down');

    // The server stays away: the pings run, nothing else is tried, and the app stays offline. Final review I3: a
    // cold start offline with the browser online re-pings on the backoff too (15 s, 30 s, 60 s), beside the tick.
    await act(async () => { await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS); });
    await settle();
    expect(callsTo(fetch, '/health/live')).toHaveLength(3 + 1);
    expect(refreshes).toBe(1);
    expect(screen.getByTestId('auth')).toHaveTextContent('in:u1:offline');

    // The server answers (the browser never fired `online`): the next ping (the backoff's 5-minute one, before the
    // tick) reconnects, once; the tick after it finds the app online and does not ping.
    serverUp = true;
    const backoffAt = RECHECK_DELAYS_MS.reduce((sum, delay) => sum + delay, 0);
    await act(async () => { await vi.advanceTimersByTimeAsync(backoffAt - SYNC_INTERVAL_MS); });
    await until(() => screen.getByTestId('auth').textContent === 'in:u1:online');
    await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * SYNC_INTERVAL_MS - backoffAt); });
    await settle();
    expect(callsTo(fetch, '/health/live')).toHaveLength(3 + 1 + 1);
    expect(refreshes).toBe(2);
    expect(screen.getByTestId('net')).toHaveTextContent('up');
  });

  it('a NETWORK failure while navigator says online pings, and a failed ping keeps the indicator offline', async () => {
    fakeTimers();
    await enqueueCommand({ type: 'ISSUE', payload: { qty: '1' }, userId: 'u1', userName: 'Saif', deviceId: 'd' });
    let refreshes = 0;
    // Up at boot, then gone: the phone keeps its connection, the server stops answering.
    let serverUp = true;
    const down = () => Promise.reject(new TypeError('Failed to fetch'));
    const fetch = stubApi({
      '/auth/refresh': () => {
        refreshes += 1;
        return refreshes === 1 || serverUp ? reply(200, session) : down();
      },
      '/health/live': () => (serverUp ? reply(200, { status: 'ok' }) : down()),
      '/sync/reference': () => (serverUp ? reply(200, snapshot) : down()),
      '/sync/commands': (init) => {
        if (!serverUp) return down();
        const { commands } = JSON.parse(init.body as string) as { commands: { id: string }[] };
        return reply(200, { results: commands.map((c) => ({ id: c.id, status: 'APPLIED', resultId: 'm' })) });
      },
    });
    serverUp = false;
    renderProviders();

    // The boot sync fails with NETWORK while the browser says online: one failed ping is not enough (fix round 1)...
    await until(() => callsTo(fetch, '/health/live').length === 1);
    await settle();
    expect(screen.getByTestId('auth')).toHaveTextContent('in:u1:online');
    // ...the second, about 3 s later, fails too, so offline it is, and the state is AuthProvider's (the session is
    // kept, in offline mode).
    await act(async () => { await vi.advanceTimersByTimeAsync(PING_CONFIRM_MS); });
    await until(() => screen.getByTestId('auth').textContent === 'in:u1:offline');
    expect(callsTo(fetch, '/health/live').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByTestId('net')).toHaveTextContent('down');

    // No flapping: backoff retries and ticks while the server stays away never show online.
    const seen = new Set<string>();
    for (let i = 0; i < 6; i += 1) {
      await act(async () => { await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS / 2); });
      await settle();
      seen.add(screen.getByTestId('net').textContent ?? '');
      seen.add(screen.getByTestId('auth').textContent ?? '');
    }
    expect([...seen].sort()).toEqual(['down', 'in:u1:offline']);
    expect(await hasPending('u1')).toBe(true);

    // The server answers again: back online on its own, no reload, and the queue drains.
    serverUp = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(SYNC_INTERVAL_MS); });
    await until(() => screen.getByTestId('auth').textContent === 'in:u1:online');
    await until(() => screen.getByTestId('net').textContent === 'up');
    for (let i = 0; i < 50 && (await hasPending('u1')); i += 1) await settle();
    expect(await hasPending('u1')).toBe(false);
  });

  it('a NETWORK failure with a server that answers the ping stays online', async () => {
    await enqueueCommand({ type: 'ISSUE', payload: { qty: '1' }, userId: 'u1', userName: 'Saif', deviceId: 'd' });
    const fetch = stubApi({
      '/auth/refresh': reply(200, session),
      '/health/live': reply(200, { status: 'ok' }),
      '/sync/reference': reply(200, snapshot),
      '/sync/commands': () => Promise.reject(new TypeError('Failed to fetch')),
    });
    renderProviders();
    await waitFor(() => expect(callsTo(fetch, '/health/live')).toHaveLength(1));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
    expect(screen.getByTestId('auth')).toHaveTextContent('in:u1:online');
    expect(screen.getByTestId('net')).toHaveTextContent('up');
  });

  it('exposes lastRefreshedAt (the device-clock fetchedAt) and oldestPendingAt', async () => {
    const old = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    await db.outbox.put({ id: 'c-old', type: 'ISSUE', payload: {}, createdAt: old, userId: 'u1', userName: 'Saif', deviceId: 'd' });
    await db.outbox.put({ id: 'c-new', type: 'ISSUE', payload: {}, createdAt: new Date().toISOString(), userId: 'u1', userName: 'Saif', deviceId: 'd' });
    let seen: { lastRefreshedAt: number | null; oldestPendingAt: number | null } | null = null;
    function Meta() {
      const sync = useOffline();
      seen = sync ? { lastRefreshedAt: sync.lastRefreshedAt, oldestPendingAt: sync.oldestPendingAt } : null;
      return null;
    }
    // The server is reachable but /sync/commands is not answered here: nothing drains the queue.
    stubApi({
      '/auth/refresh': reply(200, session),
      '/sync/reference': reply(200, snapshot),
      '/sync/commands': reply(503, { code: 'INTERNAL' }),
    });
    const before = Date.now();
    render(<AuthProvider><OfflineProvider><Meta /></OfflineProvider></AuthProvider>);
    await waitFor(() => expect(seen?.lastRefreshedAt).not.toBeNull());
    const cached = await readReference('u1');
    expect(seen!.lastRefreshedAt).toBe(cached!.fetchedAt);
    expect(seen!.lastRefreshedAt).toBeGreaterThanOrEqual(before);
    expect(seen!.oldestPendingAt).toBe(Date.parse(old));
  });
});

describe('OfflineProvider while the password must change (M8 Task 10, Review Focus 1)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const flagged = { ...session, user: { ...session.user, mustChangePassword: true } };
  const changed = { ...session, accessToken: 'tok-new', user: { ...session.user, locale: 'en' as const, mustChangePassword: false } };

  function GateProbe() {
    const { session: s, acceptSession } = useAuth();
    return (
      <>
        <p data-testid="flag">{s ? String(s.user.mustChangePassword ?? false) : 'out'}</p>
        <button type="button" onClick={() => acceptSession(changed)}>changed</button>
      </>
    );
  }
  const renderGate = () => render(<AuthProvider><OfflineProvider><GateProbe /></OfflineProvider></AuthProvider>);

  it('sends nothing while the session is flagged, then syncs the kept outbox once the password is changed', async () => {
    await enqueueCommand({ type: 'ISSUE', payload: { qty: '1' }, userId: 'u1', userName: 'Saif', deviceId: 'd' });
    const fetch = stubApi({
      '/auth/refresh': reply(200, flagged),
      '/sync/reference': reply(200, snapshot),
      '/sync/commands': (init) => {
        const { commands } = JSON.parse(init.body as string) as { commands: { id: string }[] };
        return reply(200, { results: commands.map((c) => ({ id: c.id, status: 'APPLIED', resultId: 'm' })) });
      },
    });
    renderGate();
    await waitFor(() => expect(screen.getByTestId('flag')).toHaveTextContent('true'));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(callsTo(fetch, '/sync/commands')).toHaveLength(0);
    expect(callsTo(fetch, '/sync/reference')).toHaveLength(0);
    expect(await hasPending('u1')).toBe(true);

    act(() => { screen.getByRole('button', { name: 'changed' }).click(); });
    await waitFor(() => expect(callsTo(fetch, '/sync/commands')).toHaveLength(1));
    expect((callsTo(fetch, '/sync/commands')[0]?.[1]?.headers as Record<string, string>).authorization).toBe('Bearer tok-new');
    await waitFor(async () => expect(await hasPending('u1')).toBe(false));
  });

  it('a push refused PASSWORD_CHANGE_REQUIRED keeps the outbox, files no issue and flags the session', async () => {
    await enqueueCommand({ type: 'ISSUE', payload: { qty: '1' }, userId: 'u1', userName: 'Saif', deviceId: 'd' });
    await enqueueCommand({ type: 'ISSUE', payload: { qty: '2' }, userId: 'u1', userName: 'Saif', deviceId: 'd' });
    const fetch = stubApi({
      '/auth/refresh': reply(200, session),
      '/sync/reference': reply(200, snapshot),
      '/sync/commands': reply(403, { code: 'PASSWORD_CHANGE_REQUIRED' }),
    });
    renderGate();
    await waitFor(() => expect(screen.getByTestId('flag')).toHaveTextContent('true'));
    expect(callsTo(fetch, '/sync/commands')).toHaveLength(1);
    expect(await hasPending('u1')).toBe(true);
    expect(await listIssues('u1')).toEqual([]);
  });
});
