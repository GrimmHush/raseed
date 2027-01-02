import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { callsTo, deferred, fileReply, reply, spyOnSave, stubApi, type Reply } from '../test/stubApi';
import { AnnounceContext } from '../components/ui/LiveAnnouncer';
import { Reports } from './Reports';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';

const project = (id: string, name: string) => ({
  id, name, status: 'ACTIVE', extraSeats: 0, storekeeperCanEnterPrices: false, requireApprovalOverPlan: false,
  createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
});

const sessionAs = (role: string, homeProjectId: string | null = null) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId },
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
  });

const result = (over: Record<string, unknown> = {}) => ({
  id: 'STOCK_ON_HAND',
  title: 'Stock on hand',
  filters: { from: null, to: null, projectId: null, projectName: null },
  generatedAt: '2026-11-20T09:00:00.000Z',
  locale: 'en',
  columns: [
    { key: 'code', label: 'Code', kind: 'text' },
    { key: 'name', label: 'Item', kind: 'text' },
    { key: 'qty', label: 'Quantity', kind: 'qty' },
    { key: 'value', label: 'Value', kind: 'money' },
    { key: 'share', label: 'Share', kind: 'percent' },
    { key: 'day', label: 'Day', kind: 'date' },
  ],
  rows: [
    { rowKind: 'ITEM', code: 'CEM-01', name: 'Cement', nameEn: 'Cement', nameAr: 'أسمنت', qty: '1234.5', value: '864150', share: '12.5', day: '2026-11-03' },
    { rowKind: 'SUBTOTAL', code: null, name: 'Subtotal', nameEn: null, nameAr: null, qty: null, value: '864150', share: null, day: null },
  ],
  totals: { value: '864150' },
  provisional: false,
  ...over,
});

/** Returns the stub so a test can read the calls; the path match is `endsWith`, so queries are part of the key. */
const urlsWith = (mock: ReturnType<typeof stubApi>, part: string) =>
  mock.mock.calls.map(([url]) => String(url)).filter((url) => url.includes(part));

function Where() {
  const { search } = useLocation();
  return <output data-testid="search">{search}</output>;
}

const announce = vi.fn();

function open(role: string, home: string | null, handlers: Parameters<typeof stubApi>[0] = {}, entry = '/reports') {
  announce.mockClear();
  const mock = stubApi({
    '/auth/refresh': sessionAs(role, home),
    '/projects': reply(200, { projects: [project(P1, 'Westlands'), project(P2, 'Karen')] }),
    ...handlers,
  });
  render(
    <AuthProvider>
      <AnnounceContext.Provider value={announce}>
        <MemoryRouter initialEntries={[entry]}><Reports /><Where /></MemoryRouter>
      </AnnounceContext.Provider>
    </AuthProvider>,
  );
  return mock;
}

const optionNames = () => within(screen.getByLabelText('Report')).getAllByRole('option').map((o) => o.textContent);

