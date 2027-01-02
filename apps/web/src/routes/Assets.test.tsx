import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, RouterProvider, Routes, createMemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, deferred, reply, stubApi, type Reply } from '../test/stubApi';
import { COMPANY_ZONE, LATE, NAIROBI_DAY } from '../test/timeZone';
import { AssetDetail } from './AssetDetail';
import { Assets } from './Assets';

const A1 = '55555555-5555-4555-8555-555555555555';
const P1 = '11111111-1111-4111-8111-111111111111';
const ARCHIVED = '22222222-2222-4222-8222-222222222222';

const sessionAs = (role: string) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: P1 },
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: COMPANY_ZONE },
  });

const project = (id: string, name: string, status = 'ACTIVE') => ({
  id, name, status, extraSeats: 0, storekeeperCanEnterPrices: false, requireApprovalOverPlan: true,
  createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
});
const asset = (over: Record<string, unknown> = {}) => ({
  id: A1, name: 'Concrete mixer', category: 'Machinery', unitPrice: '1500.5', totalQty: 12345, outstandingQty: 2000,
  lostQty: 3, availableQty: 10342, value: '18523000.00', active: true, ...over,
});
/** GET /assets?limit= answers one page (M15 Task 13, D-129). */
const page = (assets: unknown[], nextCursor: string | null = null) => ({ assets, nextCursor });
const assignment = (over: Record<string, unknown> = {}) => ({
  id: 'g1', qty: 2, projectId: P1, projectName: 'Westlands', personName: null, issuedAt: '2026-11-10T09:00:00.000Z',
  expectedReturn: '2026-12-01', returnedAt: null, condition: null, notes: null, returnNotes: null, issuedById: 'u', issuedByName: 'Saif',
  returnedById: null, returnedByName: null, ...over,
});
const detail = (assignments: unknown[], over: Record<string, unknown> = {}) => ({
  ...asset(), notes: null, serialNumbers: [], byCondition: { GOOD: 0, NEEDS_MAINTENANCE: 0, DAMAGED: 0, LOST: 3 }, assignments, ...over,
});

function openList(role: string, handlers: Parameters<typeof stubApi>[0] = {}) {
  const mock = stubApi({ '/auth/refresh': sessionAs(role), ...handlers });
  render(
    <AuthProvider><MemoryRouter><Assets /></MemoryRouter></AuthProvider>,
  );
  return mock;
}
function openDetail(role: string, handlers: Parameters<typeof stubApi>[0] = {}) {
  const mock = stubApi({
    '/auth/refresh': sessionAs(role),
    '/projects': reply(200, { projects: [project(P1, 'Westlands'), project(ARCHIVED, 'Old site', 'ARCHIVED')] }),
    ...handlers,
  });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[`/assets/${A1}`]}>
        <Routes><Route path="/assets/:id" element={<AssetDetail />} /></Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

