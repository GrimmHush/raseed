import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { COMPANY_ZONE, LATE, NAIROBI_DAY, pinProcessTimeZone } from '../test/timeZone';
import { TransferNew } from './TransferNew';
import { qu } from '../test/qtyUnit';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const P3 = '44444444-4444-4444-8444-444444444444';
const I1 = '33333333-3333-4333-8333-333333333333';

const project = (id: string, name: string) => ({
  id, name, status: 'ACTIVE', extraSeats: 0, storekeeperCanEnterPrices: false, requireApprovalOverPlan: false,
  createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
});
const cement = {
  id: I1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', categoryId: 'c', unit: 'bag', minQty: null,
  tracksExpiry: false, dimensions: null, pcsPerBox: null, m2PerBox: null, imageUrl: null, notes: null,
  customFields: null, active: true, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
};
const session = (role: string) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: P1 },
    company: { id: 'c', name: 'Co', defaultLocale: 'en', timezone: COMPANY_ZONE },
  });

function open(role: string, handlers: Parameters<typeof stubApi>[0] = {}) {
  const mock = stubApi({
    '/auth/refresh': session(role),
    '/projects': reply(200, { projects: role === 'STOREKEEPER' ? [project(P1, 'Westlands')] : [project(P1, 'Westlands'), project(P2, 'Karen'), project(P3, 'Kilimani')] }),
    // A storekeeper's /projects holds only the home project; the destinations come from their own endpoint.
    [`/transfers/destinations?fromProjectId=${P1}`]: reply(200, [{ id: P2, name: 'Karen' }, { id: P3, name: 'Kilimani' }]),
    [`/transfers/destinations?fromProjectId=${P2}`]: reply(200, [{ id: P1, name: 'Westlands' }, { id: P3, name: 'Kilimani' }]),
    '/me': reply(200, { company: { backdateLimitDays: 7 } }),
    '/catalog/items?q=ce': reply(200, { items: [cement], nextCursor: null }),
    [`/stock/balance?itemId=${I1}&projectId=${P1}`]: reply(200, { qty: '25', avgCost: '10', value: '250', provisional: false }),
    ...handlers,
  });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/transfers/new']}>
        <Routes>
          <Route path="/transfers/new" element={<TransferNew />} />
          <Route path="/transfers/:id" element={<p>detail screen</p>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

async function pickCement(u: ReturnType<typeof userEvent.setup>) {
  await u.type(await screen.findByRole('combobox', { name: 'Find an item' }), 'ce');
  await u.click(await screen.findByRole('option', { name: /CEM-01/ }));
}
const optionsOf = (el: HTMLElement) => Array.from(el.querySelectorAll('option')).map((o) => o.textContent);
const posts = (mock: ReturnType<typeof stubApi>) => callsTo(mock, '/transfers').filter(([, init]) => init?.method === 'POST');

describe('TransferNew', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('has one page heading', async () => {
    open('STOREKEEPER');
    await screen.findByLabelText('To project');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  // Checklist 01: a clear back path on a nested screen.
  it('TransferNew and EditRequests have a back link: the dispatch form back to the transfers list', async () => {
    open('STOREKEEPER');
    await screen.findByLabelText('To project');
    expect(screen.getByRole('link', { name: 'All transfers' })).toHaveAttribute('href', '/transfers');
  });

  it("a storekeeper's dispatch form fixes the source to the home project and excludes it from destinations", async () => {
    open('STOREKEEPER');
    const to = await screen.findByLabelText('To project');
    await waitFor(() => expect(optionsOf(to)).toEqual(['Choose the destination project', 'Karen', 'Kilimani']));
    expect(screen.queryByLabelText('From project')).not.toBeInTheDocument();
    expect(screen.getByText('Westlands')).toBeInTheDocument();
  });

  it('a stores manager chooses the source, and it leaves the destinations', async () => {
    const u = userEvent.setup();
    open('STORES_MANAGER');
    await u.selectOptions(await screen.findByLabelText('From project'), P2);
    await waitFor(() => expect(optionsOf(screen.getByLabelText('To project'))).toEqual(['Choose the destination project', 'Westlands', 'Kilimani']));
  });

  it('shows the available quantity of each line and posts the dispatch', async () => {
    const u = userEvent.setup();
    const mock = open('STOREKEEPER', { '/transfers': reply(201, { id: 'new-id' }) });
    const to = await screen.findByLabelText('To project');
    await screen.findByRole('option', { name: 'Karen' });
    await u.selectOptions(to, P2);
    await pickCement(u);
    expect(await screen.findByText((_c, el) => el?.tagName === 'P' && el.textContent === `Available: ${qu('25', 'bag')}`)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '5' } });
    await u.click(screen.getByRole('button', { name: 'Dispatch' }));
    await screen.findByText('detail screen');
    expect(bodyOf(posts(mock)[0])).toMatchObject({ fromProjectId: P1, toProjectId: P2, lines: [{ itemId: I1, qty: '5' }] });
  });

  it('sends one clientCommandId, the same on retry (C11)', async () => {
    const u = userEvent.setup();
    let attempts = 0;
    const mock = open('STOREKEEPER', { '/transfers': () => (++attempts === 1 ? reply(500, { code: 'INTERNAL' }) : reply(200, { id: 'new-id' })) });
    const to = await screen.findByLabelText('To project');
    await screen.findByRole('option', { name: 'Karen' });
    await u.selectOptions(to, P2);
    await pickCement(u);
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '5' } });
    await u.click(screen.getByRole('button', { name: 'Dispatch' }));
    await waitFor(() => expect(posts(mock)).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Dispatch' })).toBeEnabled());
    await u.click(screen.getByRole('button', { name: 'Dispatch' }));
    await screen.findByText('detail screen');
    const [first, second] = posts(mock).map(bodyOf);
    expect(first!.clientCommandId).toMatch(/^[0-9a-f-]{36}$/);
    expect(second!.clientCommandId).toBe(first!.clientCommandId);
  });

  it('a changed form gets a new clientCommandId (a different transfer)', async () => {
    const u = userEvent.setup();
    let attempts = 0;
    const mock = open('STOREKEEPER', { '/transfers': () => (++attempts === 1 ? reply(500, { code: 'INTERNAL' }) : reply(201, { id: 'new-id' })) });
    const to = await screen.findByLabelText('To project');
    await screen.findByRole('option', { name: 'Karen' });
    await u.selectOptions(to, P2);
    await pickCement(u);
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '5' } });
    await u.click(screen.getByRole('button', { name: 'Dispatch' }));
    await waitFor(() => expect(posts(mock)).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Dispatch' })).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '6' } });
    await u.click(screen.getByRole('button', { name: 'Dispatch' }));
    await screen.findByText('detail screen');
    const [first, second] = posts(mock).map(bodyOf);
    expect(second!.clientCommandId).not.toBe(first!.clientCommandId);
  });

  it('a duplicate item line is refused client-side by the shared schema', async () => {
    const u = userEvent.setup();
    const mock = open('STOREKEEPER');
    const to = await screen.findByLabelText('To project');
    await screen.findByRole('option', { name: 'Karen' });
    await u.selectOptions(to, P2);
    await pickCement(u);
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '5' } });
    await u.click(screen.getByRole('button', { name: 'Add item' }));
    await pickCement(u);
    fireEvent.change(screen.getAllByLabelText('Quantity')[1]!, { target: { value: '2' } });
    await u.click(screen.getByRole('button', { name: 'Dispatch' }));
    expect(await screen.findByText('Each item may appear only once.')).toBeInTheDocument();
    expect(posts(mock)).toHaveLength(0);
  });

  it('removes a line', async () => {
    const u = userEvent.setup();
    open('STOREKEEPER');
    await pickCement(u);
    await u.click(screen.getByRole('button', { name: 'Add item' }));
    await u.click(screen.getByRole('button', { name: 'Remove line 2' }));
    await waitFor(() => expect(screen.queryByText('Line 2')).not.toBeInTheDocument());
  });
});

describe('TransferNew date bounds (D-024)', () => {
  pinProcessTimeZone('UTC');
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // The device (UTC) is on the 18th, the company (Nairobi) on the 19th: under a limit of 0 both ends
  // of the input must be the company's today, or min > max and no day can be picked.
  it("bounds both ends at the company's today, and defaults to it", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(LATE));
    open('STOREKEEPER', { '/me': reply(200, { company: { backdateLimitDays: 0 } }) });
    const date = await screen.findByLabelText('Date');
    await waitFor(() => expect(date).toHaveAttribute('min', NAIROBI_DAY));
    expect(date).toHaveAttribute('max', NAIROBI_DAY);
    expect(date).toHaveValue(NAIROBI_DAY);
  });
});