describe('Reports', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

  // Deep links (checklist 01): the report and its filters live in the address, so a link opens the same report.
  it('opening /reports?report=X&projectId=Y runs that report', async () => {
    const mock = open('MANAGEMENT', null, {
      [`/reports/STOCK_VALUATION?projectId=${P2}`]: reply(200, result({ id: 'STOCK_VALUATION', title: 'Stock valuation' })),
    }, `/reports?report=STOCK_VALUATION&projectId=${P2}`);
    expect(await screen.findByRole('table', { name: /Stock valuation/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Report')).toHaveValue('STOCK_VALUATION');
    await waitFor(() => expect(screen.getByLabelText('Project')).toHaveValue(P2));
    expect(callsTo(mock, `/reports/STOCK_VALUATION?projectId=${P2}`)).toHaveLength(1);
    expect(urlsWith(mock, 'STOCK_ON_HAND')).toHaveLength(0);
  });

  // C5 (D-118): the valuation explains why its value can differ by cents from the movements' values; no other report.
  it('the stock valuation carries its rounding help', async () => {
    open('MANAGEMENT', null, {
      [`/reports/STOCK_VALUATION?projectId=${P2}`]: reply(200, result({ id: 'STOCK_VALUATION', title: 'Stock valuation' })),
    }, `/reports?report=STOCK_VALUATION&projectId=${P2}`);
    expect(await screen.findByText(/rounded to two decimal places on its own/)).toBeInTheDocument();
  });

  it('the rounding sentence shows once: the server note replaces the help when the valuation carries it (T3 minor)', async () => {
    const note = "Each value is rounded to two decimal places on its own, so a stock value can differ by a few hundredths from the sum of its movements' values.";
    open('MANAGEMENT', null, {
      [`/reports/STOCK_VALUATION?projectId=${P2}`]: reply(200, result({ id: 'STOCK_VALUATION', title: 'Stock valuation', notes: [note] })),
    }, `/reports?report=STOCK_VALUATION&projectId=${P2}`);
    await screen.findByRole('table', { name: /Stock valuation/ });
    expect(screen.getAllByText(/rounded to two decimal places on its own/)).toHaveLength(1);
  });

  it('stock on hand shows no rounding help', async () => {
    open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, result()) });
    await screen.findByRole('table', { name: /Stock on hand/ });
    expect(screen.queryByText(/rounded to two decimal places on its own/)).not.toBeInTheDocument();
  });

  it('a period report opens on the window the link names', async () => {
    const mock = open('MANAGEMENT', null, {
      '/reports/MOVERS?from=2026-10-01&to=2026-10-31': reply(200, result({ id: 'MOVERS', title: 'Fast and slow movers' })),
    }, '/reports?report=MOVERS&from=2026-10-01&to=2026-10-31');
    expect(await screen.findByRole('table', { name: /Fast and slow movers/ })).toBeInTheDocument();
    expect(screen.getByLabelText('From')).toHaveValue('2026-10-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-10-31');
    expect(callsTo(mock, '/reports/MOVERS?from=2026-10-01&to=2026-10-31')).toHaveLength(1);
  });

  it('choosing a report and a project writes them to the address', async () => {
    open('MANAGEMENT', null, {
      '/reports/STOCK_ON_HAND': reply(200, result()),
      '/reports/STOCK_VALUATION': reply(200, result({ id: 'STOCK_VALUATION', title: 'Stock valuation' })),
      [`/reports/STOCK_VALUATION?projectId=${P1}`]: reply(200, result({ id: 'STOCK_VALUATION', title: 'Stock valuation' })),
    });
    await screen.findByRole('table', { name: /Stock on hand/ });
    expect(screen.getByTestId('search')).toHaveTextContent(/^$/);
    fireEvent.change(screen.getByLabelText('Report'), { target: { value: 'STOCK_VALUATION' } });
    await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent('?report=STOCK_VALUATION'));
    await screen.findByRole('option', { name: 'Westlands' });
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: P1 } });
    await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent(`?report=STOCK_VALUATION&projectId=${P1}`));
  });

  describe('remembered filters and chips (M23)', () => {
    const STORE = 'raseed.filters.u.reports';
    const NOW = '2026-11-20T09:00:00.000Z';
    const returnsDefault = '/reports/RETURNS?from=2026-10-22&to=2026-11-20';
    const returns = reply(200, result({ id: 'RETURNS', title: 'Returns' }));

    it('opening Reports from the navigation restores the last report and project, and asks once', async () => {
      localStorage.setItem(STORE, JSON.stringify({ report: 'STOCK_VALUATION', projectId: P2 }));
      const mock = open('MANAGEMENT', null, {
        [`/reports/STOCK_VALUATION?projectId=${P2}`]: reply(200, result({ id: 'STOCK_VALUATION', title: 'Stock valuation' })),
      });
      expect(await screen.findByRole('table', { name: /Stock valuation/ })).toBeInTheDocument();
      expect(screen.getByLabelText('Report')).toHaveValue('STOCK_VALUATION');
      expect(urlsWith(mock, '/reports/')).toHaveLength(1);
      expect(callsTo(mock, `/reports/STOCK_VALUATION?projectId=${P2}`)).toHaveLength(1);
    });

    it('dates are not restored: the default 30 days apply', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(NOW));
      localStorage.setItem(STORE, JSON.stringify({ report: 'RETURNS', from: '2026-01-01', to: '2026-01-31' }));
      const mock = open('MANAGEMENT', null, { [returnsDefault]: returns });
      await screen.findByRole('region', { name: 'Returns' });
      expect(callsTo(mock, returnsDefault)).toHaveLength(1);
      expect(screen.getByLabelText('From')).toHaveValue('2026-10-22');
    });

    it("a link's report wins over the stored one", async () => {
      localStorage.setItem(STORE, JSON.stringify({ report: 'STOCK_VALUATION', projectId: P2 }));
      const mock = open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, result()) }, '/reports?report=STOCK_ON_HAND');
      await screen.findByRole('table', { name: /Stock on hand/ });
      expect(screen.getByLabelText('Report')).toHaveValue('STOCK_ON_HAND');
      expect(urlsWith(mock, 'STOCK_VALUATION')).toHaveLength(0);
      expect(urlsWith(mock, P2)).toHaveLength(0);
    });

    it("a scoped role's stored project is never sent", async () => {
      localStorage.setItem(STORE, JSON.stringify({ report: 'STOCK_ON_HAND', projectId: P2 }));
      const mock = open('STOREKEEPER', P1, { [`/reports/STOCK_ON_HAND?projectId=${P1}`]: reply(200, result()) });
      await screen.findByRole('table', { name: /Stock on hand/ });
      expect(callsTo(mock, `/reports/STOCK_ON_HAND?projectId=${P1}`)).toHaveLength(1);
      expect(urlsWith(mock, P2)).toHaveLength(0);
    });

    it('the period chip removes the window and goes back to the last 30 days', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(NOW));
      const mock = open('MANAGEMENT', null, {
        [returnsDefault]: returns,
        '/reports/RETURNS?from=2026-10-01&to=2026-10-31': returns,
      }, '/reports?report=RETURNS&from=2026-10-01&to=2026-10-31');
      await screen.findByRole('region', { name: 'Returns' });
      expect(screen.getByLabelText('Period')).toHaveValue('custom');
      fireEvent.click(screen.getByRole('button', { name: /Remove filter Period: .*2026-10-01\sto\s2026-10-31/ }));
      await waitFor(() => expect(callsTo(mock, returnsDefault)).toHaveLength(1));
      expect(screen.getByTestId('search').textContent).not.toMatch(/from|to=/);
      expect(screen.getByLabelText('Period')).toHaveValue('last30');
      expect(screen.queryByRole('list', { name: 'Active filters' })).not.toBeInTheDocument();
    });

    it('the project chip goes back to all projects', async () => {
      const mock = open('MANAGEMENT', null, {
        [`/reports/STOCK_VALUATION?projectId=${P1}`]: reply(200, result({ id: 'STOCK_VALUATION', title: 'Stock valuation' })),
        '/reports/STOCK_VALUATION': reply(200, result({ id: 'STOCK_VALUATION', title: 'Stock valuation' })),
      }, `/reports?report=STOCK_VALUATION&projectId=${P1}`);
      await screen.findByRole('table', { name: /Stock valuation/ });
      fireEvent.click(await screen.findByRole('button', { name: /Remove filter Project: .*Westlands/ }));
      await waitFor(() => expect(callsTo(mock, '/reports/STOCK_VALUATION')).not.toHaveLength(0));
      await waitFor(() => expect(screen.getByLabelText('Project')).toHaveValue(''));
      expect(screen.getByTestId('search')).toHaveTextContent('?report=STOCK_VALUATION');
      expect(screen.getByTestId('search').textContent).not.toContain('projectId');
      expect(JSON.parse(localStorage.getItem(STORE)!)).toEqual({ report: 'STOCK_VALUATION' });
    });

    it('Last 7 days writes from and to in one change', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(NOW));
      const mock = open('MANAGEMENT', null, {
        [returnsDefault]: returns,
        '/reports/RETURNS?from=2026-11-14&to=2026-11-20': returns,
      }, '/reports?report=RETURNS');
      await screen.findByRole('region', { name: 'Returns' });
      fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'last7' } });
      await waitFor(() => expect(callsTo(mock, '/reports/RETURNS?from=2026-11-14&to=2026-11-20')).toHaveLength(1));
      expect(screen.getByTestId('search')).toHaveTextContent('from=2026-11-14&to=2026-11-20');
    });
  });

  it('a scoped role keeps its home project and a report it may run, whatever the link says (D-031)', async () => {
    const mock = open('STOREKEEPER', P1, {
      [`/reports/STOCK_ON_HAND?projectId=${P1}`]: reply(200, result()),
    }, `/reports?report=STOCK_VALUATION&projectId=${P2}`);
    expect(await screen.findByRole('table', { name: /Stock on hand/ })).toBeInTheDocument();
    expect(callsTo(mock, `/reports/STOCK_ON_HAND?projectId=${P1}`)).toHaveLength(1);
    expect(urlsWith(mock, 'STOCK_VALUATION')).toHaveLength(0);
    expect(urlsWith(mock, P2)).toHaveLength(0);
  });

  it('has one page heading', async () => {
    open('STORES_MANAGER', null, { '/reports/STOCK_ON_HAND': reply(200, result()) });
    await screen.findByRole('table', { name: /Stock on hand/ });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('lists only the reports the role may run: no audit log for the stores manager, the asset reports instead', async () => {
    open('STORES_MANAGER', null, { '/reports/STOCK_ON_HAND': reply(200, result()) });
    await screen.findByLabelText('Report');
    expect(optionNames()).toEqual(['Stock on hand', 'Stock valuation', 'Fast and slow movers', 'Consumption', 'Plan vs actual', 'Transfers', 'Returns', 'Purchases by supplier', 'Asset register', 'Asset assignments']);
  });

  it('lists the audit log for management, and valuation and movers not for a storekeeper', async () => {
    open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, result()) });
    await screen.findByLabelText('Report');
    expect(optionNames()).toEqual(expect.arrayContaining(['Audit log', 'Asset register', 'Asset assignments']));
  });

  it('shows a storekeeper only the four reports of their role', async () => {
    open('STOREKEEPER', P1, { ['/reports/STOCK_ON_HAND?projectId=' + P1]: reply(200, result()) });
    await screen.findByLabelText('Report');
    expect(optionNames()).toEqual(['Stock on hand', 'Plan vs actual', 'Transfers', 'Returns']);
  });

  it('always sends a scoped role its home project and offers no project choice', async () => {
    const mock = open('ACCOUNTANT', P1, { ['/reports/STOCK_ON_HAND?projectId=' + P1]: reply(200, result()) });
    await screen.findByText('CEM-01');
    expect(screen.queryByLabelText('Project')).not.toBeInTheDocument();
    expect(callsTo(mock, '/projects')).toHaveLength(0);
    expect(String(mock.mock.calls.find(([u]) => String(u).includes('/reports/'))?.[0])).toBe(`/api/reports/STOCK_ON_HAND?projectId=${P1}`);
  });

  it('offers a company-wide role a consolidated option that sends no projectId, and a project that does', async () => {
    const mock = open('STORES_MANAGER', null, {
      '/reports/STOCK_ON_HAND': reply(200, result()),
      ['/reports/STOCK_ON_HAND?projectId=' + P2]: reply(200, result({ title: 'Stock on hand · Karen' })),
    });
    await screen.findByText('CEM-01');
    expect(String(mock.mock.calls.find(([u]) => String(u).includes('/reports/'))?.[0])).toBe('/api/reports/STOCK_ON_HAND');
    const project = screen.getByLabelText('Project');
    expect(within(project).getByRole('option', { name: 'All projects (consolidated)' })).toBeInTheDocument();
    await userEvent.setup().selectOptions(project, P2);
    expect(await screen.findByRole('region', { name: 'Stock on hand · Karen' })).toBeInTheDocument();
  });

  it('builds the period query from company days, only for a period report', async () => {
    // 2026-11-20 23:30 UTC is already 21 Nov in Nairobi: the default "to" is the company day, not the device day.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T23:30:00.000Z'));
    const mock = open('MANAGEMENT', null, {
      '/reports/STOCK_ON_HAND': reply(200, result()),
      '/reports/RETURNS?from=2026-10-23&to=2026-11-21': reply(200, result({ id: 'RETURNS', title: 'Returns' })),
    });
    await screen.findByText('CEM-01');
    // No period inputs on an as-of-now report, and none sent.
    expect(screen.queryByLabelText('From')).not.toBeInTheDocument();
    expect(mock.mock.calls.some(([u]) => String(u).includes('from='))).toBe(false);

    await userEvent.setup().selectOptions(screen.getByLabelText('Report'), 'RETURNS');
    expect(await screen.findByRole('region', { name: 'Returns' })).toBeInTheDocument();
    expect(screen.getByLabelText('From')).toHaveValue('2026-10-23');
    expect(screen.getByLabelText('To')).toHaveValue('2026-11-21');
  });

  it('does not ask while the period is invalid (from after to)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T23:30:00.000Z'));
    const mock = open('MANAGEMENT', null, {
      '/reports/STOCK_ON_HAND': reply(200, result()),
      '/reports/RETURNS?from=2026-10-23&to=2026-11-21': reply(200, result({ id: 'RETURNS', title: 'Returns' })),
    });
    await screen.findByText('CEM-01');
    await userEvent.setup().selectOptions(screen.getByLabelText('Report'), 'RETURNS');
    await screen.findByRole('region', { name: 'Returns' });
    const before = mock.mock.calls.length;
    // The browser refuses to type it, so the state is set directly.
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2099-01-01' } });
    expect(await screen.findByText(/Choose a valid period/)).toBeInTheDocument();
    // Said once through the live region.
    expect(announce.mock.calls).toEqual([['Choose a valid period: both dates are needed and the start must not be after the end.']]);
    expect(mock.mock.calls.length).toBe(before);
    expect(screen.queryByRole('region', { name: 'Returns' })).not.toBeInTheDocument();
  });

  it('shows the server values untouched: formatted by kind, subtotal bold, totals row, notes, provisional', async () => {
    open('MANAGEMENT', null, {
      '/reports/STOCK_ON_HAND': reply(200, result({ provisional: true, notes: ['Cumulative to date.'] })),
    });
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(within(rows[1]!).getByText('1,234.5')).toBeInTheDocument();
    expect(within(rows[1]!).getAllByText('864,150.00')).toHaveLength(1);
    expect(within(rows[1]!).getByText('12.5%')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('2026-11-03')).toBeInTheDocument();
    expect(rows[2]).toHaveAttribute('data-row-kind', 'SUBTOTAL');
    expect(rows[2]!.className).toContain('font-bold');
    expect(rows[1]!.className).not.toContain('font-bold');
    const totals = screen.getByTestId('totals-row');
    expect(within(totals).getByText('Total')).toBeInTheDocument();
    expect(within(totals).getByText('864,150.00')).toBeInTheDocument();
    expect(screen.getByTestId('provisional-badge')).toBeInTheDocument();
    expect(screen.getByText('Cumulative to date.')).toBeInTheDocument();
  });

  it('purchases by supplier: on a phone each row is a card with its labels, an unpriced value is left out, the total keeps its place (D-242)', async () => {
    open('ACCOUNTANT', P1, {
      '/reports/PURCHASES': reply(200, result({
        id: 'PURCHASES', title: 'Purchases by supplier', provisional: true,
        columns: [
          { key: 'supplier', label: 'Supplier', kind: 'text' }, { key: 'code', label: 'Code', kind: 'text' }, { key: 'name', label: 'Item', kind: 'text' },
          { key: 'unit', label: 'Unit', kind: 'text' }, { key: 'receipts', label: 'Receipt lines', kind: 'int' }, { key: 'qty', label: 'Quantity', kind: 'qty' },
          { key: 'value', label: 'Value', kind: 'money' }, { key: 'unpricedReceipts', label: 'Without a price', kind: 'int' },
        ],
        rows: [
          { rowKind: 'ITEM', supplier: 'Bamburi', itemId: 'i1', code: 'CEM-01', name: 'Cement', unit: 'bag', receipts: '2', qty: '30', value: null, unpricedReceipts: '2' },
          { rowKind: 'SUBTOTAL', supplier: 'Bamburi', itemId: null, code: null, name: 'Subtotal', unit: null, receipts: '2', qty: null, value: null, unpricedReceipts: '2' },
        ],
        totals: { receipts: '2', unpricedReceipts: '2' },
        notes: ['Goods returned to suppliers are not taken off.'],
      })),
    }, '/reports?report=PURCHASES');
    const table = await screen.findByRole('table', { name: /Purchases by supplier/ });
    const [, item, subtotal] = within(table).getAllByRole('row');
    const cells = within(item!).getAllByRole('cell');
    expect(cells.map((c) => c.getAttribute('data-label'))).toEqual(['Supplier', null, null, 'Unit', 'Receipt lines', 'Quantity', 'Value', 'Without a price']);
    // Blank, not 0.00, and no empty label on the card.
    expect(cells[6]).toHaveTextContent(/^$/);
    expect(cells[6]!.className).toContain('hidden sm:table-cell');
    expect(within(item!).getByRole('link', { name: 'Cement' })).toHaveAttribute('href', '/items/i1/card');
    expect(subtotal).toHaveAttribute('data-row-kind', 'SUBTOTAL');
    const totals = within(screen.getByTestId('totals-row')).getAllByRole('cell');
    expect(totals[0]).toHaveTextContent('Total');
    expect(totals[4]).toHaveTextContent(/^2$/);
    expect(totals[6]).toHaveTextContent(/^$/);
    expect(screen.getByTestId('provisional-badge')).toBeInTheDocument();
  });

  it('money column headers carry the company currency', async () => {
    open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, result()) });
    const table = await screen.findByRole('table');
    const valueHeader = within(table).getByRole('columnheader', { name: /^Value/ });
    expect(valueHeader.textContent).toBe('Value (KES)');
    const unit = valueHeader.querySelector('bdi')!;
    expect(unit.textContent).toBe('(KES)');
    expect(valueHeader.lastElementChild).toBe(unit);
    for (const label of ['Code', 'Item', 'Quantity', 'Share', 'Day']) {
      expect(within(table).getByRole('columnheader', { name: label }).querySelector('bdi')).toBeNull();
    }
    // Cells stay bare figures.
    expect(within(within(table).getAllByRole('row')[1]!).getByText('864,150.00').querySelector('bdi')).toBeNull();
  });

  it('money column headers carry the company currency in Arabic', async () => {
    await setLocale('ar');
    open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, result({ locale: 'ar' })) });
    const table = await screen.findByRole('table');
    const valueHeader = within(table).getByRole('columnheader', { name: /^Value/ });
    expect(valueHeader.querySelector('bdi')!.textContent).toBe('(شلن)');
    expect(within(table).getByRole('columnheader', { name: 'Quantity' }).querySelector('bdi')).toBeNull();
  });

  // Decoys: the label follows the company's currency (here USD), not a constant or the KES default.
  it('the money header carries the label of the company currency, not a fixed one', async () => {
    const usd = reply(200, {
      accessToken: 't',
      user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'en', homeProjectId: null },
      company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi', currency: 'USD' },
    });
    open('MANAGEMENT', null, { '/auth/refresh': usd, '/reports/STOCK_ON_HAND': reply(200, result()) });
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('columnheader', { name: /^Value/ }).querySelector('bdi')!.textContent).toBe('(USD)');
  });

  it('the money header carries the Arabic label of the company currency in an Arabic report', async () => {
    await setLocale('ar');
    const usd = reply(200, {
      accessToken: 't',
      user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'ar', homeProjectId: null },
      company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'ar', timezone: 'Africa/Nairobi', currency: 'USD' },
    });
    open('MANAGEMENT', null, { '/auth/refresh': usd, '/reports/STOCK_ON_HAND': reply(200, result({ locale: 'ar' })) });
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('columnheader', { name: /^Value/ }).querySelector('bdi')!.textContent).toBe('(دولار)');
  });

  it('follows the report\'s language (result.locale), not the UI\'s: item names and the totals label', async () => {
    // The UI is English; the report came back in Arabic, so names and the totals label are Arabic.
    open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, result({ locale: 'ar' })) });
    await screen.findByRole('table');
    expect(screen.getByText('أسمنت')).toBeInTheDocument();
    expect(screen.queryByText('Cement')).not.toBeInTheDocument();
    const totals = screen.getByTestId('totals-row');
    // The UI booted in English, so the Arabic label waits for the Arabic chunk (M12).
    expect(await within(totals).findByText('الإجمالي')).toBeInTheDocument();
    expect(within(totals).queryByText('Total')).not.toBeInTheDocument();
  });

  // Ruling M3b-R7: the audit log is company-wide only.
  it('offers no project picker for the audit log and sends it no projectId', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T09:00:00.000Z'));
    const audit = '/reports/AUDIT_LOG?from=2026-10-22&to=2026-11-20';
    const mock = open('MANAGEMENT', null, {
      '/reports/STOCK_ON_HAND': reply(200, result()),
      ['/reports/STOCK_ON_HAND?projectId=' + P2]: reply(200, result({ title: 'Stock on hand · Karen' })),
      [audit]: reply(200, result({ id: 'AUDIT_LOG', title: 'Audit log', totals: undefined })),
      [audit + '&projectId=' + P2]: reply(200, result({ id: 'AUDIT_LOG', title: 'Audit log · Karen', totals: undefined })),
    });
    const u = userEvent.setup();
    const project = await screen.findByLabelText('Project');
    await waitFor(() => expect(within(project).getByRole('option', { name: 'Karen' })).toBeInTheDocument());
    await u.selectOptions(project, P2);
    await screen.findByRole('region', { name: 'Stock on hand · Karen' });

    await u.selectOptions(screen.getByLabelText('Report'), 'AUDIT_LOG');
    expect(await screen.findByRole('region', { name: 'Audit log' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Project')).not.toBeInTheDocument();
    const asked = mock.mock.calls.map(([url]) => String(url)).filter((url) => url.includes('/reports/AUDIT_LOG'));
    expect(asked).toEqual(['/api' + audit]);
  });

  it('renders sections as separate tables under their headings', async () => {
    open('MANAGEMENT', null, {
      '/reports/STOCK_ON_HAND': reply(200, result({
        sections: [{ key: 'FAST', label: 'Fast movers' }, { key: 'SLOW', label: 'Slow movers' }],
        rows: [
          { rowKind: 'ITEM', section: 'FAST', code: 'A', name: 'Alpha', qty: '1', value: '1', share: '1', day: null },
          { rowKind: 'ITEM', section: 'SLOW', code: 'B', name: 'Beta', qty: '2', value: '2', share: '2', day: null },
        ],
      })),
    });
    await screen.findByRole('heading', { name: 'Fast movers' });
    expect(screen.getByRole('heading', { name: 'Slow movers' })).toBeInTheDocument();
    expect(screen.getAllByRole('table')).toHaveLength(2);
  });

  // M23 T2: a flat report sorts by a column; the sort lives in the address, never in the rows' order on the server.
  describe('sorting', () => {
    // 1,234.5 is the largest but sorts first as text ('1,234.5' < '20' < '5'): a formatted-string sort would fail.
    const flat = (over: Record<string, unknown> = {}) => result({
      rows: [
        { code: 'B-02', name: 'Anchor', nameEn: 'Anchor', nameAr: null, qty: '20', value: '200', share: null, day: '2026-11-02' },
        { code: 'C-03', name: 'Bolt', nameEn: 'Bolt', nameAr: null, qty: '1234.5', value: '864150', share: null, day: '2026-11-03' },
        { code: 'A-01', name: 'Cement', nameEn: 'Cement', nameAr: null, qty: '5', value: '50', share: null, day: '2026-11-01' },
      ],
      totals: { value: '864400' },
      ...over,
    });
    const codes = (table: HTMLElement) =>
      Array.from(table.querySelectorAll('tbody tr:not([data-testid="totals-row"]):not([aria-hidden])')).map((r) => r.querySelector('td')!.textContent);
    const qtyButton = () => screen.getByRole('button', { name: /^Quantity/ });

    it('sorts a flat report by a number column and marks the header', async () => {
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, flat()) });
      const table = await screen.findByRole('table');
      expect(within(table).getByRole('columnheader', { name: 'Quantity' })).not.toHaveAttribute('aria-sort');
      await userEvent.setup().click(qtyButton());
      expect(within(table).getByRole('columnheader', { name: 'Quantity' })).toHaveAttribute('aria-sort', 'ascending');
      expect(codes(table)).toEqual(['A-01', 'B-02', 'C-03']);
      expect(screen.getByTestId('search')).toHaveTextContent('?sort=qty&dir=asc');
      // Only the sorted column carries aria-sort.
      expect(table.querySelectorAll('[aria-sort]')).toHaveLength(1);
    });

    it('sorts money and day columns on the raw value, and text by what the reader sees', async () => {
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, flat()) });
      const table = await screen.findByRole('table');
      const u = userEvent.setup();
      await u.click(screen.getByRole('button', { name: /^Value/ }));
      expect(codes(table)).toEqual(['A-01', 'B-02', 'C-03']);
      await u.click(screen.getByRole('button', { name: /^Day/ }));
      expect(codes(table)).toEqual(['A-01', 'B-02', 'C-03']);
      await u.click(screen.getByRole('button', { name: /^Item/ }));
      expect(codes(table)).toEqual(['B-02', 'C-03', 'A-01']);
    });

    it('a second click sorts descending', async () => {
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, flat()) });
      const table = await screen.findByRole('table');
      const u = userEvent.setup();
      await u.click(qtyButton());
      await u.click(qtyButton());
      expect(within(table).getByRole('columnheader', { name: 'Quantity' })).toHaveAttribute('aria-sort', 'descending');
      expect(codes(table)).toEqual(['C-03', 'B-02', 'A-01']);
      expect(screen.getByTestId('search')).toHaveTextContent('?sort=qty&dir=desc');
    });

    it('opening /reports?report=X&sort=qty&dir=desc shows it sorted', async () => {
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, flat()) }, '/reports?report=STOCK_ON_HAND&sort=qty&dir=desc');
      const table = await screen.findByRole('table');
      expect(codes(table)).toEqual(['C-03', 'B-02', 'A-01']);
      expect(within(table).getByRole('columnheader', { name: 'Quantity' })).toHaveAttribute('aria-sort', 'descending');
    });

    it('an unknown sort key in the address is ignored', async () => {
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, flat()) }, '/reports?sort=nope&dir=desc');
      const table = await screen.findByRole('table');
      expect(codes(table)).toEqual(['B-02', 'C-03', 'A-01']);
      expect(table.querySelector('[aria-sort]')).toBeNull();
    });

    it('the totals row stays last after sorting', async () => {
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, flat()) });
      const table = await screen.findByRole('table');
      const u = userEvent.setup();
      await u.click(qtyButton());
      await u.click(qtyButton());
      const rows = within(table).getAllByRole('row');
      expect(rows[rows.length - 1]).toBe(screen.getByTestId('totals-row'));
    });

    it('a grouped report offers no sort buttons', async () => {
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, result()) });
      const table = await screen.findByRole('table');
      expect(within(table).getAllByRole('columnheader').length).toBeGreaterThan(0);
      for (const header of within(table).getAllByRole('columnheader')) expect(within(header).queryByRole('button')).toBeNull();
      expect(table.querySelector('[aria-sort]')).toBeNull();
      expect(screen.queryByText(/can be sorted/)).not.toBeInTheDocument();
    });

    it('a sectioned report offers no sort buttons', async () => {
      open('MANAGEMENT', null, {
        '/reports/STOCK_ON_HAND': reply(200, result({
          sections: [{ key: 'FAST', label: 'Fast movers' }, { key: 'SLOW', label: 'Slow movers' }],
          rows: [
            { section: 'FAST', code: 'A', name: 'Alpha', qty: '1', value: '1', share: '1', day: null },
            { section: 'SLOW', code: 'B', name: 'Beta', qty: '2', value: '2', share: '2', day: null },
          ],
        })),
      }, '/reports?sort=qty&dir=desc');
      await screen.findByRole('heading', { name: 'Fast movers' });
      expect(screen.queryAllByRole('button').filter((b) => b.closest('th'))).toHaveLength(0);
    });

    // The currency label of a money header must survive the sortable header (the plain-th tests do not reach it).
    const valueHeader = (table: HTMLElement) => within(table).getByRole('columnheader', { name: /^Value/ });

    it('a sortable money header carries the company currency, and keeps it after sorting that column', async () => {
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, flat()) });
      const table = await screen.findByRole('table');
      expect(valueHeader(table).querySelector('bdi')?.textContent).toBe('(KES)');
      expect(within(valueHeader(table)).getByRole('button')).toBeInTheDocument();
      await userEvent.setup().click(screen.getByRole('button', { name: /^Value/ }));
      expect(valueHeader(table)).toHaveAttribute('aria-sort', 'ascending');
      expect(valueHeader(table).querySelector('bdi')?.textContent).toBe('(KES)');
    });

    it('a sortable money header carries the Arabic currency label in an Arabic report', async () => {
      await setLocale('ar');
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, flat({ locale: 'ar' })) });
      const table = await screen.findByRole('table');
      expect(within(valueHeader(table)).getByRole('button')).toBeInTheDocument();
      expect(valueHeader(table).querySelector('bdi')?.textContent).toBe('(شلن)');
    });

    it('a sortable money header carries the label of the company currency, not a fixed one', async () => {
      const usd = reply(200, {
        accessToken: 't',
        user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'en', homeProjectId: null },
        company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi', currency: 'USD' },
      });
      open('MANAGEMENT', null, { '/auth/refresh': usd, '/reports/STOCK_ON_HAND': reply(200, flat()) });
      const table = await screen.findByRole('table');
      expect(within(valueHeader(table)).getByRole('button')).toBeInTheDocument();
      expect(valueHeader(table).querySelector('bdi')?.textContent).toBe('(USD)');
    });

    it('a sortable report says so in the table caption', async () => {
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, flat()) });
      expect(await screen.findByRole('table', { name: /Columns with a button in their header can be sorted/ })).toBeInTheDocument();
    });

    it('a windowed report sorts every row, not the window', async () => {
      const many = Array.from({ length: 250 }, (_, i) => ({
        code: `C-${String(i + 1).padStart(3, '0')}`, name: `Item ${i + 1}`, nameEn: `Item ${i + 1}`, nameAr: null, qty: String(i + 1), value: '10', share: null, day: null,
      }));
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, flat({ rows: many, totals: { value: '2500' } })) });
      const table = await screen.findByRole('table');
      expect(table).toHaveAttribute('aria-rowcount');
      expect(screen.queryByText('C-250')).not.toBeInTheDocument();
      const u = userEvent.setup();
      await u.click(qtyButton());
      await u.click(qtyButton());
      expect(codes(table)[0]).toBe('C-250');
      expect(screen.queryByText('C-001')).not.toBeInTheDocument();
      expect(table.querySelector('tbody tr[aria-rowindex]')).toHaveAttribute('aria-rowindex', '2');
      expect(screen.getByTestId('totals-row')).toHaveAttribute('aria-rowindex', '252');
    });

    it('changing the report clears the sort', async () => {
      open('MANAGEMENT', null, {
        '/reports/STOCK_ON_HAND': reply(200, flat()),
        '/reports/STOCK_VALUATION': reply(200, flat({ id: 'STOCK_VALUATION', title: 'Stock valuation' })),
      });
      await screen.findByRole('table');
      await userEvent.setup().click(qtyButton());
      expect(screen.getByTestId('search')).toHaveTextContent('sort=qty');
      fireEvent.change(screen.getByLabelText('Report'), { target: { value: 'STOCK_VALUATION' } });
      await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent('?report=STOCK_VALUATION'));
      expect(screen.getByTestId('search').textContent).not.toMatch(/sort|dir/);
      await screen.findByRole('table', { name: /Stock valuation/ });
      expect(document.querySelector('[aria-sort]')).toBeNull();
    });

    it('the download sends no sort', async () => {
      spyOnSave();
      const mock = open('MANAGEMENT', null, {
        '/reports/STOCK_ON_HAND': reply(200, flat()),
        '/reports/STOCK_ON_HAND.pdf': fileReply('stock-on-hand.pdf'),
      }, '/reports?report=STOCK_ON_HAND&sort=qty&dir=desc');
      await userEvent.setup().click(await screen.findByRole('button', { name: 'Download PDF' }));
      await waitFor(() => expect(callsTo(mock, '/reports/STOCK_ON_HAND.pdf')).toHaveLength(1));
      expect(String(callsTo(mock, '/reports/STOCK_ON_HAND.pdf')[0]![0])).not.toMatch(/sort|dir/);
    });
  });

  describe('downloads', () => {
    const stubSave = () => spyOnSave();

    it('saves the file under the server\'s filename, with the report\'s filters', async () => {
      const { saved: names, revoke } = stubSave();
      const mock = open('MANAGEMENT', null, {
        '/reports/STOCK_ON_HAND': reply(200, result()),
        '/reports/STOCK_ON_HAND.xlsx': fileReply('stock-on-hand-2026-11-20.xlsx', 'application/vnd.ms-excel'),
        '/reports/STOCK_ON_HAND.pdf': fileReply('stock-on-hand-2026-11-20.pdf'),
      });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('button', { name: 'Download Excel' }));
      await waitFor(() => expect(names).toEqual(['stock-on-hand-2026-11-20.xlsx']));
      await u.click(screen.getByRole('button', { name: 'Download PDF' }));
      await waitFor(() => expect(names).toEqual(['stock-on-hand-2026-11-20.xlsx', 'stock-on-hand-2026-11-20.pdf']));
      await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:x'));
      const sent = callsTo(mock, '/reports/STOCK_ON_HAND.pdf')[0]!;
      expect((sent[1] as RequestInit).headers).toMatchObject({ authorization: 'Bearer t' });
    });

    it('translates REPORT_TOO_LARGE with its count', async () => {
      stubSave();
      open('MANAGEMENT', null, {
        '/reports/STOCK_ON_HAND': reply(200, result()),
        '/reports/STOCK_ON_HAND.pdf': reply(422, { code: 'REPORT_TOO_LARGE', details: { count: 12345, limit: 5000 } }),
      });
      await userEvent.setup().click(await screen.findByRole('button', { name: 'Download PDF' }));
      expect(await screen.findByText(/This report has 12,345 rows/)).toBeInTheDocument();
    });

    it('translates EXPORT_FAILED arriving as a coded 503', async () => {
      stubSave();
      open('MANAGEMENT', null, {
        '/reports/STOCK_ON_HAND': reply(200, result()),
        '/reports/STOCK_ON_HAND.pdf': reply(503, { code: 'EXPORT_FAILED' }),
      });
      await userEvent.setup().click(await screen.findByRole('button', { name: 'Download PDF' }));
      expect(await screen.findByText('The export could not be produced. Try again.')).toBeInTheDocument();
    });
  });

  describe('stale responses', () => {
    const KAREN = '/reports/STOCK_ON_HAND?projectId=' + P2;

    it('keeps the newer report on screen when the older request answers last', async () => {
      const older = deferred<Reply>();
      let first = true;
      open('STORES_MANAGER', null, {
        // The first (consolidated) read hangs; any later one is not asked for here.
        '/reports/STOCK_ON_HAND': () => { if (first) { first = false; return older.promise; } return reply(200, result()); },
        [KAREN]: reply(200, result({ title: 'Stock on hand · Karen' })),
      });
      const project = await screen.findByLabelText('Project');
      await waitFor(() => expect(within(project).getByRole('option', { name: 'Karen' })).toBeInTheDocument());
      await userEvent.setup().selectOptions(project, P2);
      expect(await screen.findByRole('region', { name: 'Stock on hand · Karen' })).toBeInTheDocument();

      older.resolve(reply(200, result({ title: 'Stock on hand · consolidated' })));
      await new Promise((r) => setTimeout(r, 20));

      expect(screen.getByRole('region', { name: 'Stock on hand · Karen' })).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: 'Stock on hand · consolidated' })).not.toBeInTheDocument();
    });

    it('does not save a file whose report was changed away from while it was being made', async () => {
      const { saved, create } = spyOnSave();
      const slow = deferred<Reply>();
      open('STORES_MANAGER', null, {
        '/reports/STOCK_ON_HAND': reply(200, result()),
        '/reports/STOCK_ON_HAND.pdf': () => slow.promise,
        [KAREN]: reply(200, result({ title: 'Stock on hand · Karen' })),
      });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('button', { name: 'Download PDF' }));
      await u.selectOptions(screen.getByLabelText('Project'), P2);
      expect(await screen.findByRole('region', { name: 'Stock on hand · Karen' })).toBeInTheDocument();

      slow.resolve(fileReply('consolidated.pdf'));
      await new Promise((r) => setTimeout(r, 20));

      expect(saved).toEqual([]);
      expect(create).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled();
    });
  });
  // M17-o (audit 11e, 11m): item cells open the item card; a long report draws only the rows near the viewport.
  describe('item links and windowing', () => {
    const manyRows = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        rowKind: 'ITEM', itemId: `id-${i}`, code: `C-${String(i).padStart(5, '0')}`, name: `Item ${i}`, nameEn: `Item ${i}`, nameAr: null,
        qty: '1', value: '10', share: null, day: null,
      }));

    it('an item cell is a link to the item card, a subtotal row has none', async () => {
      open('MANAGEMENT', null, {
        '/reports/STOCK_ON_HAND': reply(200, result({
          rows: [
            { rowKind: 'ITEM', itemId: 'abc-123', code: 'CEM-01', name: 'Cement', nameEn: 'Cement', nameAr: null, qty: '1', value: '10', share: null, day: null },
            { rowKind: 'SUBTOTAL', itemId: null, code: null, name: 'Subtotal', nameEn: null, nameAr: null, qty: null, value: '10', share: null, day: null },
          ],
        })),
      });
      expect(await screen.findByRole('link', { name: 'CEM-01' })).toHaveAttribute('href', '/items/abc-123/card');
      expect(screen.getByRole('link', { name: 'Cement' })).toHaveAttribute('href', '/items/abc-123/card');
      expect(screen.queryByRole('link', { name: 'Subtotal' })).not.toBeInTheDocument();
    });

    it('with 5,000 rows fewer than 100 are in the DOM, and scrolling renders later rows', async () => {
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, result({ rows: manyRows(5000), totals: { value: '50000' } })) });
      const table = await screen.findByRole('table', { name: /Stock on hand/ });
      const dataRows = () => table.querySelectorAll('tbody tr[data-row-kind="ITEM"]');
      expect(dataRows().length).toBeGreaterThan(0);
      expect(dataRows().length).toBeLessThan(100);
      expect(screen.getByText('C-00000')).toBeInTheDocument();
      expect(screen.queryByText('C-04000')).not.toBeInTheDocument();
      expect(screen.getByTestId('totals-row')).toBeInTheDocument();

      const box = table.closest('[role="region"]') as HTMLElement;
      box.scrollTop = 4000 * 44;
      fireEvent.scroll(box);
      expect(await screen.findByText('C-04000')).toBeInTheDocument();
      // The row keeps its index in the whole table (header = 1), not its place in the window (M18, D-176).
      expect(screen.getByText('C-04000').closest('tr')).toHaveAttribute('aria-rowindex', '4002');
      expect(screen.getByTestId('window-pad-top')).toHaveAttribute('aria-hidden', 'true');
      expect(screen.getByTestId('window-pad-bottom')).toHaveAttribute('aria-hidden', 'true');
      expect(screen.queryByText('C-00000')).not.toBeInTheDocument();
      expect(dataRows().length).toBeLessThan(100);
      expect(screen.getByTestId('totals-row')).toBeInTheDocument();
    });

    it('a report of 200 rows or fewer is not windowed', async () => {
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, result({ rows: manyRows(200), totals: { value: '2000' } })) });
      const table = await screen.findByRole('table', { name: /Stock on hand/ });
      expect(table.querySelectorAll('tbody tr[data-row-kind="ITEM"]')).toHaveLength(200);
      expect(screen.queryByTestId('window-pad-bottom')).not.toBeInTheDocument();
      // Every row is in the DOM, so no row count or indexes are announced (M18, D-176).
      expect(table).not.toHaveAttribute('aria-rowcount');
      expect(table.querySelector('[aria-rowindex]')).toBeNull();
    });

    // M18 (audit-carry W1, D-176): the count and indexes a screen reader announces, the measured row height, print.
    it('a windowed table announces its full row count, and the header and totals rows their indexes', async () => {
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, result({ rows: manyRows(5000), totals: { value: '50000' } })) });
      const table = await screen.findByRole('table', { name: /Stock on hand/ });
      // Header + 5,000 data rows + totals.
      expect(table).toHaveAttribute('aria-rowcount', '5002');
      expect(table.querySelector('thead tr')).toHaveAttribute('aria-rowindex', '1');
      expect(table.querySelector('tbody tr[data-row-kind="ITEM"]')).toHaveAttribute('aria-rowindex', '2');
      expect(screen.getByTestId('totals-row')).toHaveAttribute('aria-rowindex', '5002');
    });

    it('a windowed table without a totals row counts the header and data rows only', async () => {
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, result({ rows: manyRows(300), totals: null })) });
      const table = await screen.findByRole('table', { name: /Stock on hand/ });
      expect(screen.queryByTestId('totals-row')).not.toBeInTheDocument();
      expect(table).toHaveAttribute('aria-rowcount', '301');
    });

    it('the window follows the measured row height, not the 44 px estimate', async () => {
      // A larger root font: every row lays out at 66 px. jsdom lays nothing out, so the row's box is stubbed.
      const rect = vi.spyOn(HTMLTableRowElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 66 } as DOMRect);
      try {
        open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, result({ rows: manyRows(5000), totals: { value: '50000' } })) });
        const table = await screen.findByRole('table', { name: /Stock on hand/ });
        await waitFor(() => expect(screen.getByTestId('window-pad-bottom')).toHaveStyle({ height: `${(5000 - 18) * 66}px` }));

        const box = table.closest('[role="region"]') as HTMLElement;
        box.scrollTop = 3000 * 66;
        fireEvent.scroll(box);
        // At 44 px the same offset would be row 4,500.
        expect(await screen.findByText('C-03000')).toBeInTheDocument();
        expect(screen.queryByText('C-04500')).not.toBeInTheDocument();
        expect(screen.getByTestId('window-pad-top')).toHaveStyle({ height: `${(3000 - 10) * 66}px` });
      } finally {
        rect.mockRestore();
      }
    });

    it('printing renders every row, and windowing comes back after where the reader was', async () => {
      open('MANAGEMENT', null, { '/reports/STOCK_ON_HAND': reply(200, result({ rows: manyRows(300), totals: { value: '3000' } })) });
      const table = await screen.findByRole('table', { name: /Stock on hand/ });
      const dataRows = () => table.querySelectorAll('tbody tr[data-row-kind="ITEM"]');
      expect(dataRows().length).toBeLessThan(100);
      const box = table.closest('[role="region"]') as HTMLElement;
      box.scrollTop = 250 * 44;
      fireEvent.scroll(box);
      expect(await screen.findByText('C-00250')).toBeInTheDocument();
      expect(screen.queryByText('C-00000')).not.toBeInTheDocument();

      // beforeprint renders synchronously: the rows are there as soon as the listener returns, read inside act()
      // before act's own flush (a plain setState would still be queued at that point).
      let duringDispatch = 0;
      act(() => {
        window.dispatchEvent(new Event('beforeprint'));
        duringDispatch = dataRows().length;
      });
      expect(duringDispatch).toBe(300);
      expect(dataRows()).toHaveLength(300);
      expect(screen.getByText('C-00299')).toBeInTheDocument();
      expect(screen.queryByTestId('window-pad-bottom')).not.toBeInTheDocument();
      expect(table).not.toHaveAttribute('aria-rowcount');
      expect(box.style.maxHeight).toBe('');

      // With no height limit the box's offset falls to 0 in a browser, with no scroll event; jsdom keeps it, so set it.
      box.scrollTop = 0;
      act(() => {
        window.dispatchEvent(new Event('afterprint'));
      });
      expect(dataRows().length).toBeLessThan(100);
      expect(table).toHaveAttribute('aria-rowcount', '302');
      // The reader is back where they were (M18 review m2), not at row 1.
      expect(box.scrollTop).toBe(250 * 44);
      expect(screen.getByText('C-00250')).toBeInTheDocument();
      expect(screen.queryByText('C-00000')).not.toBeInTheDocument();
      expect(screen.getByTestId('window-pad-top')).toBeInTheDocument();
    });
  });
});
