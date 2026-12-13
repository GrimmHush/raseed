import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { db } from '../offline/db';
import { OfflineProvider } from '../offline/OfflineProvider';
import { enqueueCommand, notifyOutboxChange } from '../offline/outbox';
import { reply, stubApi } from '../test/stubApi';
import { SyncIndicator } from './SyncIndicator';
import { AnnounceContext } from './ui/LiveAnnouncer';

const session = {
  accessToken: 'tok',
  user: { id: 'u1', name: 'Saif', role: 'STOREKEEPER', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'X', defaultLocale: 'en', timezone: 'Asia/Riyadh' },
};

async function seed(n: number, userId = 'u1', userName = 'Saif') {
  for (let i = 0; i < n; i += 1) {
    await enqueueCommand({ type: 'ISSUE', payload: { qty: '1' }, userId, userName, deviceId: 'd' });
  }
}

function renderIndicator() {
  return render(
    <AuthProvider>
      <OfflineProvider>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<SyncIndicator />} />
            <Route path="/sync" element={<p>sync page</p>} />
          </Routes>
        </MemoryRouter>
      </OfflineProvider>
    </AuthProvider>,
  );
}

describe('SyncIndicator (D-046)', () => {
  let onLine: boolean;
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    onLine = false;
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => onLine);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows offline and "3 waiting to sync", with no badge while there are no issues', async () => {
    await seed(3);
    await seed(2, 'u2', 'Ali');
    stubApi({ '/auth/refresh': reply(200, session) });
    renderIndicator();
    await waitFor(() => expect(screen.getByTestId('sync-pending')).toHaveTextContent('3 waiting to sync'));
    expect(screen.getByTestId('sync-status')).toHaveTextContent('Offline');
    expect(screen.queryByTestId('sync-issues')).toBeNull();
  });

  it('shows a warning badge with the user’s issues, and opens /sync', async () => {
    const [mine] = await Promise.all([enqueueCommand({ type: 'ISSUE', payload: {}, userId: 'u1', userName: 'Saif', deviceId: 'd' })]);
    await db.outbox.delete(mine.id);
    await db.issues.put({ id: mine.id, command: mine, userId: 'u1', code: 'INSUFFICIENT_STOCK', createdAt: mine.createdAt });
    await db.issues.put({ id: 'x', command: { ...mine, id: 'x', userId: 'u2' }, userId: 'u2', code: 'FORBIDDEN', createdAt: mine.createdAt });
    stubApi({ '/auth/refresh': reply(200, session) });
    renderIndicator();

    const badge = await screen.findByTestId('sync-issues');
    expect(badge).toHaveTextContent('1 sync issue');
    expect(badge.firstElementChild?.className).toContain('warning');
    await userEvent.click(badge);
    expect(await screen.findByText('sync page')).toBeInTheDocument();
  });

  it('shows online once the device has a connection, and updates when an entry is queued', async () => {
    onLine = true;
    stubApi({
      '/auth/refresh': reply(200, session),
      // The engine syncs at once online; the server is unreachable here, so the entry stays queued.
      '/sync/reference': reply(503, {}),
      '/sync/commands': reply(503, {}),
    });
    renderIndicator();
    await waitFor(() => expect(screen.getByTestId('sync-status')).toHaveTextContent('Online'));
    // a token shade that exists (success-500 would render no colour)
    expect(screen.getByTestId('sync-status').previousElementSibling).toHaveClass('bg-success-600');
    expect(screen.queryByTestId('sync-pending')).toBeNull();
    await seed(1);
    await waitFor(() => expect(screen.getByTestId('sync-pending')).toHaveTextContent('1 waiting to sync'));
  });

  it('announces offline and synced transitions once', async () => {
    onLine = true;
    stubApi({
      '/auth/refresh': reply(200, session),
      // Unreachable: the queued entries stay queued until the test drains them.
      '/sync/reference': reply(503, {}),
      '/sync/commands': reply(503, {}),
    });
    const announce = vi.fn();
    render(
      <AuthProvider>
        <OfflineProvider>
          <AnnounceContext.Provider value={announce}>
            <MemoryRouter><SyncIndicator /></MemoryRouter>
          </AnnounceContext.Provider>
        </OfflineProvider>
      </AuthProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('sync-status')).toHaveTextContent('Online'));
    await seed(2);
    await waitFor(() => expect(screen.getByTestId('sync-pending')).toHaveTextContent('2 waiting to sync'));
    // Mounting online, and entries joining the queue, say nothing.
    expect(announce).not.toHaveBeenCalled();

    onLine = false;
    act(() => { window.dispatchEvent(new Event('offline')); });
    await waitFor(() => expect(screen.getByTestId('sync-status')).toHaveTextContent('Offline'));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenLastCalledWith('You are offline. New entries are kept on this device and sync later.');

    // Back online with entries still queued: not yet synced.
    onLine = true;
    act(() => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(screen.getByTestId('sync-status')).toHaveTextContent('Online'));
    expect(announce).toHaveBeenCalledTimes(1);

    // The queue drains online (as an applied sync batch does, then notifies): synced, said once.
    await db.outbox.clear();
    notifyOutboxChange();
    await waitFor(() => expect(screen.queryByTestId('sync-pending')).toBeNull());
    expect(announce).toHaveBeenCalledTimes(2);
    expect(announce).toHaveBeenLastCalledWith('All entries are synced.');

    // Nothing changes: nothing more is said.
    act(() => { window.dispatchEvent(new Event('online')); });
    await new Promise((r) => setTimeout(r, 20));
    expect(announce).toHaveBeenCalledTimes(2);
  });

  it('does not say "synced" when the queue drained into sync issues', async () => {
    onLine = true;
    stubApi({
      '/auth/refresh': reply(200, session),
      '/sync/reference': reply(503, {}),
      '/sync/commands': reply(503, {}),
    });
    const announce = vi.fn();
    render(
      <AuthProvider>
        <OfflineProvider>
          <AnnounceContext.Provider value={announce}>
            <MemoryRouter><SyncIndicator /></MemoryRouter>
          </AnnounceContext.Provider>
        </OfflineProvider>
      </AuthProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('sync-status')).toHaveTextContent('Online'));
    const entry = await enqueueCommand({ type: 'ISSUE', payload: {}, userId: 'u1', userName: 'Saif', deviceId: 'd' });
    await waitFor(() => expect(screen.getByTestId('sync-pending')).toHaveTextContent('1 waiting to sync'));
    // The server refused it: it leaves the queue as a sync issue, as the engine does.
    await db.outbox.delete(entry.id);
    await db.issues.put({ id: entry.id, command: entry, userId: 'u1', code: 'INSUFFICIENT_STOCK', createdAt: entry.createdAt });
    notifyOutboxChange();
    await screen.findByTestId('sync-issues');
    expect(screen.queryByTestId('sync-pending')).toBeNull();
    expect(announce).not.toHaveBeenCalled();
  });

  async function seedAged(hours: number) {
    const createdAt = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
    await db.outbox.put({ id: `aged-${hours}`, type: 'ISSUE', payload: {}, createdAt, userId: 'u1', userName: 'Saif', deviceId: 'd' });
    // Newer entries never hide the oldest one's age.
    await seed(1);
  }

  it('warns when the oldest pending entry is over 24 hours old', async () => {
    await seedAged(25);
    stubApi({ '/auth/refresh': reply(200, session) });
    renderIndicator();
    await waitFor(() => expect(screen.getByTestId('sync-pending')).toHaveTextContent('2 waiting to sync'));
    const warning = await screen.findByTestId('sync-age');
    expect(warning).toHaveTextContent('Not synced for over a day');
    expect(warning.firstElementChild?.className).toContain('warning');
  });

  it('is silent about age at 23 hours', async () => {
    await seedAged(23);
    stubApi({ '/auth/refresh': reply(200, session) });
    renderIndicator();
    await waitFor(() => expect(screen.getByTestId('sync-pending')).toHaveTextContent('2 waiting to sync'));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByTestId('sync-age')).toBeNull();
  });

  it('renders the Arabic copy', async () => {
    await seed(3);
    stubApi({ '/auth/refresh': reply(200, { ...session, user: { ...session.user, locale: 'ar' } }) });
    await setLocale('ar');
    renderIndicator();
    await waitFor(() => expect(screen.getByTestId('sync-pending')).toHaveTextContent('3 قيود بانتظار المزامنة'));
    expect(screen.getByTestId('sync-status')).toHaveTextContent('غير متصل');
    cleanup();
    await setLocale('en');
  });
});
