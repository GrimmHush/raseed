import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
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
const assignment = (over: Record<string, unknown> = {}) => ({
  id: 'g1', qty: 2, projectId: P1, projectName: 'Westlands', personName: null, issuedAt: '2026-11-10T09:00:00.000Z',
  expectedReturn: '2026-12-01', returnedAt: null, condition: null, notes: null, issuedById: 'u', issuedByName: 'Saif',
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

  it('list shows server available/value with Western digits', async () => {
    openList('ACCOUNTANT', { '/assets': reply(200, [asset()]) });
    const row = await screen.findByTestId('asset-row');
    const cells = within(row).getAllByRole('cell').map((c) => c.textContent);
    expect(cells).toEqual(['Machinery', '12,345', '2,000', '3', '10,342', '1,500.50', '18,523,000.00']);
    await setLocale('ar');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('الأصول'));
    expect(screen.getByTestId('asset-row').textContent).not.toMatch(/[٠-٩۰-۹]/);
    expect(screen.getByTestId('asset-row').textContent).toContain('10');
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
    expect(within(dialog).getByText('Choose a project or enter a person.')).toBeInTheDocument();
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
});
