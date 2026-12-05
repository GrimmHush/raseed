import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { AlertBanner, resetAlertBannerStore } from '../components/AlertBanner';
import { initI18n, setLocale } from '../i18n';
import { callsTo, reply, stubApi } from '../test/stubApi';
import { COMPANY_ZONE } from '../test/timeZone';
import { Alerts } from './Alerts';

const session = reply(200, {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'STORES_MANAGER', locale: 'en', homeProjectId: null },
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: COMPANY_ZONE },
});
const base = { projectId: 'p1', projectName: 'Westlands' };
const ALERTS = [
  { type: 'MIN_QTY', ...base, itemId: 'i1', itemCode: 'CEM', itemNameEn: 'Cement', itemNameAr: 'أسمنت', qty: '1234.5', threshold: '2000' },
  { type: 'EXPIRY_SOON', ...base, itemId: 'i2', itemCode: 'ADH', itemNameEn: 'Adhesive', itemNameAr: null, movementId: 'm1', date: '2026-11-19' },
  { type: 'TRANSFER_OVERDUE', ...base, transferId: 't1', date: '2026-11-18' },
  { type: 'PLAN_EXCEEDED', ...base, itemId: 'i1', itemCode: 'CEM', planLineId: 'l1', qty: '10' },
  { type: 'EDIT_REQUESTS_PENDING', projectId: null, projectName: null, qty: '3' },
];
const body = (alerts: unknown[]) => reply(200, { alerts, counts: {} });