describe('Assets', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('the detail page still has its one heading when the asset cannot be read (M28)', async () => {
    openDetail('ACCOUNTANT', { [`/assets/${A1}`]: reply(404, { code: 'NOT_FOUND', message: 'Not found' }) });
    expect(await screen.findByRole('heading', { level: 1, name: 'Assets' })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });

  it('has one page heading', async () => {
    openList('ACCOUNTANT', { '/assets': reply(200, page([asset()])) });
    await screen.findByTestId('asset-row');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('an empty list offers a stores manager New asset, which opens the form', async () => {
    openList('STORES_MANAGER', { '/assets': reply(200, page([])), '/projects': reply(200, { projects: [] }) });
    const empty = await screen.findByTestId('empty-state');
    expect(empty).toHaveTextContent('There are no assets yet.');
    expect(empty).toHaveTextContent('Add an asset to keep track of equipment and tools.');
    await userEvent.click(within(empty).getByRole('button', { name: 'New asset' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('an empty list tells other roles who registers assets, with no action', async () => {
    openList('ACCOUNTANT', { '/assets': reply(200, page([])) });
    const empty = await screen.findByTestId('empty-state');
    expect(empty).toHaveTextContent('Your stores manager registers assets here.');
    expect(within(empty).queryByRole('button')).not.toBeInTheDocument();
  });

  it('list shows server available/value with Western digits', async () => {
    openList('ACCOUNTANT', { '/assets': reply(200, page([asset()])) });
    const row = await screen.findByTestId('asset-row');
    const cells = within(row).getAllByRole('cell').map((c) => c.textContent);
    expect(cells).toEqual(['Machinery', '12,345', '2,000', '3', '10,342', '1,500.50', '18,523,000.00']);
    await setLocale('ar');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('الأصول'));
    expect(screen.getByTestId('asset-row').textContent).not.toMatch(/[٠-٩۰-۹]/);
    expect(screen.getByTestId('asset-row').textContent).toContain('10');
  });

  it('each asset row keeps table roles and its cells carry labels for the card view', async () => {
    openList('ACCOUNTANT', { '/assets': reply(200, page([asset()])) });
    await screen.findByTestId('asset-row');
    const rows = screen.getAllByRole('row');
    expect(rows).toHaveLength(2);
    expect(within(rows[1]!).getByRole('rowheader')).toHaveTextContent('Concrete mixer');
    const assigned = within(rows[1]!).getAllByRole('cell')[2]!;
    expect(assigned).toHaveAttribute('data-label', 'Assigned');
    // The label is generated content: the cell's text is the figure alone, at every width.
    expect(assigned).toHaveTextContent(/^2,000$/);
    expect(within(rows[1]!).getAllByRole('cell')[1]).toHaveAttribute('data-label', 'Total');
    expect(within(rows[1]!).getAllByRole('cell')[0]).not.toHaveAttribute('data-label');
  });

  it('the card leaves category and unit price to wider screens', async () => {
    openList('ACCOUNTANT', { '/assets': reply(200, page([asset()])) });
    const cells = within(await screen.findByTestId('asset-row')).getAllByRole('cell');
    // category, total, assigned, lost, available, unit price, value
    for (const index of [0, 3, 5, 6]) expect(cells[index]).toHaveClass('hidden', 'sm:table-cell');
    for (const index of [1, 2, 4]) expect(cells[index]).not.toHaveClass('hidden');
  });

  it('a list with no available figure shows lost in the card instead', async () => {
    openList('STOREKEEPER', { '/assets': reply(200, page([asset({ availableQty: null, value: null })])) });
    const cells = within(await screen.findByTestId('asset-row')).getAllByRole('cell');
    expect(cells[3]).toHaveAttribute('data-label', 'Lost');
    expect(cells[3]).not.toHaveClass('hidden');
  });

  it('the header sticks inside its box', async () => {
    openList('ACCOUNTANT', { '/assets': reply(200, page([asset()])) });
    await screen.findByTestId('asset-row');
    expect(screen.getAllByRole('rowgroup')[0]).toHaveClass('sm:sticky');
    expect(screen.getByRole('region', { name: /Assets/ })).toHaveClass('table-scroll-y');
  });

  it('SM assigns; ASSET_INSUFFICIENT_QTY translated with the available figure', async () => {
    let attempt = 0;
    const mock = openDetail('STORES_MANAGER', {
      [`/assets/${A1}`]: () => reply(200, detail([])),
      [`/assets/${A1}/assign`]: () => {
        attempt += 1;
        return attempt === 1 ? reply(409, { code: 'ASSET_INSUFFICIENT_QTY', details: { available: 4 } }) : reply(201, assignment());
      },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Assign' }));
    const dialog = await screen.findByRole('dialog');
    // The archived project is not offered.
    expect(within(dialog).queryByRole('option', { name: 'Old site' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Assign' }));
    expect(within(dialog).getAllByText('Choose a project or enter a person.')).toHaveLength(2);
    expect(callsTo(mock, '/assign')).toHaveLength(0);

    await user.selectOptions(within(dialog).getByLabelText('Project'), P1);
    await user.clear(within(dialog).getByLabelText('Units'));
    await user.type(within(dialog).getByLabelText('Units'), '9');
    await user.click(within(dialog).getByRole('button', { name: 'Assign' }));
    expect(await within(dialog).findByText(/Not enough unassigned units of this asset\. Only 4 unassigned units are available\./)).toBeInTheDocument();
    expect(bodyOf(callsTo(mock, '/assign')[0])).toMatchObject({ qty: 9, projectId: P1 });

    await user.clear(within(dialog).getByLabelText('Units'));
    await user.type(within(dialog).getByLabelText('Units'), '2');
    await user.click(within(dialog).getByRole('button', { name: 'Assign' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(callsTo(mock, '/assign')).toHaveLength(2);
  });

  it('return with condition LOST updates the row', async () => {
    let returned = false;
    const mock = openDetail('STORES_MANAGER', {
      [`/assets/${A1}`]: () => reply(200, returned
        ? detail([assignment({ returnedAt: LATE, condition: 'LOST', returnedById: 'u', returnedByName: 'Saif' })])
        : detail([assignment()])),
      '/assets/assignments/g1/return': () => { returned = true; return reply(200, assignment({ returnedAt: LATE, condition: 'LOST' })); },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Return' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Condition'), 'LOST');
    await user.click(within(dialog).getByRole('button', { name: 'Record return' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(bodyOf(callsTo(mock, '/return')[0])).toMatchObject({ condition: 'LOST' });
    const row = await screen.findByText('Lost', { selector: 'td' });
    expect(row.closest('tr')!.textContent).toContain(NAIROBI_DAY);
    expect(screen.queryByRole('button', { name: 'Return' })).not.toBeInTheDocument();
  });

  it('a return dated before the unit was handed out is refused on its date, and nothing is sent (D-236)', async () => {
    const mock = openDetail('STORES_MANAGER', { [`/assets/${A1}`]: reply(200, detail([assignment()])) });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Return' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Date returned'), { target: { value: '2026-11-09' } });
    await user.click(within(dialog).getByRole('button', { name: 'Record return' }));
    expect(await within(dialog).findByText('It cannot come back before the day it was handed out.')).toBeInTheDocument();
    expect(callsTo(mock, '/return')).toHaveLength(0);
  });

  it('SM deactivates an asset: Assign goes, a badge and Reactivate appear', async () => {
    let active = true;
    const mock = openDetail('STORES_MANAGER', {
      [`/assets/${A1}`]: (init) => {
        if (init.method === 'PATCH') { active = false; return reply(200, asset({ active })); }
        return reply(200, detail([], { active }));
      },
    });
    const user = userEvent.setup();
    expect(await screen.findByRole('button', { name: 'Assign' })).toBeInTheDocument();
    expect(screen.queryByText('Inactive')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Deactivate' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Deactivate' }));
    expect(await screen.findByText('Inactive')).toBeInTheDocument();
    const patch = callsTo(mock, `/assets/${A1}`).find(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH');
    expect(bodyOf(patch)).toEqual({ active: false });
    expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deactivate' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
  });

  it('a deactivated asset can still be returned and read, and Reactivate sends active: true', async () => {
    let active = false;
    const mock = openDetail('STORES_MANAGER', {
      [`/assets/${A1}`]: (init) => {
        if (init.method === 'PATCH') { active = true; return reply(200, asset({ active })); }
        return reply(200, detail([assignment()], { active }));
      },
    });
    const user = userEvent.setup();
    expect(await screen.findByRole('button', { name: 'Return' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reactivate' }));
    expect(await screen.findByRole('button', { name: 'Assign' })).toBeInTheDocument();
    const patch = callsTo(mock, `/assets/${A1}`).find(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH');
    expect(bodyOf(patch)).toEqual({ active: true });
    expect(screen.queryByText('Inactive')).not.toBeInTheDocument();
  });

  it('a storekeeper sees the Inactive badge but no Deactivate or Reactivate', async () => {
    openDetail('STOREKEEPER', { [`/assets/${A1}`]: reply(200, detail([], { active: false })) });
    expect(await screen.findByText('Inactive')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reactivate' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deactivate' })).not.toBeInTheDocument();
  });

  it('ASSET_INACTIVE on assign is translated', async () => {
    openDetail('STORES_MANAGER', {
      [`/assets/${A1}`]: reply(200, detail([])),
      [`/assets/${A1}/assign`]: reply(409, { code: 'ASSET_INACTIVE', details: { assetId: A1 } }),
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Assign' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Project'), P1);
    await user.click(within(dialog).getByRole('button', { name: 'Assign' }));
    expect(await within(dialog).findByText('This asset is deactivated. Reactivate it before assigning it.')).toBeInTheDocument();
  });

  it('a failed deactivation shows the server error and keeps the asset as it was', async () => {
    openDetail('STORES_MANAGER', {
      [`/assets/${A1}`]: (init) => (init.method === 'PATCH' ? reply(403, { code: 'FORBIDDEN' }) : reply(200, detail([]))),
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Deactivate' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Deactivate' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Assign' })).toBeInTheDocument();
  });

  it('asks before deactivating an asset', async () => {
    const mock = openDetail('STORES_MANAGER', {
      [`/assets/${A1}`]: (init) => (init.method === 'PATCH' ? reply(200, asset({ active: false })) : reply(200, detail([]))),
    });
    const user = userEvent.setup();
    const patches = () => callsTo(mock, `/assets/${A1}`).filter(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH');
    await user.click(await screen.findByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog', { name: /^Deactivate .+\?$/ });
    expect(dialog).toHaveTextContent('It cannot be assigned until you reactivate it. It can still be returned, and its history stays.');
    expect(patches()).toHaveLength(0);
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(patches()).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Assign' })).toBeInTheDocument();
  });

  it('reactivates without asking', async () => {
    const mock = openDetail('STORES_MANAGER', {
      [`/assets/${A1}`]: (init) => (init.method === 'PATCH' ? reply(200, asset({ active: true })) : reply(200, detail([], { active: false }))),
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Reactivate' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await waitFor(() => expect(callsTo(mock, `/assets/${A1}`).filter(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')).toHaveLength(1));
  });

  it('history shows the issue notes and the return notes separately', async () => {
    openDetail('ACCOUNTANT', {
      [`/assets/${A1}`]: reply(200, detail([
        assignment({ notes: 'for the slab pour', returnNotes: 'handle cracked', returnedAt: LATE, condition: 'DAMAGED', returnedByName: 'Saif' }),
      ])),
    });
    const row = await screen.findByTestId('assignment-row');
    expect(within(row).getByTestId('issue-notes').textContent).toBe('for the slab pour');
    expect(within(row).getByTestId('return-notes').textContent).toBe('handle cracked');
  });

  it('the list marks a deactivated asset', async () => {
    openList('ACCOUNTANT', { '/assets': reply(200, page([asset({ active: false }), asset({ id: 'x2', name: 'Drill' })])) });
    const rows = await screen.findAllByTestId('asset-row');
    expect(within(rows[0]!).getByText('Inactive')).toBeInTheDocument();
    expect(within(rows[1]!).queryByText('Inactive')).not.toBeInTheDocument();
  });

  // M15 Task 13 (C12, D-129): the list asks for a page and appends the next one on "Load more".
  it('Load more fetches the next page', async () => {
    const mock = openList('ACCOUNTANT', {
      '/assets?limit=50': reply(200, page([asset({ id: 'a1', name: 'Newest' })], 'c2')),
      '/assets?limit=50&cursor=c2': reply(200, page([asset({ id: 'a2', name: 'Older' })])),
    });
    expect(await screen.findAllByTestId('asset-row')).toHaveLength(1);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(screen.getAllByTestId('asset-row')).toHaveLength(2));
    expect(screen.getAllByTestId('asset-row').map((r) => within(r).getByRole('link').textContent)).toEqual(['Newest', 'Older']);
    expect(callsTo(mock, '/assets?limit=50&cursor=c2')).toHaveLength(1);
    // The last page: nothing more to load.
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  // Fix round 1 (M6): an API from before paging ignores `limit` and answers the bare array.
  it('an older API\'s bare array still lists, as one last page', async () => {
    openList('ACCOUNTANT', { '/assets': reply(200, [asset(), asset({ id: 'x2', name: 'Drill' })]) });
    expect(await screen.findAllByTestId('asset-row')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  // O4 (D-107): a project-scoped reader gets no available or value; nothing is drawn in their place, not even 0.
  it('a storekeeper\'s list says it is their project, and has no available or value column', async () => {
    openList('STOREKEEPER', { '/assets': reply(200, page([asset({ outstandingQty: 2, lostQty: 0, availableQty: null, value: null })])) });
    const row = await screen.findByTestId('asset-row');
    expect(within(row).getAllByRole('cell').map((c) => c.textContent)).toEqual(['Machinery', '12,345', '2', '0', '1,500.50']);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Asset', 'Category', 'Total', 'Assigned', 'Lost', 'Unit price']);
    expect(screen.getByText('Equipment assigned to your project. Assigned, lost and the history count your project\'s assignments only.')).toBeInTheDocument();
  });

  it('a storekeeper\'s empty list says no asset is assigned to their project', async () => {
    openList('STOREKEEPER', { '/assets': reply(200, page([])) });
    const empty = await screen.findByTestId('empty-state');
    expect(empty).toHaveTextContent('No assets are assigned to your project.');
  });

  it('a storekeeper\'s detail shows their figures and no available or value', async () => {
    openDetail('STOREKEEPER', {
      [`/assets/${A1}`]: reply(200, detail([assignment()], { outstandingQty: 2, lostQty: 0, availableQty: null, value: null })),
    });
    await screen.findByTestId('assignment-row');
    expect(screen.getByTestId('fig-assigned').textContent).toBe('2');
    expect(screen.queryByTestId('fig-available')).not.toBeInTheDocument();
    expect(screen.queryByTestId('fig-value')).not.toBeInTheDocument();
    expect(screen.getByTestId('fig-unitPrice').textContent).toBe('1,500.50');
    expect(screen.getByText('Equipment assigned to your project. Assigned, lost and the history count your project\'s assignments only.')).toBeInTheDocument();
  });

  it('a stores manager\'s detail has no project-only subtitle', async () => {
    openDetail('STORES_MANAGER', { [`/assets/${A1}`]: reply(200, detail([assignment()])) });
    await screen.findByTestId('assignment-row');
    expect(screen.queryByText(/your project/)).not.toBeInTheDocument();
  });

  it('storekeeper sees no write actions', async () => {
    openDetail('STOREKEEPER', { [`/assets/${A1}`]: reply(200, detail([assignment()])) });
    await screen.findByTestId('assignment-row');
    expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Return' })).not.toBeInTheDocument();
  });

  it('history renders newest first', async () => {
    openDetail('ACCOUNTANT', {
      [`/assets/${A1}`]: reply(200, detail([
        assignment({ id: 'new', personName: 'Zed Newest', projectId: null, projectName: null }),
        assignment({ id: 'old', personName: 'Amy Oldest', projectId: null, projectName: null, issuedAt: '2026-10-01T09:00:00.000Z' }),
      ])),
    });
    const rows = await screen.findAllByTestId('assignment-row');
    expect(rows[0]!.textContent).toContain('Zed Newest');
    expect(rows[1]!.textContent).toContain('Amy Oldest');
    expect(screen.getByTestId('fig-available').textContent).toBe('10,342');
  });
  it('a slow response for the previous asset never replaces the one on screen', async () => {
    const B1 = '66666666-6666-4666-8666-666666666666';
    let releaseA: (r: Reply) => void = () => undefined;
    const slowA = new Promise<Reply>((resolve) => { releaseA = resolve; });
    function Go() {
      const navigate = useNavigate();
      return <button onClick={() => void navigate(`/assets/${B1}`)}>go to B</button>;
    }
    stubApi({
      '/auth/refresh': sessionAs('STORES_MANAGER'),
      '/projects': reply(200, { projects: [project(P1, 'Westlands')] }),
      [`/assets/${A1}`]: (() => slowA) as unknown as Reply,
      [`/assets/${B1}`]: reply(200, detail([], { id: B1, name: 'Scaffold set' })),
    });
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={[`/assets/${A1}`]}>
          <Go />
          <Routes><Route path="/assets/:id" element={<AssetDetail />} /></Routes>
        </MemoryRouter>
      </AuthProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'go to B' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Scaffold set' })).toBeInTheDocument();
    releaseA(reply(200, detail([], { name: 'Concrete mixer' })));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Scaffold set');
  });

  it('SM creates an asset and sees it listed with the server figures', async () => {
    let created = false;
    const mock = openList('STORES_MANAGER', {
      '/assets': (init) => {
        if (init.method === 'POST') {
          created = true;
          return reply(201, asset());
        }
        return reply(200, page(created ? [asset({ totalQty: 7, outstandingQty: 0, lostQty: 0, availableQty: 7, value: '10503.50' })] : []));
      },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New asset' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(callsTo(mock, '/assets').filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toHaveLength(0);
    await user.type(within(dialog).getByLabelText('Name'), 'Concrete mixer');
    await user.type(within(dialog).getByLabelText('Unit price'), '1500.5');
    await user.type(within(dialog).getByLabelText('Total units'), '7');
    await user.type(within(dialog).getByLabelText('Serial numbers (optional)'), 'S1{Enter}{Enter}S2');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    const row = await screen.findByTestId('asset-row');
    expect(within(row).getAllByRole('cell').map((c) => c.textContent)).toEqual(['Machinery', '7', '0', '0', '7', '1,500.50', '10,503.50']);
    const post = callsTo(mock, '/assets').find(([, init]) => (init as RequestInit | undefined)?.method === 'POST');
    expect(bodyOf(post)).toEqual({ name: 'Concrete mixer', unitPrice: '1500.5', totalQty: 7, serialNumbers: ['S1', 'S2'], clientCommandId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  });

  describe('the asset form with something typed asks before it is closed or left (D-246)', () => {
    const ASK = { name: 'Close without saving?' };
    const form = () => screen.getByRole('dialog', { name: 'New asset' });
    /** Escape, and a phone's Back: the dialog's own cancel event. */
    const escape = () => fireEvent(form(), new Event('cancel', { cancelable: true }));
    async function openForm() {
      const user = userEvent.setup();
      openList('STORES_MANAGER', { '/assets': reply(200, page([])) });
      await user.click((await screen.findAllByRole('button', { name: 'New asset' }))[0]!);
      return user;
    }

    it('untouched, Cancel closes it at once', async () => {
      const user = await openForm();
      await user.click(within(form()).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('Escape and Cancel ask, one dialog at a time; staying keeps what was typed', async () => {
      const user = await openForm();
      await user.type(within(form()).getByLabelText('Name'), 'Mixer');
      escape();
      expect(screen.getAllByRole('dialog')).toEqual([await screen.findByRole('dialog', ASK)]);
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(within(form()).getByLabelText('Name')).toHaveValue('Mixer');
      expect(screen.getAllByRole('dialog')).toHaveLength(1);
      await user.click(within(form()).getByRole('button', { name: 'Cancel' }));
      await user.click(await screen.findByRole('button', { name: 'Close without saving' }));
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('while it is saved it stays open: a refusal is seen with what was typed', async () => {
      const user = userEvent.setup();
      const answer = deferred<Reply>();
      openList('STORES_MANAGER', { '/assets': (init) => (init.method === 'POST' ? answer.promise : reply(200, page([]))) });
      await user.click((await screen.findAllByRole('button', { name: 'New asset' }))[0]!);
      for (const [label, text] of [['Name', 'Mixer'], ['Unit price', '5'], ['Total units', '1']] as const) await user.type(within(form()).getByLabelText(label), text);
      await user.click(within(form()).getByRole('button', { name: 'Save' }));
      expect(within(form()).getByRole('button', { name: 'Cancel' })).toBeDisabled();
      escape();
      expect(screen.getAllByRole('dialog')).toEqual([form()]);
      await act(async () => answer.resolve(reply(500, { code: 'INTERNAL' })));
      expect(await within(form()).findByText('Something went wrong. Please try again.')).toBeInTheDocument();
      expect(within(form()).getByLabelText('Name')).toHaveValue('Mixer');
    });

    it('after staying, the focus is in the field the person was in, whichever way they asked to leave', async () => {
      const user = await openForm();
      const notes = () => within(form()).getByLabelText('Notes (optional)');
      // As a browser does: an opened dialog gives the focus to its first control.
      vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function showModal(this: HTMLDialogElement) {
        this.setAttribute('open', '');
        this.querySelector<HTMLElement>('input, button')?.focus();
      });
      await user.type(notes(), 'blue');
      for (const ask of [escape, () => within(form()).getByRole('button', { name: 'Cancel' }).click()]) {
        act(ask);
        await user.click(within(await screen.findByRole('dialog', ASK)).getByRole('button', { name: 'Cancel' }));
        expect(notes()).toHaveFocus();
      }
    });

    it('Back asks too', async () => {
      const user = userEvent.setup();
      stubApi({ '/auth/refresh': sessionAs('STORES_MANAGER'), '/assets': reply(200, page([])) });
      const router = createMemoryRouter([{ path: '/', element: <h1>Home</h1> }, { path: '/assets', element: <Assets /> }], { initialEntries: ['/', '/assets'] });
      render(<AuthProvider><RouterProvider router={router} /></AuthProvider>);
      await user.click((await screen.findAllByRole('button', { name: 'New asset' }))[0]!);
      await user.type(within(form()).getByLabelText('Name'), 'Mixer');
      await act(() => router.navigate(-1));
      await user.click(await screen.findByRole('button', { name: 'Leave without saving' }));
      expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
    });
  });

  describe('an answer that is lost (D-246)', () => {
    const posted = (mock: ReturnType<typeof stubApi>, path: string) => callsTo(mock, path).filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST').map((call) => bodyOf(call));
    const form = () => screen.getByRole('dialog', { name: 'New asset' });
    const save = () => userEvent.click(within(form()).getByRole('button', { name: 'Save' }));
    /** A server that makes an asset once per id, and loses its first answers. */
    async function openLosing(losses: number) {
      const mock = openList('STORES_MANAGER', {
        '/assets': (init) => {
          if (init.method !== 'POST') return reply(200, page([]));
          if (posted(mock, '/assets').length <= losses) throw new TypeError('connection reset');
          return reply(200, asset());
        },
        [`/assets/${A1}`]: reply(200, asset()),
      });
      await userEvent.click((await screen.findAllByRole('button', { name: 'New asset' }))[0]!);
      for (const [label, text] of [['Name', 'Genny'], ['Unit price', '7'], ['Total units', '2'], ['Notes (optional)', 'blue']] as const) await userEvent.type(within(form()).getByLabelText(label), text);
      await save();
      await within(form()).findByRole('alert');
      return mock;
    }

    it('saved again, a new asset goes under the same id, so that it is made once', async () => {
      const mock = await openLosing(1);
      await save();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      const [first, second] = posted(mock, '/assets');
      expect(first!.clientCommandId).toMatch(/^[0-9a-f-]{36}$/);
      expect(second).toEqual(first);
      expect(callsTo(mock, `/assets/${A1}`)).toHaveLength(0);
      // The next new asset is another one.
      await userEvent.click((await screen.findAllByRole('button', { name: 'New asset' }))[0]!);
      for (const [label, text] of [['Name', 'Genny'], ['Unit price', '7'], ['Total units', '2']] as const) await userEvent.type(within(form()).getByLabelText(label), text);
      await save();
      await waitFor(() => expect(posted(mock, '/assets')).toHaveLength(3));
      expect(posted(mock, '/assets')[2]!.clientCommandId).not.toBe(first!.clientCommandId);
    });

    it.each([1, 2])('changed before it is saved again (%i lost), the asset made then is brought up to the form', async (losses) => {
      const mock = await openLosing(losses);
      await userEvent.type(within(form()).getByLabelText('Total units'), '5');
      await userEvent.clear(within(form()).getByLabelText('Notes (optional)'));
      await save();
      if (losses === 2) {
        await waitFor(() => expect(posted(mock, '/assets')).toHaveLength(2));
        await within(form()).findByRole('alert');
        await save();
      }
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(new Set(posted(mock, '/assets').map((body) => body.clientCommandId)).size).toBe(1);
      expect(bodyOf(callsTo(mock, `/assets/${A1}`)[0])).toEqual({ name: 'Genny', category: '', unitPrice: '7', totalQty: 25, notes: '', serialNumbers: [] });
    });

    it('closed after that, the list is read again: the asset may be in it', async () => {
      const mock = await openLosing(1);
      const reads = () => mock.mock.calls.filter(([url]) => String(url).includes('/assets?')).length;
      const before = reads();
      await userEvent.click(within(form()).getByRole('button', { name: 'Cancel' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Close without saving' }));
      await waitFor(() => expect(reads()).toBe(before + 1));
    });

    it('a save that gets no answer is given up after a minute, and the form can be closed again', async () => {
      openList('STORES_MANAGER', {
        '/assets': (init) => (init.method === 'POST' ? new Promise<Reply>((_, no) => { init.signal?.addEventListener('abort', () => no(new TypeError('aborted'))); }) : reply(200, page([]))),
      });
      await userEvent.click((await screen.findAllByRole('button', { name: 'New asset' }))[0]!);
      for (const [label, text] of [['Name', 'Genny'], ['Unit price', '7'], ['Total units', '2']] as const) await userEvent.type(within(form()).getByLabelText(label), text);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        fireEvent.click(within(form()).getByRole('button', { name: 'Save' }));
        await act(() => vi.advanceTimersByTimeAsync(59_000));
        expect(within(form()).getByRole('button', { name: 'Cancel' })).toBeDisabled();
        await act(() => vi.advanceTimersByTimeAsync(1_000));
      } finally {
        vi.useRealTimers();
      }
      expect(within(form()).getByRole('button', { name: 'Cancel' })).toBeEnabled();
      expect(within(form()).getByRole('alert')).toBeInTheDocument();
      expect(within(form()).getByLabelText('Name')).toHaveValue('Genny');
    });

    it('units assigned again after it go under the same id, unless something was changed', async () => {
      const mock = openDetail('STORES_MANAGER', { [`/assets/${A1}`]: reply(200, detail([])), [`/assets/${A1}/assign`]: () => { throw new TypeError('connection reset'); } });
      await userEvent.click(await screen.findByRole('button', { name: 'Assign' }));
      const dialog = await screen.findByRole('dialog');
      const assign = async (times: number) => {
        await userEvent.click(within(dialog).getByRole('button', { name: 'Assign' }));
        await waitFor(() => expect(posted(mock, '/assign')).toHaveLength(times));
        await within(dialog).findByRole('alert');
      };
      await userEvent.type(within(dialog).getByLabelText(/Person/), 'Ann');
      await assign(1);
      await assign(2);
      await userEvent.type(within(dialog).getByLabelText(/Person/), 'a');
      await assign(3);
      const [first, second, third] = posted(mock, '/assign').map((body) => body.clientCommandId);
      expect(first).toMatch(/^[0-9a-f-]{36}$/);
      expect(second).toBe(first);
      expect(third).not.toBe(first);
      // What was sent first, after something else was tried in between, is the first one again.
      await userEvent.type(within(dialog).getByLabelText(/Person/), '{Backspace}');
      await assign(4);
      expect(posted(mock, '/assign')[3]!.clientCommandId).toBe(first);
    });

    it('why a save failed is said beside its button, and both are brought into view', async () => {
      const into = vi.fn(function (this: Element) { return this.contains(within(form()).getByRole('alert')) && this.contains(within(form()).getByRole('button', { name: 'Save' })); });
      Element.prototype.scrollIntoView = into;
      try {
        await openLosing(2);
        expect(into.mock.results.map((r) => r.value as unknown)).toEqual([true]);
        await save();
        await waitFor(() => expect(into).toHaveBeenCalledTimes(2));
      } finally {
        Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
      }
    });
  });

  it('a total over the cap names the 1,000,000 maximum, in each language, and sends nothing', async () => {
    const mock = openList('STORES_MANAGER', { '/assets': () => reply(200, page([])) });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New asset' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Name'), 'Concrete mixer');
    await user.type(within(dialog).getByLabelText('Unit price'), '1500.5');
    await user.type(within(dialog).getByLabelText('Total units'), '1000001');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('The total can be at most 1,000,000 units.')).toBeInTheDocument();
    expect(callsTo(mock, '/assets').filter(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toHaveLength(0);
    await act(() => setLocale('ar'));
    await user.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    expect(await within(dialog).findByText('لا يمكن أن يتجاوز الإجمالي 1,000,000 وحدة.')).toBeInTheDocument();
  });

  it('lowering totalQty below assigned shows the translated error', async () => {
    const mock = openDetail('STORES_MANAGER', {
      [`/assets/${A1}`]: (init) => (init.method === 'PATCH'
        ? reply(409, { code: 'ASSET_QTY_BELOW_ASSIGNED', details: { outstanding: 2000, lost: 3 } })
        : reply(200, detail([]))),
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Concrete mixer');
    await user.clear(within(dialog).getByLabelText('Total units'));
    await user.type(within(dialog).getByLabelText('Total units'), '5');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('The total cannot be lower than the units currently assigned.')).toBeInTheDocument();
    const patch = callsTo(mock, `/assets/${A1}`).find(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH');
    expect(bodyOf(patch)).toMatchObject({ totalQty: 5 });
  });

  it('storekeeper sees neither New asset nor Edit', async () => {
    openList('STOREKEEPER', { '/assets': reply(200, page([asset()])) });
    await screen.findByTestId('asset-row');
    expect(screen.queryByRole('button', { name: 'New asset' })).not.toBeInTheDocument();
  });

  it('storekeeper sees no Edit on the detail', async () => {
    openDetail('STOREKEEPER', { [`/assets/${A1}`]: reply(200, detail([])) });
    await screen.findByTestId('fig-available');
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  });

  it('the project-or-person error shows on both fields', async () => {
    openDetail('STORES_MANAGER', { [`/assets/${A1}`]: reply(200, detail([])) });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Assign' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Assign' }));
    expect(within(dialog).getAllByText('Choose a project or enter a person.')).toHaveLength(2);
  });
});
