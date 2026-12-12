import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { COMPANY_ZONE } from '../test/timeZone';
import { AlertBanner, resetAlertBannerStore } from './AlertBanner';
import { AnnounceContext } from './ui/LiveAnnouncer';

const session = reply(200, {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'STORES_MANAGER', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'X', defaultLocale: 'en', timezone: COMPANY_ZONE },
});
const alerts = (n: number) => reply(200, { alerts: Array.from({ length: n }, () => ({ type: 'MIN_QTY', projectId: 'p', projectName: 'P' })), counts: {} });

describe('AlertBanner announcements', () => {
  beforeEach(async () => {
    localStorage.clear();
    resetAlertBannerStore();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('announces when the open-alert count rises, not on first render or a fall', async () => {
    const counts = [2, 3, 1, 1];
    let n = 0;
    const mock = stubApi({ '/auth/refresh': session, '/alerts': () => alerts(counts[n++]!) });
    const announce = vi.fn();
    function Go({ to }: { to: string }) { const nav = useNavigate(); return <button onClick={() => void nav(to)}>go</button>; }
    // One banner across the navigations (each one rereads the count).
    render(
      <AuthProvider>
        <AnnounceContext.Provider value={announce}>
          <MemoryRouter initialEntries={['/a']}>
            <AlertBanner />
            <Routes>
              <Route path="/a" element={<Go to="/b" />} />
              <Route path="/b" element={<Go to="/c" />} />
              <Route path="/c" element={<Go to="/d" />} />
              <Route path="/d" element={<p>last</p>} />
            </Routes>
          </MemoryRouter>
        </AnnounceContext.Provider>
      </AuthProvider>,
    );

    // First read: 2. Shown, not announced.
    expect(await screen.findByTestId('alert-banner')).toHaveTextContent('2 alerts');
    expect(announce).not.toHaveBeenCalled();

    // A rise to 3 is announced, once.
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(screen.getByTestId('alert-banner')).toHaveTextContent('3 alerts'));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenLastCalledWith('3 alerts need attention');

    // A fall to 1, then the same 1 again: nothing more.
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(screen.getByTestId('alert-banner')).toHaveTextContent('1 alert'));
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(callsTo(mock, '/alerts')).toHaveLength(4));
    await new Promise((r) => setTimeout(r, 20));
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('a remounted banner does not announce the count it carried over, only a later rise', async () => {
    const counts = [2, 2, 5];
    let n = 0;
    stubApi({ '/auth/refresh': session, '/alerts': () => alerts(counts[n++]!) });
    const announce = vi.fn();
    function Go({ to }: { to: string }) { const nav = useNavigate(); return <button onClick={() => void nav(to)}>go</button>; }
    render(
      <AuthProvider>
        <AnnounceContext.Provider value={announce}>
          <MemoryRouter initialEntries={['/a']}>
            <Routes>
              <Route path="/a" element={<><AlertBanner /><Go to="/b" /></>} />
              <Route path="/b" element={<><AlertBanner /><Go to="/c" /></>} />
              <Route path="/c" element={<AlertBanner />} />
            </Routes>
          </MemoryRouter>
        </AnnounceContext.Provider>
      </AuthProvider>,
    );
    expect(await screen.findByTestId('alert-banner')).toHaveTextContent('2 alerts');
    await userEvent.click(screen.getByText('go'));
    await new Promise((r) => setTimeout(r, 20));
    expect(announce).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(screen.getByTestId('alert-banner')).toHaveTextContent('5 alerts'));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenLastCalledWith('5 alerts need attention');
  });
});
