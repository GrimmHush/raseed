import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useKnownAlertCounts } from '../auth/alertStore';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { alertCountsOf } from '../test/alertFixtures';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { COMPANY_ZONE } from '../test/timeZone';
import { AlertWatch, resetAlertWatchStore } from './AlertWatch';
import { AnnounceContext } from './ui/LiveAnnouncer';

const session = reply(200, {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'STORES_MANAGER', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'X', defaultLocale: 'en', timezone: COMPANY_ZONE },
});
const rows = (type: string, n: number) => Array.from({ length: n }, () => ({ type, projectId: 'p', projectName: 'P' }));
const alerts = (n: number) => reply(200, alertCountsOf(rows('MIN_QTY', n)));
const mixed = (urgent: number, followUps: number) => reply(200, alertCountsOf([...rows('MIN_QTY', urgent), ...rows('PRICE_PENDING', followUps)]));

/** What the watch read, as the navigation's counts get it. */
function Counts() {
  const counts = useKnownAlertCounts(useAuth().session);
  return counts && <p data-testid="counts">urgent {counts.urgent}, follow-ups {counts.followUp}</p>;
}

describe('AlertWatch announcements', () => {
  beforeEach(async () => {
    localStorage.clear();
    resetAlertWatchStore();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('announces when the urgent count rises, not on first render or a fall', async () => {
    const counts = [2, 3, 1, 1];
    let n = 0;
    const mock = stubApi({ '/auth/refresh': session, '/alerts': () => alerts(counts[n++]!) });
    const announce = vi.fn();
    function Go({ to }: { to: string }) { const nav = useNavigate(); return <button onClick={() => void nav(to)}>go</button>; }
    // One watch across the navigations (each one rereads the count).
    render(
      <AuthProvider>
        <AnnounceContext.Provider value={announce}>
          <MemoryRouter initialEntries={['/a']}>
            <><AlertWatch /><Counts /></>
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
    expect(await screen.findByTestId('counts')).toHaveTextContent('urgent 2');
    expect(announce).not.toHaveBeenCalled();

    // A rise to 3 is announced, once.
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(screen.getByTestId('counts')).toHaveTextContent('urgent 3'));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenLastCalledWith('3 urgent alerts');

    // A fall to 1, then the same 1 again: nothing more.
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(screen.getByTestId('counts')).toHaveTextContent('urgent 1'));
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(callsTo(mock, '/alerts?only=counts')).toHaveLength(4));
    await new Promise((r) => setTimeout(r, 20));
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('a remounted watch does not announce the count it carried over, only a later rise', async () => {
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
              <Route path="/a" element={<><><AlertWatch /><Counts /></><Go to="/b" /></>} />
              <Route path="/b" element={<><><AlertWatch /><Counts /></><Go to="/c" /></>} />
              <Route path="/c" element={<><AlertWatch /><Counts /></>} />
            </Routes>
          </MemoryRouter>
        </AnnounceContext.Provider>
      </AuthProvider>,
    );
    expect(await screen.findByTestId('counts')).toHaveTextContent('urgent 2');
    await userEvent.click(screen.getByText('go'));
    await new Promise((r) => setTimeout(r, 20));
    expect(announce).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(screen.getByTestId('counts')).toHaveTextContent('urgent 5'));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenLastCalledWith('5 urgent alerts');
  });

  it('a rise in follow-ups alone is not announced', async () => {
    const reads = [mixed(1, 2), mixed(1, 9)];
    let n = 0;
    const mock = stubApi({ '/auth/refresh': session, '/alerts': () => reads[n++]! });
    const announce = vi.fn();
    function Go() { const nav = useNavigate(); return <button onClick={() => void nav('/b')}>go</button>; }
    render(
      <AuthProvider>
        <AnnounceContext.Provider value={announce}>
          <MemoryRouter initialEntries={['/a']}>
            <><AlertWatch /><Counts /></>
            <Routes>
              <Route path="/a" element={<Go />} />
              <Route path="/b" element={<p>b</p>} />
            </Routes>
          </MemoryRouter>
        </AnnounceContext.Provider>
      </AuthProvider>,
    );
    expect(await screen.findByTestId('counts')).toHaveTextContent('follow-ups 2');
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(screen.getByTestId('counts')).toHaveTextContent('follow-ups 9'));
    expect(callsTo(mock, '/alerts?only=counts')).toHaveLength(2);
    expect(announce).not.toHaveBeenCalled();
  });
});
