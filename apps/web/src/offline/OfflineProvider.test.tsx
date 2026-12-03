import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { initI18n } from '../i18n';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { OfflineProvider } from './OfflineProvider';
import { enqueueCommand, hasPending } from './outbox';
import { readReference } from './reference';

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
  const { session: s, notice } = useAuth();
  return <p data-testid="auth">{s ? `in:${s.user.id}` : `out:${notice ?? 'none'}`}</p>;
}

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
});
