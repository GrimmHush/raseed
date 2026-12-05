import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { db } from '../offline/db';
import { OfflineProvider } from '../offline/OfflineProvider';
import { enqueueCommand } from '../offline/outbox';
import { reply, stubApi } from '../test/stubApi';
import { SyncIndicator } from './SyncIndicator';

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
