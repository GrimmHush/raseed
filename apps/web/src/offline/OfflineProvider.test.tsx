import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { initI18n } from '../i18n';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { resolveDeviceId } from '../auth/deviceId';
import { OfflineProvider, useOffline } from './OfflineProvider';
import { enqueueCommand, hasPending } from './outbox';
import { readReference } from './reference';
import { saveSnapshot, settled } from './session';

const session = {
  accessToken: 'tok',
  user: { id: 'u1', name: 'Saif', role: 'STOREKEEPER', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'X', defaultLocale: 'en', timezone: 'Asia/Riyadh' },
};

const snapshot = {
  asOf: new Date().toISOString(),
  company: { name: 'X', timezone: 'Asia/Riyadh', backdateLimitDays: 3, hiddenIssueFields: [] },
  projects: [], projectLists: {}, items: [], customFields: [], balances: [], returnableIssues: [], incomingTransfers: [],
};

function Probe() {
  const { session: s, notice, offline } = useAuth();
  const sync = useOffline();
  return (
    <>
      <p data-testid="auth">{s ? `in:${s.user.id}:${offline ? 'offline' : 'online'}` : `out:${notice ?? 'none'}`}</p>
      <p data-testid="sync">{sync?.stopped ? 'stopped' : 'running'}:{sync?.lastError?.code ?? 'none'}</p>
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

  it('exposes a whole-request 4xx as lastError', async () => {
    await enqueueCommand({ type: 'ISSUE', payload: { qty: '1' }, userId: 'u1', userName: 'Saif', deviceId: 'd' });
    stubApi({
      '/auth/refresh': reply(200, session),
      '/sync/reference': reply(200, snapshot),
      '/sync/commands': reply(422, { code: 'SYNC_BATCH_TOO_LARGE' }),
    });
    renderProviders();
    await waitFor(() => expect(screen.getByTestId('sync')).toHaveTextContent('running:SYNC_BATCH_TOO_LARGE'));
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
});
