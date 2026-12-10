import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { initI18n } from '../i18n';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { resolveDeviceId } from '../auth/deviceId';
import { OfflineProvider, useOffline } from './OfflineProvider';
import { enqueueCommand, hasPending, listIssues } from './outbox';
import { readReference } from './reference';
import { saveSnapshot, settled } from './session';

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
