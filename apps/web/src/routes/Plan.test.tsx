import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, deferred, reply, stubApi, type Reply } from '../test/stubApi';
import { COMPANY_ZONE } from '../test/timeZone';
import { Plan } from './Plan';
import { qu, quN } from '../test/qtyUnit';

const P1 = '11111111-1111-4111-8111-111111111111';
const I1 = '33333333-3333-4333-8333-333333333333';
const VS = `/plans/vs-actual?projectId=${P1}`;
const LISTS = `/projects/${P1}/lists`;

const sessionAs = (role: string, homeProjectId: string | null = null) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId },
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: COMPANY_ZONE },
  });

const project = { id: P1, name: 'Westlands', status: 'ACTIVE', extraSeats: 0, storekeeperCanEnterPrices: false, requireApprovalOverPlan: true, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z' };
const cement = {
  id: I1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', categoryId: 'c', unit: 'bag', minQty: null,
  tracksExpiry: false, dimensions: null, pcsPerBox: null, m2PerBox: null, imageUrl: null, notes: null,
  customFields: null, active: true, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
};
const row = (over: Record<string, unknown> = {}) => ({
  planLineId: 'L1', item: { id: I1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', unit: 'bag' }, block: null, element: null,
  planned: '100', issued: '40', returned: '5', actual: '35', remaining: '65', pctUsed: '35.0', overrun: false, ...over,
});

function open(role: string, handlers: Parameters<typeof stubApi>[0] = {}, entry = '/plan', homeProjectId: string | null = null) {
  const mock = stubApi({
    '/auth/refresh': sessionAs(role, homeProjectId),
    '/projects': reply(200, { projects: [project] }),
    [LISTS]: reply(200, { BLOCK: [], FLOOR: [], ELEMENT: [] }),
    ...handlers,
  });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[entry]}><Plan /></MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

describe('Plan', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('has one page heading', async () => {
    open('ACCOUNTANT', { [VS]: reply(200, { rows: [row()] }) });
    await screen.findAllByTestId('plan-row');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('an empty plan tells a stores manager to add lines below, and other roles who sets it', async () => {
    open('STORES_MANAGER', { [VS]: reply(200, { rows: [] }) });
    expect(await screen.findByTestId('empty-state')).toHaveTextContent('Add a line below for each item this project will use.');
    cleanup();
    open('ACCOUNTANT', { [VS]: reply(200, { rows: [] }) });
    expect(await screen.findByTestId('empty-state')).toHaveTextContent("Your stores manager sets this project's plan.");
  });

  it('with no projects, offers management Add a project; others are told who adds them', async () => {
    open('MANAGEMENT', { '/projects': reply(200, { projects: [] }) });
    const empty = await screen.findByTestId('empty-state');
    expect(empty).toHaveTextContent('There are no projects yet.');
    expect(within(empty).getByRole('link', { name: 'Add a project' })).toHaveAttribute('href', '/settings/projects');
    cleanup();
    open('STORES_MANAGER', { '/projects': reply(200, { projects: [] }) });
    const other = await screen.findByTestId('empty-state');
    expect(other).toHaveTextContent('Management adds projects in Settings.');
    expect(within(other).queryByRole('link')).not.toBeInTheDocument();
  });

  it('Retry asks for the project list again when that is what failed (M28)', async () => {
    let answers = 0;
    open('ACCOUNTANT', {
      [VS]: reply(200, { rows: [row()] }),
      '/projects': () => {
        answers += 1;
        return Promise.resolve(answers === 1 ? reply(500, { code: 'INTERNAL', message: 'x' }) : reply(200, { projects: [project] }));
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findAllByTestId('plan-row')).not.toHaveLength(0);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a loading status until the plan rows arrive, and none while no project is chosen', async () => {
    let arrive: () => void = () => undefined;
    const mock = open('ACCOUNTANT', { [VS]: () => new Promise((resolve) => { arrive = () => resolve(reply(200, { rows: [row()] })); }) });
    // Loading from the project list through to the rows: checked once the rows are asked for.
    await waitFor(() => expect(callsTo(mock, VS)).toHaveLength(1));
    expect(screen.getByRole('status')).toHaveTextContent(/^Loading$/);
    expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'true');
    arrive();
    await screen.findAllByTestId('plan-row');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('main')).not.toHaveAttribute('aria-busy');
    cleanup();

    // Two projects and none chosen: nothing is in flight, so nothing says it is loading.
    open('ACCOUNTANT', { '/projects': reply(200, { projects: [project, { ...project, id: 'p2', name: 'Karen' }] }) });
    await screen.findByLabelText('Project');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('main')).not.toHaveAttribute('aria-busy');
  });

  it('plan table shows planned/actual/remaining/% from the server; overrun rows red; no client arithmetic', async () => {
    // The figures are deliberately not self-consistent (remaining is not planned - actual): whatever the
    // server says is what is shown, and a client that calculated anything would show something else.
    open('ACCOUNTANT', {
      [VS]: reply(200, {
        rows: [
          row(),
          row({ planLineId: 'L2', block: 'Block A', planned: '10', issued: '14', returned: '1', actual: '13', remaining: '-3', pctUsed: '130.0', overrun: true }),
          row({ planLineId: 'L3', planned: '50', issued: '1', returned: '0', actual: '1', remaining: '77', pctUsed: '9.5' }),
        ],
      }),
    });
    const rows = await screen.findAllByTestId('plan-row');
    expect(rows).toHaveLength(3);
    const cells = (r: HTMLElement) => within(r).getAllByRole('cell').map((c) => c.textContent);
    expect(cells(rows[0]!)).toEqual(['All', 'All', `${qu('100', 'bag')}`, '40', '5', '35', '65', '35%']);
    expect(cells(rows[1]!)).toEqual(['Block A', 'All', `${qu('10', 'bag')}`, '14', '1', '13', '-3', '130%']);
    expect(cells(rows[2]!)).toEqual(['All', 'All', `${qu('50', 'bag')}`, '1', '0', '1', '77', '9.5%']);
    expect(rows[1]).toHaveAttribute('data-overrun', 'true');
    expect(rows[1]!.className).toContain('bg-danger-50');
    expect(rows[0]).toHaveAttribute('data-overrun', 'false');
    expect(rows[0]!.className).not.toContain('danger');
    expect(within(rows[1]!).getByText('Over plan')).toBeInTheDocument();
    // Reading only: no controls for a role that may not edit.
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add line' })).not.toBeInTheDocument();
  });

  it('preselects the project named in ?projectId= (a plan alert links here)', async () => {
    const P2 = '22222222-2222-4222-8222-222222222222';
    const projects = reply(200, { projects: [project, { ...project, id: P2, name: 'Karen' }] });
    const mock = open(
      'ACCOUNTANT',
      { '/projects': projects, [`/plans/vs-actual?projectId=${P2}`]: reply(200, { rows: [row({ planLineId: 'B', planned: '7' })] }) },
      `/plan?projectId=${P2}`,
    );
    expect(await screen.findByText(quN('7', 'bag'))).toBeInTheDocument();
    expect(screen.getByLabelText('Project')).toHaveValue(P2);
    expect(callsTo(mock, VS)).toHaveLength(0);
  });

  // M22 Task 7: the plan is asked for at once from the home project, without waiting for the list.
  it('asks for the plan before the project list answers', async () => {
    const list = deferred<Reply>();
    const mock = open('STORES_MANAGER', { '/projects': () => list.promise, [VS]: reply(200, { rows: [row({ planned: '7' })] }) }, '/plan', P1);
    await waitFor(() => expect(callsTo(mock, VS)).toHaveLength(1));
    list.resolve(reply(200, { projects: [project] }));
    expect(await screen.findByText(quN('7', 'bag'))).toBeInTheDocument();
    expect(callsTo(mock, VS)).toHaveLength(1);
  });

  it('a requested project the list does not hold shows no error, and falls back to home', async () => {
    const X = '99999999-9999-4999-8999-999999999999';
    const XVS = `/plans/vs-actual?projectId=${X}`;
    const list = deferred<Reply>();
    const mock = open(
      'STORES_MANAGER',
      { '/projects': () => list.promise, [XVS]: reply(403, { code: 'FORBIDDEN' }), [VS]: reply(200, { rows: [row({ planned: '7' })] }) },
      `/plan?projectId=${X}`,
      P1,
    );
    await waitFor(() => expect(callsTo(mock, XVS)).toHaveLength(1));
    // The refusal has been answered; the list has not, so the id is unconfirmed and its error is not shown.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('alert')).toBeNull();
    list.resolve(reply(200, { projects: [project] }));
    expect(await screen.findByText(quN('7', 'bag'))).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers no add-line form for a project the list has not confirmed, and never shows its rows', async () => {
    const X = '99999999-9999-4999-8999-999999999999';
    const list = deferred<Reply>();
    const mock = open(
      'STORES_MANAGER',
      {
        '/projects': () => list.promise,
        [`/plans/vs-actual?projectId=${X}`]: reply(200, { rows: [row({ planLineId: 'X1', planned: '999' })] }),
        [VS]: reply(200, { rows: [row({ planned: '7' })] }),
        [`/projects/${X}/lists`]: reply(200, { BLOCK: [], FLOOR: [], ELEMENT: [] }),
      },
      `/plan?projectId=${X}`,
      P1,
    );
    await waitFor(() => expect(callsTo(mock, `/plans/vs-actual?projectId=${X}`)).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('button', { name: 'Add line' })).toBeNull();
    list.resolve(reply(200, { projects: [project] }));
    expect(await screen.findByText(quN('7', 'bag'))).toBeInTheDocument();
    expect(screen.queryByText(quN('999', 'bag'))).toBeNull();
    expect(screen.getByRole('button', { name: 'Add line' })).toBeInTheDocument();
  });

  it('with several projects and a home project, opens on the home project', async () => {
    const P2 = '22222222-2222-4222-8222-222222222222';
    const mock = open(
      'STORES_MANAGER',
      { '/projects': reply(200, { projects: [{ ...project, id: P2, name: 'Karen' }, project] }), [VS]: reply(200, { rows: [row({ planned: '7' })] }) },
      '/plan',
      P1,
    );
    expect(await screen.findByText(quN('7', 'bag'))).toBeInTheDocument();
    expect(screen.getByLabelText('Project')).toHaveValue(P1);
    expect(callsTo(mock, VS)).toHaveLength(1);
    expect(screen.queryByText('Choose a project to see its plan')).toBeNull();
  });

  it('with several projects and no home project, says what the page shows and to pick one (en and ar)', async () => {
    const two = reply(200, { projects: [project, { ...project, id: 'p2', name: 'Karen' }] });
    open('ACCOUNTANT', { '/projects': two });
    expect(await screen.findByText('Choose a project to see its plan')).toBeInTheDocument();
    expect(screen.getByText(/Pick a project above/)).toBeInTheDocument();
    expect(screen.getByLabelText('Project')).toHaveValue('');
    cleanup();

    await setLocale('ar');
    open('ACCOUNTANT', { '/projects': two });
    expect(await screen.findByText('اختر مشروعاً لعرض خطته')).toBeInTheDocument();
    cleanup();

    // A home project outside the caller's list is ignored: the page still asks.
    await setLocale('en');
    open('ACCOUNTANT', { '/projects': two }, '/plan', '99999999-9999-4999-8999-999999999999');
    expect(await screen.findByText('Choose a project to see its plan')).toBeInTheDocument();
  });

  it("a project the user chose is never replaced by the default when the list is read again", async () => {
    const P2 = '22222222-2222-4222-8222-222222222222';
    const mock = open(
      'ACCOUNTANT',
      {
        '/projects': reply(200, { projects: [project, { ...project, id: P2, name: 'Karen' }] }),
        [`/plans/vs-actual?projectId=${P2}`]: reply(200, { rows: [row({ planLineId: 'B', planned: '7' })] }),
        [VS]: reply(200, { rows: [row()] }),
      },
      '/plan',
      P1,
    );
    await screen.findAllByTestId('plan-row');
    const u = userEvent.setup();
    await u.selectOptions(screen.getByLabelText('Project'), P2);
    expect(await screen.findByText(quN('7', 'bag'))).toBeInTheDocument();
    // A language change re-creates the error translator, which re-runs the project read and its default.
    await setLocale('ar');
    await waitFor(() => expect(callsTo(mock, '/projects').length).toBeGreaterThan(1));
    expect(document.querySelector('#plan-project')).toHaveValue(P2);
  });

  it('re-picking the project already shown keeps its table (no endless loading)', async () => {
    const P2 = '22222222-2222-4222-8222-222222222222';
    const mock = open(
      'ACCOUNTANT',
      { '/projects': reply(200, { projects: [project, { ...project, id: P2, name: 'Karen' }] }), [VS]: reply(200, { rows: [row()] }) },
      '/plan',
      P1,
    );
    await screen.findAllByTestId('plan-row');
    await userEvent.setup().selectOptions(screen.getByLabelText('Project'), P1);
    expect(screen.getAllByTestId('plan-row')).toHaveLength(1);
    expect(screen.queryByRole('status')).toBeNull();
    expect(callsTo(mock, VS)).toHaveLength(1);
  });

  it("a ?projectId= outside the caller's projects selects nothing", async () => {
    const P2 = '22222222-2222-4222-8222-222222222222';
    const mock = open(
      'ACCOUNTANT',
      { '/projects': reply(200, { projects: [project, { ...project, id: P2, name: 'Karen' }] }) },
      '/plan?projectId=44444444-4444-4444-8444-444444444444',
    );
    const select = await screen.findByLabelText('Project');
    await waitFor(() => expect(select.querySelectorAll('option').length).toBeGreaterThan(2));
    expect(select).toHaveValue('');
    // The id was asked for provisionally (the list had not answered); the list does not hold it, so nothing of it is shown.
    expect(screen.queryByTestId('plan-row')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mock.mock.calls.some(([url]) => String(url).includes('/plans/vs-actual') && !String(url).includes('4444'))).toBe(false);
  });

  it('a late answer for the project that was left does not replace the one now chosen', async () => {
    const P2 = '22222222-2222-4222-8222-222222222222';
    let release: (value: unknown) => void = () => undefined;
    const late = { ...reply(200), json: () => new Promise((resolve) => { release = resolve; }) };
    open('ACCOUNTANT', {
      '/projects': reply(200, { projects: [project, { ...project, id: P2, name: 'Karen' }] }),
      [VS]: late,
      [`/plans/vs-actual?projectId=${P2}`]: reply(200, { rows: [row({ planLineId: 'B', planned: '7' })] }),
    });
    const u = userEvent.setup();
    const select = await screen.findByLabelText('Project');
    await u.selectOptions(select, P1);
    await u.selectOptions(select, P2);
    expect(await screen.findByText(quN('7', 'bag'))).toBeInTheDocument();
    release({ rows: [row({ planLineId: 'A', planned: '999' })] });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText(/^999$/)).not.toBeInTheDocument();
    expect(screen.getAllByTestId('plan-row')).toHaveLength(1);
  });

  it('SM adds and edits a line; PLAN_LINE_TAKEN translated', async () => {
    let created = false;
    let planned = '100';
    const mock = open('STORES_MANAGER', {
      [VS]: () => reply(200, { rows: [row({ planned })] }),
      '/catalog/items?q=ce': reply(200, { items: [cement], nextCursor: null }),
      '/plans': (init) => (init.method === 'POST'
        ? (created ? reply(201, {}) : ((created = true), reply(409, { code: 'PLAN_LINE_TAKEN' })))
        : reply(200, [])),
      '/plans/L1': (init) => { planned = String(JSON.parse(init.body as string).plannedQty); return reply(200, {}); },
    });
    const u = userEvent.setup();
    await screen.findByTestId('plan-row');

    // Add: the first attempt names a taken line, the second succeeds.
    await u.type(screen.getByRole('combobox', { name: 'Find an item' }), 'ce');
    await u.click(await screen.findByRole('option', { name: /CEM-01/ }));
    await u.type(screen.getByLabelText('Planned'), '25');
    await u.click(screen.getByRole('button', { name: 'Add line' }));
    expect(await screen.findByText('This item already has a plan line for this block and element. Edit that line instead.')).toBeInTheDocument();
    const posts = () => callsTo(mock, '/plans').filter(([, init]) => init?.method === 'POST');
    expect(bodyOf(posts()[0])).toEqual({ projectId: P1, itemId: I1, plannedQty: '25' });
    await u.click(screen.getByRole('button', { name: 'Add line' }));
    await waitFor(() => expect(posts()).toHaveLength(2));
    // The table is read again after a write.
    await waitFor(() => expect(callsTo(mock, VS).length).toBeGreaterThanOrEqual(2));

    // Edit: only the planned quantity changes.
    await u.click(screen.getByRole('button', { name: 'Edit' }));
    const input = screen.getAllByLabelText('Planned').find((el) => (el as HTMLInputElement).value === '100')!;
    await u.clear(input);
    await u.type(input, '120');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(callsTo(mock, '/plans/L1')).toHaveLength(1));
    const patch = callsTo(mock, '/plans/L1')[0]!;
    expect(patch[1]?.method).toBe('PATCH');
    expect(bodyOf(patch)).toEqual({ plannedQty: '120' });
    // The row leaves edit mode and shows the server's new figure, rather than staying stuck saving.
    expect(await screen.findByText(quN('120', 'bag'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
  });

  describe('sorting and cards', () => {
    const three = () => [
      row({ planLineId: 'A', remaining: '1000', planned: '2000' }),
      row({ planLineId: 'B', remaining: '9', planned: '30' }),
      row({ planLineId: 'C', remaining: '250', planned: '400' }),
    ];
    const remainingCells = () => screen.getAllByTestId('plan-row').map((r) => within(r).getAllByRole('cell')[6]!.textContent);

    it('sorts plan lines by remaining and marks the header', async () => {
      open('ACCOUNTANT', { [VS]: reply(200, { rows: three() }) });
      await screen.findAllByTestId('plan-row');
      const u = userEvent.setup();
      expect(remainingCells()).toEqual(['1,000', '9', '250']);
      await u.click(screen.getByRole('button', { name: 'Remaining' }));
      expect(screen.getByRole('columnheader', { name: 'Remaining' })).toHaveAttribute('aria-sort', 'ascending');
      // Compared as numbers on the raw value: 9 < 250 < 1,000 (a formatted-string sort would put 1,000 first).
      expect(remainingCells()).toEqual(['9', '250', '1,000']);
      await u.click(screen.getByRole('button', { name: 'Remaining' }));
      expect(screen.getByRole('columnheader', { name: 'Remaining' })).toHaveAttribute('aria-sort', 'descending');
      expect(remainingCells()).toEqual(['1,000', '250', '9']);
      expect(screen.getByRole('columnheader', { name: 'Planned' })).not.toHaveAttribute('aria-sort');
    });

    it("sorts items by their name in the reader's language", async () => {
      const named = (id: string, nameEn: string, nameAr: string) => row({ planLineId: id, item: { id, code: id, nameEn, nameAr, unit: 'bag' } });
      // English order is Brick, Cable, Zinc; Arabic order is أسمنت (alef), باب (ba), ضوء (dad).
      const lines = [named('1', 'Zinc', 'أسمنت'), named('2', 'Brick', 'ضوء'), named('3', 'Cable', 'باب')];
      open('ACCOUNTANT', { [VS]: reply(200, { rows: lines }) });
      await screen.findAllByTestId('plan-row');
      const u = userEvent.setup();
      const names = () => screen.getAllByTestId('plan-row').map((r) => within(r).getByRole('rowheader').textContent);
      await u.click(screen.getByRole('button', { name: 'Item' }));
      expect(names().map((n) => n!.replace(/^\d /, '').trim())).toEqual(['Brick', 'Cable', 'Zinc']);
      cleanup();
      await setLocale('ar');
      open('ACCOUNTANT', { [VS]: reply(200, { rows: lines }) });
      await screen.findAllByTestId('plan-row');
      await userEvent.setup().click(screen.getAllByRole('button').find((b) => b.closest('th'))!);
      expect(names().map((n) => n!.replace(/^\d /, '').trim())).toEqual(['أسمنت', 'باب', 'ضوء']);
    });

    it('changing the project clears the sort', async () => {
      const P2 = '22222222-2222-4222-8222-222222222222';
      open(
        'ACCOUNTANT',
        {
          '/projects': reply(200, { projects: [project, { ...project, id: P2, name: 'Karen' }] }),
          [VS]: reply(200, { rows: three() }),
          [`/plans/vs-actual?projectId=${P2}`]: reply(200, { rows: three() }),
        },
        '/plan',
        P1,
      );
      await screen.findAllByTestId('plan-row');
      const u = userEvent.setup();
      await u.click(screen.getByRole('button', { name: 'Remaining' }));
      expect(remainingCells()).toEqual(['9', '250', '1,000']);
      await u.selectOptions(screen.getByLabelText('Project'), P2);
      await waitFor(() => expect(remainingCells()).toEqual(['1,000', '9', '250']));
      expect(screen.getByRole('columnheader', { name: 'Remaining' })).not.toHaveAttribute('aria-sort');
    });

    it("a row's edit and delete still work after sorting", async () => {
      const mock = open('STORES_MANAGER', {
        [VS]: reply(200, { rows: three() }),
        '/plans/C': reply(200, {}),
        '/plans/B': reply(204),
      });
      await screen.findAllByTestId('plan-row');
      const u = userEvent.setup();
      await u.click(screen.getByRole('button', { name: 'Remaining' }));
      // Sorted: B (9), C (250), A (1,000). Edit the second line: C.
      const second = screen.getAllByTestId('plan-row')[1]!;
      await u.click(within(second).getByRole('button', { name: 'Edit' }));
      const input = within(second).getByLabelText('Planned');
      await u.clear(input);
      await u.type(input, '410');
      await u.click(within(second).getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(callsTo(mock, '/plans/C')).toHaveLength(1));
      expect(callsTo(mock, '/plans/C')[0]![1]?.method).toBe('PATCH');
      expect(bodyOf(callsTo(mock, '/plans/C')[0])).toEqual({ plannedQty: '410' });
      // Delete the first sorted line: B.
      const first = screen.getAllByTestId('plan-row')[0]!;
      await u.click(within(first).getByRole('button', { name: 'Delete' }));
      await u.click(within(first).getByRole('button', { name: 'Confirm delete' }));
      await waitFor(() => expect(callsTo(mock, '/plans/B')).toHaveLength(1));
      expect(callsTo(mock, '/plans/B')[0]![1]?.method).toBe('DELETE');
    });

    it('each row labels planned, actual and remaining for the card view', async () => {
      open('ACCOUNTANT', { [VS]: reply(200, { rows: [row({ block: 'Block A' })] }) });
      const cells = within(await screen.findByTestId('plan-row')).getAllByRole('cell');
      // cells: block, element, planned, issued, returned, actual, remaining, % used.
      expect(cells[2]).toHaveAttribute('data-label', 'Planned:');
      expect(cells[5]).toHaveAttribute('data-label', 'Actual:');
      expect(cells[6]).toHaveAttribute('data-label', 'Remaining:');
      expect(cells[0]).not.toHaveAttribute('data-label');
      // The card shows the block under the name; the cell keeps its own text for the table.
      expect(within(screen.getByRole('rowheader')).getByText('Block A')).toBeInTheDocument();
      expect(cells[0]).toHaveTextContent('Block A');
    });
  });

  it('the delete confirmation says what happens', async () => {
    const mock = open('STORES_MANAGER', {
      [VS]: reply(200, { rows: [row()] }),
      '/plans/L1': reply(204),
    });
    const u = userEvent.setup();
    await screen.findByTestId('plan-row');
    await u.click(screen.getByRole('button', { name: 'Delete' }));
    const question = screen.getByText(/^Delete the planned/);
    expect(question.textContent).toBe(`Delete the planned ${qu('100', 'bag')} for this line? Movements are not affected; you can add the line again.`);
    // The buttons keep their labels, and nothing is sent until the confirm.
    expect(screen.getByRole('button', { name: 'Confirm delete' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(callsTo(mock, '/plans/L1')).toHaveLength(0);
    await u.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(/^Delete the planned/)).not.toBeInTheDocument();
  });
});