describe('alerts', () => {
  beforeEach(async () => {
    localStorage.clear();
    resetAlertBannerStore();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('banner hidden at zero, red with the count otherwise', async () => {
    const mock = stubApi({ '/auth/refresh': session, '/alerts': body([]) });
    const { unmount } = render(<AuthProvider><MemoryRouter><AlertBanner /></MemoryRouter></AuthProvider>);
    await waitFor(() => expect(callsTo(mock, '/alerts')).toHaveLength(1));
    expect(screen.queryByTestId('alert-banner')).not.toBeInTheDocument();
    unmount();

    stubApi({ '/auth/refresh': session, '/alerts': body(ALERTS) });
    render(<AuthProvider><MemoryRouter><AlertBanner /></MemoryRouter></AuthProvider>);
    const banner = await screen.findByTestId('alert-banner');
    expect(banner).toHaveTextContent('5 alerts need attention');
    expect(banner.className).toContain('bg-danger-700');
    expect(banner).toHaveAttribute('href', '/alerts');
  });

  it('refetches on route change and drops a stale answer', async () => {
    let n = 0;
    const resolvers: Array<() => void> = [];
    const mock = stubApi({
      '/auth/refresh': session,
      '/alerts': () => {
        n += 1;
        return n === 1
          ? ({ ok: true, status: 200, headers: new Headers(), json: () => new Promise((r) => resolvers.push(() => r({ alerts: ALERTS, counts: {} }))) } as never)
          : body([ALERTS[0]]);
      },
    });
    function Go() { const nav = useNavigate(); return <button onClick={() => void nav('/x')}>go</button>; }
    render(<AuthProvider><MemoryRouter><AlertBanner /><Go /></MemoryRouter></AuthProvider>);
    await waitFor(() => expect(callsTo(mock, '/alerts')).toHaveLength(1));
    await userEvent.click(screen.getByText('go'));
    expect(await screen.findByTestId('alert-banner')).toHaveTextContent('1 alert needs attention');
    resolvers.forEach((r) => r());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('alert-banner')).toHaveTextContent('1 alert needs attention');
  });

  it('a failed refetch keeps the last known count; a first-load failure shows a muted marker', async () => {
    let fail = false;
    const mock = stubApi({
      '/auth/refresh': session,
      '/alerts': () => (fail ? reply(500, { code: 'INTERNAL' }) : body([ALERTS[0]!, ALERTS[1]!, ALERTS[2]!])),
    });
    function Go() { const nav = useNavigate(); return <button onClick={() => void nav('/x')}>go</button>; }
    render(<AuthProvider><MemoryRouter><AlertBanner /><Go /></MemoryRouter></AuthProvider>);
    expect(await screen.findByTestId('alert-banner')).toHaveTextContent('3 alerts');
    fail = true;
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(callsTo(mock, '/alerts')).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('alert-banner')).toHaveTextContent('3 alerts');
  });

  it('first-load failure shows a muted could-not-check marker', async () => {
    stubApi({ '/auth/refresh': session, '/alerts': reply(500, { code: 'INTERNAL' }) });
    render(<AuthProvider><MemoryRouter><AlertBanner /></MemoryRouter></AuthProvider>);
    const marker = await screen.findByTestId('alert-banner-unknown');
    expect(marker).toHaveAttribute('href', '/alerts');
    expect(marker.className).not.toContain('red');
    expect(screen.queryByTestId('alert-banner')).not.toBeInTheDocument();
  });

  it('a remounted banner starts from the last known total', async () => {
    let n = 0;
    stubApi({
      '/auth/refresh': session,
      '/alerts': () => (++n === 1 ? body(ALERTS) : (new Promise(() => {}) as never)),
    });
    function Go() { const nav = useNavigate(); return <button onClick={() => void nav('/b')}>go</button>; }
    // Two routes, two header instances: navigating remounts the banner, as every screen's AppShell does.
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/a']}>
          <Routes>
            <Route path="/a" element={<><AlertBanner /><Go /></>} />
            <Route path="/b" element={<AlertBanner />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );
    await screen.findByTestId('alert-banner');
    await userEvent.click(screen.getByText('go'));
    // The second read never settles, so the count shown is the carried-over one.
    expect(screen.getByTestId('alert-banner')).toHaveTextContent('5 alerts');
  });

  it('one user count is never shown to the next user who signs in', async () => {
    const userB = reply(200, {
      accessToken: 't2',
      user: { id: 'u2', name: 'Omar', role: 'STORES_MANAGER', locale: 'en', homeProjectId: null },
      company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: COMPANY_ZONE },
    });
    let signedB = false;
    stubApi({
      '/auth/refresh': session,
      '/auth/logout': reply(204),
      '/auth/login': () => { signedB = true; return userB; },
      '/alerts': () => (signedB ? reply(500, { code: 'INTERNAL' }) : body(ALERTS)),
    });
    function Controls() {
      const { logout, login } = useAuth();
      return (
        <>
          <button onClick={() => void logout()}>out</button>
          <button onClick={() => void login({ email: 'b@x.co', password: 'pw' } as never)}>in</button>
        </>
      );
    }
    render(<AuthProvider><MemoryRouter><AlertBanner /><Controls /></MemoryRouter></AuthProvider>);
    expect(await screen.findByTestId('alert-banner')).toHaveTextContent('5 alerts');
    await userEvent.click(screen.getByText('out'));
    await waitFor(() => expect(screen.queryByTestId('alert-banner')).not.toBeInTheDocument());
    await userEvent.click(screen.getByText('in'));
    expect(await screen.findByTestId('alert-banner-unknown')).toBeInTheDocument();
    expect(screen.queryByTestId('alert-banner')).not.toBeInTheDocument();
  });

  function openPage(alerts: unknown[]) {
    stubApi({ '/auth/refresh': session, '/alerts': body(alerts) });
    render(<AuthProvider><MemoryRouter initialEntries={['/alerts']}><Routes><Route path="/alerts" element={<Alerts />} /></Routes></MemoryRouter></AuthProvider>);
  }

  it('has one page heading', async () => {
    openPage(ALERTS);
    await screen.findAllByTestId('alert-group');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('page groups by type with translated headings and links', async () => {
    openPage(ALERTS);
    const groups = await screen.findAllByTestId('alert-group');
    expect(groups.map((g) => within(g).getByRole('heading').textContent)).toEqual([
      'Below minimum quantity(1)', 'Expiring soon(1)', 'Plan exceeded(1)', 'Transfer not received(1)', 'Edit requests awaiting approval(1)',
    ]);
    const hrefs = screen.getAllByTestId('alert-row').map((r) => within(r).getByRole('link').getAttribute('href'));
    // A plan alert opens the plan of ITS project (the page preselects it from the query).
    expect(hrefs).toEqual(['/items/i1/card', '/items/i2/card', '/plan?projectId=p1', '/transfers/t1', '/edit-requests']);
    const min = groups[0]!;
    expect(min).toHaveTextContent('Quantity: 1,234.5');
    expect(min).toHaveTextContent('Minimum: 2,000');
    expect(min).toHaveTextContent('CEM Cement');
  });

  it('shows the Arabic item name in the Arabic UI with English fallback', async () => {
    await setLocale('ar');
    openPage(ALERTS.slice(0, 2));
    expect(await screen.findByText('CEM أسمنت')).toBeInTheDocument();
    expect(screen.getByText('ADH Adhesive')).toBeInTheDocument();
  });

  it('plan rows label the quantity as planned, not minimum', async () => {
    openPage([{ type: 'PLAN_EXCEEDED', ...base, itemId: 'i1', itemCode: 'CEM', planLineId: 'l1', qty: '12', threshold: '10' }]);
    const row = await screen.findByTestId('alert-row');
    expect(row).toHaveTextContent('Planned: 10');
    expect(row).not.toHaveTextContent('Minimum');
  });

  it('expiry date shown as the company-zone day', async () => {
    openPage([ALERTS[1]!]);
    const row = await screen.findByTestId('alert-row');
    expect(row).toHaveTextContent('Date: 2026-11-19');
  });

  it('an unknown future alert type renders a generic row instead of crashing', async () => {
    openPage([{ type: 'FUTURE_THING', projectId: null, projectName: null }, ALERTS[0]]);
    const rows = await screen.findAllByTestId('alert-row');
    expect(rows).toHaveLength(2);
    expect(screen.getByText(/Other alert \(FUTURE_THING\)/)).toBeInTheDocument();
  });
});
