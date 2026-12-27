import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AlertType } from '@raseed/shared';
import { useKnownAlertCounts } from '../auth/alertStore';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { AlertWatch, resetAlertWatchStore } from '../components/AlertWatch';
import { initI18n, setLocale } from '../i18n';
import { alertCountsOf } from '../test/alertFixtures';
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
/** The watch's own read. */
const counted = (alerts: { type: string }[]) => reply(200, alertCountsOf(alerts));

/** What the watch read, as the navigation's counts get it. */
function Counts() {
  const counts = useKnownAlertCounts(useAuth().session);
  return counts && <p data-testid="counts">urgent {counts.urgent}, rest {counts.attention + counts.followUp}</p>;
}

describe('alerts', () => {
  beforeEach(async () => {
    localStorage.clear();
    resetAlertWatchStore();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('counts what is urgent and what is not, and draws nothing of its own', async () => {
    stubApi({ '/auth/refresh': session, '/alerts': counted(ALERTS) });
    render(<AuthProvider><MemoryRouter><AlertWatch /><Counts /></MemoryRouter></AuthProvider>);
    // MIN_QTY, TRANSFER_OVERDUE and PLAN_EXCEEDED are urgent; EXPIRY_SOON and the edit requests are not.
    expect(await screen.findByTestId('counts')).toHaveTextContent('urgent 3, rest 2');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('refetches on route change and drops a stale answer', async () => {
    let n = 0;
    const resolvers: Array<() => void> = [];
    const mock = stubApi({
      '/auth/refresh': session,
      '/alerts': () => {
        n += 1;
        return n === 1
          ? ({ ok: true, status: 200, headers: new Headers(), json: () => new Promise((r) => resolvers.push(() => r(alertCountsOf(ALERTS)))) } as never)
          : counted([ALERTS[0]!]);
      },
    });
    function Go() { const nav = useNavigate(); return <button onClick={() => void nav('/x')}>go</button>; }
    render(<AuthProvider><MemoryRouter><><AlertWatch /><Counts /></><Go /></MemoryRouter></AuthProvider>);
    await waitFor(() => expect(callsTo(mock, '/alerts?only=counts')).toHaveLength(1));
    await userEvent.click(screen.getByText('go'));
    expect(await screen.findByTestId('counts')).toHaveTextContent('urgent 1');
    resolvers.forEach((r) => r());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('counts')).toHaveTextContent('urgent 1');
  });

  it('a failed refetch keeps the last known counts', async () => {
    let fail = false;
    const mock = stubApi({
      '/auth/refresh': session,
      '/alerts': () => (fail ? reply(500, { code: 'INTERNAL' }) : counted([ALERTS[0]!, ALERTS[1]!, ALERTS[2]!])),
    });
    function Go() { const nav = useNavigate(); return <button onClick={() => void nav('/x')}>go</button>; }
    render(<AuthProvider><MemoryRouter><><AlertWatch /><Counts /></><Go /></MemoryRouter></AuthProvider>);
    expect(await screen.findByTestId('counts')).toHaveTextContent('urgent 2');
    fail = true;
    await userEvent.click(screen.getByText('go'));
    await waitFor(() => expect(callsTo(mock, '/alerts?only=counts')).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('counts')).toHaveTextContent('urgent 2, rest 1');
  });

  it('a failed first read is not "all clear": nothing is known', async () => {
    const mock = stubApi({ '/auth/refresh': session, '/alerts': reply(500, { code: 'INTERNAL' }) });
    render(<AuthProvider><MemoryRouter><AlertWatch /><Counts /></MemoryRouter></AuthProvider>);
    await waitFor(() => expect(callsTo(mock, '/alerts?only=counts')).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('counts')).not.toBeInTheDocument();
  });

  it('a remounted watch starts from the last known total', async () => {
    let n = 0;
    stubApi({
      '/auth/refresh': session,
      '/alerts': () => (++n === 1 ? counted(ALERTS) : (new Promise(() => {}) as never)),
    });
    function Go() { const nav = useNavigate(); return <button onClick={() => void nav('/b')}>go</button>; }
    // Two routes, two header instances: navigating remounts the watch, as every screen's AppShell does.
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/a']}>
          <Routes>
            <Route path="/a" element={<><><AlertWatch /><Counts /></><Go /></>} />
            <Route path="/b" element={<><AlertWatch /><Counts /></>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    );
    await screen.findByTestId('counts');
    await userEvent.click(screen.getByText('go'));
    // The second read never settles, so the count shown is the carried-over one.
    expect(screen.getByTestId('counts')).toHaveTextContent('urgent 3');
  });

  it('one user count is never shown to the next user who signs in', async () => {
    const userB = reply(200, {
      accessToken: 't2',
      user: { id: 'u2', name: 'Omar', role: 'STORES_MANAGER', locale: 'en', homeProjectId: null },
      company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: COMPANY_ZONE },
    });
    let signedB = false;
    const mock = stubApi({
      '/auth/refresh': session,
      '/auth/logout': reply(204),
      '/auth/login': () => { signedB = true; return userB; },
      '/alerts': () => (signedB ? reply(500, { code: 'INTERNAL' }) : counted(ALERTS)),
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
    render(<AuthProvider><MemoryRouter><><AlertWatch /><Counts /></><Controls /></MemoryRouter></AuthProvider>);
    expect(await screen.findByTestId('counts')).toHaveTextContent('urgent 3');
    await userEvent.click(screen.getByText('out'));
    await waitFor(() => expect(screen.queryByTestId('counts')).not.toBeInTheDocument());
    await userEvent.click(screen.getByText('in'));
    await waitFor(() => expect(callsTo(mock, '/alerts?only=counts')).toHaveLength(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('counts')).not.toBeInTheDocument();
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

  it('page groups by tier, then type, with translated headings and links', async () => {
    openPage(ALERTS);
    const groups = await screen.findAllByTestId('alert-group');
    // Tiers most pressing first, each with its own heading; inside a tier, the types in the enum's order.
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Urgent', 'To check', 'Follow-ups']);
    expect(groups.map((g) => within(g).getByRole('heading', { level: 3 }).textContent)).toEqual([
      'Below minimum quantity(1)', 'Plan exceeded(1)', 'Transfer not received(1)', 'Expiring soon(1)', 'Edit requests awaiting approval(1)',
    ]);
    const hrefs = screen.getAllByTestId('alert-row').map((r) => within(r).getByRole('link').getAttribute('href'));
    // A plan alert opens the plan of ITS project, and an item alert the card of ITS project: both pages
    // preselect the project from the query.
    expect(hrefs).toEqual(['/items/i1/card?projectId=p1', '/plan?projectId=p1', '/transfers/t1', '/items/i2/card?projectId=p1', '/edit-requests']);
    const min = groups[0]!;
    expect(min).toHaveTextContent('Quantity: 1,234.5');
    expect(min).toHaveTextContent('Minimum: 2,000');
    expect(min).toHaveTextContent('CEM Cement');
  });

  it('shows the Arabic item name in the Arabic UI with English fallback', async () => {
    await setLocale('ar');
    openPage(ALERTS.slice(0, 2));
    // Code and name are isolated apart, so the Latin code cannot turn the Arabic name round it.
    expect(await screen.findByText('أسمنت')).toBeInTheDocument();
    expect(screen.getByText('CEM').parentElement).toHaveTextContent(/^CEM أسمنت$/);
    expect(screen.getByText('ADH').parentElement).toHaveTextContent(/^ADH Adhesive$/);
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

  // Checklist 01: each alert says what happened, where, and what to do. Exact text, so a missing key (which
  // i18next renders as the key itself) fails.
  it('each alert type says what to do', async () => {
    const TODO: Record<string, string> = {
      MIN_QTY: 'Order more, or transfer stock in from another project.',
      EXPIRY_SOON: 'Issue this stock first, before it expires.',
      EXPIRED: 'Do not issue this stock. Check it and decide whether to dispose of it.',
      PLAN_REACHED:
        "Everything planned has been issued. If more is needed, a stores manager can raise the plan. Further issues are reported as over plan; where the project requires approval, a storekeeper's further issue needs a stores manager's approval.",
      PLAN_EXCEEDED: 'More has been issued than planned. Check the issues, or raise the plan.',
      TRANSFER_OVERDUE:
        'Sent but not yet received. If it has arrived, the receiving project should receive it on the transfer; if not, follow up between the two projects.',
      TRANSFER_SHORT: 'Less arrived than was sent. Check the difference with both projects.',
      PRICE_PENDING: 'Enter each price here. Saving one opens the next.',
      EDIT_REQUESTS_PENDING: 'Open the requests and approve or reject each one.',
      EDIT_REQUESTS_DECIDED: 'Open your requests to read them.',
    };
    const types = Object.values(AlertType);
    expect(Object.keys(TODO).sort()).toEqual([...types].sort());
    openPage(types.map((type) => ({ type, ...base, itemId: 'i1', itemCode: 'CEM', itemNameEn: 'Cement' })));
    const groups = await screen.findAllByTestId('alert-group');
    expect(groups).toHaveLength(types.length);
    for (const type of types) {
      const group = groups.find((g) => g.getAttribute('aria-labelledby') === `alert-h-${type}`)!;
      expect.soft(within(group).getByTestId('alert-todo'), type).toHaveTextContent(TODO[type]!);
    }
  });

  // The overdue alert reaches both ends of the transfer (alerts.service reach: from OR to), so its instruction
  // must name no reader: a sending project's storekeeper must not be told to "ask them".
  it("the overdue-transfer instruction holds for the sending project's storekeeper", async () => {
    const sender = reply(200, {
      accessToken: 't',
      user: { id: 'u', name: 'Saif', role: 'STOREKEEPER', locale: 'en', homeProjectId: 'p0' },
      company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: COMPANY_ZONE },
    });
    stubApi({ '/auth/refresh': sender, '/alerts': body([ALERTS[2]]) });
    render(<AuthProvider><MemoryRouter initialEntries={['/alerts']}><Routes><Route path="/alerts" element={<Alerts />} /></Routes></MemoryRouter></AuthProvider>);
    const todo = await screen.findByTestId('alert-todo');
    expect(todo).not.toHaveTextContent(/ask them/i);
    expect(todo).toHaveTextContent('follow up between the two projects');
  });

  it('says nothing to do for an alert type it does not know', async () => {
    openPage([{ type: 'FUTURE_THING', projectId: null, projectName: null }]);
    await screen.findByTestId('alert-group');
    expect(screen.queryByTestId('alert-todo')).not.toBeInTheDocument();
  });

  it('groups each type by project, in the order the server sent them', async () => {
    const min = (projectId: string, projectName: string, itemId: string) =>
      ({ type: 'MIN_QTY', projectId, projectName, itemId, itemCode: itemId.toUpperCase(), qty: '1', threshold: '2' });
    openPage([min('p1', 'Westlands', 'a'), min('p2', 'Karen', 'b'), min('p1', 'Westlands', 'c'), ALERTS[4]]);
    const groups = await screen.findAllByTestId('alert-group');
    const projects = within(groups[0]!).getAllByTestId('alert-project');
    expect(projects.map((p) => within(p).getByRole('heading', { level: 4 }).textContent)).toEqual(['Westlands', 'Karen']);
    expect(within(projects[0]!).getAllByTestId('alert-row').map((r) => r.textContent?.slice(0, 1))).toEqual(['A', 'C']);
    expect(within(projects[1]!).getAllByTestId('alert-row').map((r) => r.textContent?.slice(0, 1))).toEqual(['B']);
    // The project is the sub-heading now, so the row does not repeat it.
    expect(projects[0]).not.toHaveTextContent('Project:');
    // A company-wide alert has no project: its rows sit under the type with no sub-heading.
    expect(within(groups[1]!).queryByRole('heading', { level: 4 })).not.toBeInTheDocument();
    expect(within(groups[1]!).getAllByTestId('alert-row')).toHaveLength(1);
  });

  it('with no alerts, says there are none open and offers nothing to do', async () => {
    openPage([]);
    const empty = (await screen.findByText('No open alerts')).parentElement!;
    expect(empty).toHaveTextContent('An alert appears here when stock, a plan or a transfer needs attention.');
    expect(within(empty).queryByRole('link')).not.toBeInTheDocument();
    expect(within(empty).queryByRole('button')).not.toBeInTheDocument();
  });

  it('an unknown future alert type renders a generic row instead of crashing', async () => {
    openPage([{ type: 'FUTURE_THING', projectId: null, projectName: null }, ALERTS[0]]);
    const rows = await screen.findAllByTestId('alert-row');
    expect(rows).toHaveLength(2);
    expect(screen.getByText(/Other alert \(FUTURE_THING\)/)).toBeInTheDocument();
  });

  it('each tier takes its own tone: red urgent, amber to check, plain follow-ups', async () => {
    openPage([ALERTS[0], ALERTS[1], { type: 'PRICE_PENDING', ...base, itemId: 'i3', itemCode: 'STL', movementId: 'm2' }]);
    const tiers = await screen.findAllByTestId('alert-tier');
    expect(tiers.map((t) => t.getAttribute('data-severity'))).toEqual(['urgent', 'attention', 'followUp']);
    const row = (tier: HTMLElement) => within(tier).getByTestId('alert-row');
    expect(row(tiers[0]!).className).toContain('text-danger-700');
    expect(row(tiers[0]!).parentElement!.className).toContain('bg-danger-50');
    expect(row(tiers[1]!).className).toContain('text-warning-700');
    expect(row(tiers[1]!).parentElement!.className).toContain('bg-warning-50');
    expect(row(tiers[2]!).className).toContain('text-ink');
    expect(row(tiers[2]!).parentElement!.className).toContain('bg-card');
    expect(row(tiers[2]!).parentElement!.className).toContain('border-slate-200');
    expect(tiers[2]!.innerHTML).not.toContain('danger');
  });

  it('a company with only prices to enter: the follow-ups are listed', async () => {
    const pending = Array.from({ length: 3 }, (_, i) => ({ type: 'PRICE_PENDING', ...base, itemId: `i${i}`, itemCode: `P${i}`, movementId: `m${i}` }));
    stubApi({ '/auth/refresh': session, '/alerts': body(pending) });
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/alerts']}>
          <Routes><Route path="/alerts" element={<Alerts />} /></Routes>
        </MemoryRouter>
      </AuthProvider>,
    );
    const tiers = await screen.findAllByTestId('alert-tier');
    expect(tiers).toHaveLength(1);
    expect(within(tiers[0]!).getByRole('heading', { level: 2 })).toHaveTextContent('Follow-ups');
    expect(within(tiers[0]!).getAllByTestId('alert-row')).toHaveLength(3);
  });

  it('a project shows its first 5 rows and a Show all button that reveals the rest and keeps the focus', async () => {
    const pending = (projectId: string, projectName: string, n: number) =>
      Array.from({ length: n }, (_, i) => ({ type: 'PRICE_PENDING', projectId, projectName, itemId: `${projectId}-${i}`, itemCode: `${projectName.slice(0, 1)}${i + 1}`, movementId: `m${i}` }));
    openPage([...pending('p1', 'Westlands', 7), ...pending('p2', 'Karen', 5)]);
    const projects = await screen.findAllByTestId('alert-project');
    expect(within(projects[0]!).getAllByTestId('alert-row')).toHaveLength(5);
    // Five or fewer: nothing hidden, no button.
    expect(within(projects[1]!).getAllByTestId('alert-row')).toHaveLength(5);
    expect(within(projects[1]!).queryByRole('button', { name: /^Show all/ })).not.toBeInTheDocument();
    await userEvent.click(within(projects[0]!).getByRole('button', { name: 'Show all 7' }));
    const rows = within(projects[0]!).getAllByTestId('alert-row');
    expect(rows).toHaveLength(7);
    expect(rows[5]).toHaveFocus();
    expect(within(projects[0]!).queryByRole('button', { name: /^Show all/ })).not.toBeInTheDocument();
    // Per project: the other project is untouched.
    expect(within(projects[1]!).getAllByTestId('alert-row')).toHaveLength(5);
  });

  it('a missing price is entered in the list, and saving one opens the next (D-222)', async () => {
    const pending = (n: number) => ({ type: 'PRICE_PENDING', ...base, itemId: `i${n}`, itemCode: `C${n}`, movementId: `m${n}` });
    const mock = stubApi({ '/auth/refresh': session, '/alerts': body([pending(1), pending(2)]), '/movements/m1/price': reply(200, {}) });
    render(<AuthProvider><MemoryRouter initialEntries={['/alerts']}><Routes><Route path="/alerts" element={<Alerts />} /></Routes></MemoryRouter></AuthProvider>);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Enter price of C1' }));
    await u.type(screen.getByRole('textbox'), '700');
    await u.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(screen.getAllByTestId('alert-row')).toHaveLength(1));
    expect(callsTo(mock, '/movements/m1/price')).toHaveLength(1);
    // The next one is open, empty, and ready to type in.
    expect(screen.queryByRole('button', { name: 'Enter price of C2' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('');
    // Cancel gives the focus back to its button.
    await u.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Enter price of C2' })).toHaveFocus());
  });

  it('Arabic: the tiers and their groups in Arabic', async () => {
    await setLocale('ar');
    openPage(ALERTS);
    await screen.findAllByTestId('alert-group');
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['عاجلة', 'للمراجعة', 'للمتابعة']);
    expect(screen.getAllByRole('heading', { level: 3 })[0]).toHaveTextContent('أقل من الحد الأدنى للكمية');
  });

  it('an unknown future type is listed with the alerts to check, not as urgent', async () => {
    openPage([{ type: 'FUTURE_THING', projectId: null, projectName: null }]);
    const tier = await screen.findByTestId('alert-tier');
    expect(tier).toHaveAttribute('data-severity', 'attention');
  });
});
