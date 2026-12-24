import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { alertCountsOf } from '../test/alertFixtures';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { COMPANY_ZONE } from '../test/timeZone';
import { AlertBanner, resetAlertBannerStore } from './AlertBanner';
import { AnnounceContext } from './ui/LiveAnnouncer';

const session = reply(200, {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'STORES_MANAGER', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'X', defaultLocale: 'en', timezone: COMPANY_ZONE },
});
const rows = (type: string, n: number) => Array.from({ length: n }, () => ({ type, projectId: 'p', projectName: 'P' }));
const alerts = (n: number) => reply(200, alertCountsOf(rows('MIN_QTY', n)));
const mixed = (urgent: number, followUps: number) => reply(200, alertCountsOf([...rows('MIN_QTY', urgent), ...rows('PRICE_PENDING', followUps)]));

describe('AlertBanner announcements', () => {
  beforeEach(async () => {
    localStorage.clear();
    resetAlertBannerStore();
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
    expect(await screen.findByTestId('alert-banner')).toHaveTextContent('2 urgent alerts');
    expect(announce).not.toHaveBeenCalled();

    // A rise to 3 is announced, once.
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(screen.getByTestId('alert-banner')).toHaveTextContent('3 urgent alerts'));
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenLastCalledWith('3 urgent alerts');

    // A fall to 1, then the same 1 again: nothing more.
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(screen.getByTestId('alert-banner')).toHaveTextContent('1 urgent alert'));
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(callsTo(mock, '/alerts?only=counts')).toHaveLength(4));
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
    expect(await screen.findByTestId('alert-banner')).toHaveTextContent('2 urgent alerts');
    await userEvent.click(screen.getByText('go'));
    await new Promise((r) => setTimeout(r, 20));
    expect(announce).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(screen.getByTestId('alert-banner')).toHaveTextContent('5 urgent alerts'));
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
            <AlertBanner />
            <Routes>
              <Route path="/a" element={<Go />} />
              <Route path="/b" element={<p>b</p>} />
            </Routes>
          </MemoryRouter>
        </AnnounceContext.Provider>
      </AuthProvider>,
    );
    expect(await screen.findByTestId('alert-banner-more')).toHaveTextContent('2 more to check');
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(screen.getByTestId('alert-banner-more')).toHaveTextContent('9 more to check'));
    expect(callsTo(mock, '/alerts?only=counts')).toHaveLength(2);
    expect(announce).not.toHaveBeenCalled();
  });
});

describe('AlertBanner tiers', () => {
  beforeEach(async () => {
    localStorage.clear();
    resetAlertBannerStore();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  const show = (list: { type: string }[]) => {
    const mock = stubApi({ '/auth/refresh': session, '/alerts': reply(200, alertCountsOf(list)) });
    render(<AuthProvider><MemoryRouter><AlertBanner /></MemoryRouter></AuthProvider>);
    return mock;
  };

  it('only follow-ups: no bar at all', async () => {
    const mock = show(rows('PRICE_PENDING', 246));
    await waitFor(() => expect(callsTo(mock, '/alerts?only=counts')).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('alert-banner')).not.toBeInTheDocument();
    expect(screen.queryByTestId('alert-banner-unknown')).not.toBeInTheDocument();
  });

  it('2 shortages and 246 prices to enter: red, "2 urgent alerts", and "246 more to check" as its own element', async () => {
    show([...rows('MIN_QTY', 2), ...rows('PRICE_PENDING', 246)]);
    const banner = await screen.findByTestId('alert-banner');
    expect(banner.className).toContain('bg-danger-700');
    expect(banner).toHaveTextContent('2 urgent alerts');
    expect(banner).not.toHaveTextContent('248');
    const more = within(banner).getByTestId('alert-banner-more');
    expect(more).toHaveTextContent('246 more to check');
    expect(more.textContent).toBe('246 more to check');
    expect(banner).toHaveAttribute('href', '/alerts');
  });

  it('counts above 999 are grouped by the number formatter', async () => {
    show([...rows('MIN_QTY', 1234), ...rows('PRICE_PENDING', 1001)]);
    const banner = await screen.findByTestId('alert-banner');
    expect(banner).toHaveTextContent('1,234 urgent alerts');
    expect(within(banner).getByTestId('alert-banner-more')).toHaveTextContent('1,001 more to check');
  });

  it('urgent alone: red, with no "more to check"', async () => {
    show(rows('TRANSFER_SHORT', 1));
    const banner = await screen.findByTestId('alert-banner');
    expect(banner).toHaveTextContent('1 urgent alert');
    expect(within(banner).queryByTestId('alert-banner-more')).not.toBeInTheDocument();
  });

  it('no urgent but alerts to check: an amber bar counting only those', async () => {
    show([...rows('EXPIRY_SOON', 2), ...rows('PLAN_REACHED', 1), ...rows('PRICE_PENDING', 40)]);
    const banner = await screen.findByTestId('alert-banner');
    expect(banner.className).toContain('bg-warning-50');
    expect(banner.className).toContain('text-warning-700');
    expect(banner.className).not.toContain('danger');
    expect(banner).toHaveTextContent('3 alerts to check');
  });

  it('Arabic: the urgent bar and the rest in their plural forms', async () => {
    await setLocale('ar');
    show([...rows('MIN_QTY', 2), ...rows('PRICE_PENDING', 246)]);
    const banner = await screen.findByTestId('alert-banner');
    expect(banner).toHaveTextContent('تنبيهان عاجلان');
    expect(within(banner).getByTestId('alert-banner-more')).toHaveTextContent('246 تنبيها آخر للمراجعة');
  });
});
