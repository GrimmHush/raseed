import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MovementListRow } from '../api/queries';
import { AuthProvider, useAuth } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { callsToPath, deferred, reply, stubApi } from '../test/stubApi';
import { COMPANY_ZONE, LATE, NAIROBI_DAY } from '../test/timeZone';
import { Movements } from './Movements';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '55555555-5555-4555-8555-555555555555';
const ITEM = '22222222-2222-4222-8222-222222222222';
const STORE = 'raseed.filters.u.movements';

const row = (id: string, over: Partial<MovementListRow> = {}): MovementListRow => ({
  id, type: 'RECEIPT', direction: 'IN', occurredAt: '2026-11-10T09:00:00.000Z',
  project: { id: P1, name: 'Westlands' }, item: { id: ITEM, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', unit: 'bag' },
  qty: '100', unitPrice: '800', unitCost: '800', totalValue: '80000', pricePending: false,
  supplier: null, docNo: null, block: null, floor: null, apartment: null, element: null, supervisor: null, customFields: null,
  voided: false, voidReason: null, reason: null, returnReason: null, returnNote: null, transferId: null, documentId: null, ...over,
});
const page = (rows: MovementListRow[], nextCursor: string | null = null) => reply(200, { rows, nextCursor });
const session = (role: string) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: P1 },
    company: { id: 'c', name: 'Co', defaultLocale: 'en', timezone: COMPANY_ZONE },
  });
const field = (over: Record<string, unknown>) => ({
  id: 'f1', entity: 'MOVEMENT', key: 'gate', labelEn: 'Gate', labelAr: 'البوابة', type: 'TEXT', options: [], required: false, active: true, sortOrder: 0, ...over,
});
const ITEM_DETAIL = { id: ITEM, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', unit: 'bag', tracksExpiry: false, active: true };

function Where() {
  return <output data-testid="search">{useLocation().search}</output>;
}

/** The filters are read at mount, for a user, as behind the route guard. */
function SignedIn({ children }: { children: React.ReactNode }) {
  return useAuth().session ? <>{children}</> : null;
}

function open(role: string, handlers: Parameters<typeof stubApi>[0], entry = '/movements') {
  const mock = stubApi({
    '/auth/refresh': session(role),
    '/projects': reply(200, { projects: [{ id: P1, name: 'Westlands', status: 'ACTIVE' }, { id: P2, name: 'Karen', status: 'ARCHIVED' }] }),
    '/custom-fields?entity=MOVEMENT': reply(200, []),
    [`/catalog/items/${ITEM}`]: reply(200, ITEM_DETAIL),
    ...handlers,
  });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[entry]}><SignedIn><Movements /></SignedIn><Where /></MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

/** The queries the list was asked with, in order. */
const asked = (mock: ReturnType<typeof stubApi>) =>
  callsToPath(mock, '/movements').map(([url]) => Object.fromEntries(new URLSearchParams(String(url).split('?')[1] ?? '')));
const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent);

beforeEach(async () => {
  localStorage.clear();
  await initI18n();
  await setLocale('en');
});
afterEach(() => vi.unstubAllGlobals());

describe('Movements, the rows', () => {
  it('shows the outline first, then each movement with its item, project, quantity with unit and value', async () => {
    const answer = deferred<ReturnType<typeof page>>();
    open('MANAGEMENT', { '/movements': () => answer.promise });
    expect(await screen.findByTestId('table-skeleton')).toBeInTheDocument();
    expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'true');
    await act(async () => answer.resolve(page([row('a'), row('b', { type: 'ISSUE', direction: 'OUT', qty: '7', totalValue: '5600', block: 'B1', floor: '2', apartment: '7', supervisor: 'Omar' })])));

    expect(await screen.findByRole('heading', { level: 1, name: 'All movements' })).toBeInTheDocument();
    expect(headers()).toEqual(['Date', 'Type', 'Item', 'Project', 'Location', 'In', 'Out', 'Unit cost', 'Value']);
    const [receipt, issue] = bodyRows();
    expect(receipt).toHaveTextContent('Receipt');
    expect(receipt).toHaveTextContent('Westlands');
    expect(receipt!.querySelector('[data-cell="qty"]')).toHaveAttribute('data-label', 'In');
    expect(receipt!.querySelector('[data-cell="qty"]')!.textContent).toMatch(/100.*bag/);
    expect(receipt).toHaveTextContent('80,000.00');
    expect(issue!.querySelector('[data-cell="qty"]')).toHaveAttribute('data-label', 'Out');
    expect(issue).toHaveTextContent('B1 / 2 / 7');
    expect(issue).toHaveTextContent('Supervisor: Omar');
    expect(screen.getByRole('main')).not.toHaveAttribute('aria-busy');
  });

  it('keeps each part of a place in its own direction, so an Arabic floor stays between a Latin block and the apartment', async () => {
    open('MANAGEMENT', { '/movements': page([row('a', { type: 'ISSUE', direction: 'OUT', block: 'A', floor: 'الأول', apartment: '333', element: 'Slab' })]) });
    await screen.findByRole('table');
    // No invisible marks either: the text is what a copy of it holds.
    const cell = within(bodyRows()[0]!).getAllByRole('cell').find((c) => c.textContent === 'A / الأول / 333 / Slab')!;
    expect([...cell.querySelectorAll('bdi')].map((b) => b.textContent)).toEqual(['A', 'الأول', '333', 'Slab']);
  });

  it("dates a row on the company's day and opens the item's card on that day, in the row's project", async () => {
    open('MANAGEMENT', { '/movements': page([row('a', { occurredAt: LATE, project: { id: P2, name: 'Karen' } })]) });
    const link = await screen.findByRole('link', { name: /Cement/ });
    expect(within(bodyRows()[0]!).getAllByRole('cell')[0]).toHaveTextContent(NAIROBI_DAY);
    expect(link).toHaveAttribute('href', `/items/${ITEM}/card?projectId=${P2}&from=${NAIROBI_DAY}&to=${NAIROBI_DAY}`);
  });

  it('strikes a voided row through with its reason, and marks a receipt that waits for a price', async () => {
    open('MANAGEMENT', { '/movements': page([row('a', { voided: true, voidReason: 'Entered twice' }), row('b', { pricePending: true, unitCost: '0', totalValue: '0' })]) });
    await screen.findByRole('table');
    const [voided, pending] = bodyRows();
    expect(voided).toHaveClass('line-through');
    expect(voided).toHaveTextContent('Voided');
    expect(voided).toHaveTextContent('Reason: Entered twice');
    expect(pending).not.toHaveClass('line-through');
    expect(pending).toHaveTextContent('Price pending');
    // A value nobody knows yet is a dash, never a zero.
    expect(within(pending!).getAllByText('—')).toHaveLength(2);
  });

  it('links a transfer, shows the supplier and a return reason, and offers only a receipt\'s note (D-244)', async () => {
    open('STORES_MANAGER', {
      '/movements': page([
        row('a', { type: 'TRANSFER_IN', transferId: 't1' }),
        row('b', { supplier: 'Bamburi', docNo: 'DN-42' }),
        row('c', { type: 'RETURN_TO_SUPPLIER', direction: 'OUT', returnReason: 'OTHER', returnNote: 'Wrong size' }),
      ]),
    });
    expect(await screen.findByRole('link', { name: 'View transfer' })).toHaveAttribute('href', '/transfers/t1');
    const table = screen.getByRole('table');
    expect(table).toHaveTextContent('Supplier: Bamburi · Delivery note number: DN-42');
    expect(table).toHaveTextContent('Reason: Other · Wrong size');
    expect(within(table).getAllByRole('button').map((b) => b.textContent)).toEqual(['Print note']);
    expect(within(table).getAllByRole('row')[2]).toContainElement(within(table).getByRole('button'));
  });

  it('names a receipt and an issue by the reference on their note, the shared one for an entry of several items (D-244)', async () => {
    const ONE = '1a2b3c4d-0000-4000-8000-000000000001';
    const DOC = '9f8e7d6c-0000-4000-8000-000000000002';
    open('STORES_MANAGER', {
      '/movements': page([
        row(ONE, { voided: true }),
        row('b2b2b2b2-0000-4000-8000-000000000003', { type: 'ISSUE', direction: 'OUT', documentId: DOC }),
        row('c3c3c3c3-0000-4000-8000-000000000004', { type: 'ADJUSTMENT' }),
      ]),
    });
    await screen.findByRole('table');
    const [receipt, issue, adjustment] = bodyRows();
    expect(receipt).toHaveTextContent('Reference: 1A2B3C4D');
    expect(issue).toHaveTextContent('Reference: 9F8E7D6C');
    expect(issue).not.toHaveTextContent('B2B2B2B2');
    expect(adjustment).not.toHaveTextContent('Reference');
  });

  it('shows the values of active custom fields alone, in the reader\'s language', async () => {
    await setLocale('ar');
    open('MANAGEMENT', {
      '/movements': page([row('a', { customFields: { gate: 'North', old: 'Gone', empty: null } })]),
      '/custom-fields?entity=MOVEMENT': reply(200, [field({}), field({ id: 'f2', key: 'old', labelEn: 'Old', labelAr: 'قديم', active: false }), field({ id: 'f3', key: 'empty', labelAr: 'فارغ' })]),
    });
    const table = await screen.findByRole('table');
    await waitFor(() => expect(table).toHaveTextContent('البوابة: North'));
    expect(table).not.toHaveTextContent('Gone');
    expect(table).not.toHaveTextContent('فارغ');
    expect(screen.getByRole('heading', { level: 1, name: 'كل الحركات' })).toBeInTheDocument();
    expect(table.textContent).not.toMatch(/[٠-٩]/);
  });
});

describe('Movements, the filters', () => {
  it('sends each filter, writes it to the address, and remembers all but the dates', async () => {
    const mock = open('MANAGEMENT', { '/movements': page([row('a')]) });
    const user = userEvent.setup();
    await screen.findByRole('table');
    await screen.findByRole('option', { name: 'Karen' });
    await user.selectOptions(screen.getByLabelText('Project'), 'Karen');
    await user.selectOptions(screen.getByLabelText('Type'), 'Issue');
    await user.selectOptions(screen.getByLabelText('Period'), 'Last 7 days');
    await waitFor(() => expect(asked(mock).at(-1)).toMatchObject({ projectId: P2, type: 'ISSUE', from: expect.any(String), to: expect.any(String) }));
    expect(asked(mock)[0]).toEqual({});
    expect(screen.getByTestId('search')).toHaveTextContent(`projectId=${P2}&type=ISSUE&from=`);
    expect(JSON.parse(localStorage.getItem(STORE)!)).toEqual({ projectId: P2, type: 'ISSUE' });
    // One project: its column would repeat the filter.
    await screen.findByRole('table');
    expect(headers()).not.toContain('Project');

    await user.click(screen.getByRole('button', { name: 'Clear all' }));
    await waitFor(() => expect(asked(mock).at(-1)).toEqual({}));
    expect(screen.getByTestId('search')).toHaveTextContent(/^$/);
    expect(localStorage.getItem(STORE)).toBeNull();
  });

  it('opens on a linked item, names it in the picker and the chip, and removes it', async () => {
    const mock = open('ACCOUNTANT', { '/movements': page([row('a')]) }, `/movements?itemId=${ITEM}`);
    const chip = await screen.findByRole('button', { name: /^Remove filter Item:.*Cement/ });
    expect(asked(mock)).toEqual([{ itemId: ITEM }]);
    expect(screen.getByRole('button', { name: 'Change item' })).toBeInTheDocument();
    await userEvent.setup().click(chip);
    await waitFor(() => expect(asked(mock).at(-1)).toEqual({}));
    expect(screen.getByLabelText('Find an item')).toBeInTheDocument();
  });

  it('filters by an item found in the picker', async () => {
    const mock = open('STOREKEEPER', { '/movements': page([row('a')]), '/catalog/items': reply(200, { items: [ITEM_DETAIL], nextCursor: null }) });
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Find an item'), 'cem');
    await user.click(await screen.findByRole('option', { name: /CEM-01/ }));
    await waitFor(() => expect(asked(mock).at(-1)).toEqual({ itemId: ITEM }));
    expect(callsToPath(mock, `/catalog/items/${ITEM}`)).toHaveLength(0);
  });

  it('a scoped role has no project filter or column, and a project in its address is not sent', async () => {
    const mock = open('STOREKEEPER', { '/movements': page([row('a')]) }, `/movements?projectId=${P2}`);
    await screen.findByRole('table');
    expect(screen.queryByLabelText('Project')).not.toBeInTheDocument();
    expect(headers()).not.toContain('Project');
    expect(asked(mock)).toEqual([{}]);
    expect(callsToPath(mock, '/projects')).toHaveLength(0);
  });

  it('ignores a type it does not know', async () => {
    const mock = open('MANAGEMENT', { '/movements': page([row('a')]) }, '/movements?type=constructor');
    await screen.findByRole('table');
    expect(asked(mock)).toEqual([{}]);
    expect(screen.getByLabelText('Type')).toHaveValue('');
  });
});

describe('Movements, pages, empty and failed', () => {
  it('Load more adds the next page and then goes', async () => {
    const mock = open('MANAGEMENT', { '/movements': page([row('a')], 'next'), '/movements?type=RECEIPT&cursor=next': page([row('b')]), '/movements?type=RECEIPT': page([row('a')], 'next') }, '/movements?type=RECEIPT');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(bodyRows()).toHaveLength(2));
    expect(asked(mock)).toEqual([{ type: 'RECEIPT' }, { type: 'RECEIPT', cursor: 'next' }]);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('a page that arrives after the filter changed is not added to the new list', async () => {
    const slow = deferred<ReturnType<typeof page>>();
    open('MANAGEMENT', { '/movements?cursor=next': () => slow.promise, '/movements?type=ISSUE': page([row('issue', { item: { ...row('x').item, nameEn: 'Sand' } })]), '/movements': page([row('a')], 'next') });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Load more' }));
    await user.selectOptions(screen.getByLabelText('Type'), 'Issue');
    await screen.findByText('Sand');
    await act(async () => slow.resolve(page([row('late')])));
    expect(bodyRows()).toHaveLength(1);
    expect(screen.queryByText('Cement')).not.toBeInTheDocument();
  });

  it('with nothing recorded, says so and offers Record movement to those who may', async () => {
    open('STOREKEEPER', { '/movements': page([]) });
    const empty = await screen.findByTestId('empty-state');
    expect(empty).toHaveTextContent('No movements yet.');
    expect(within(empty).getByRole('link', { name: 'Record movement' })).toHaveAttribute('href', '/movements/new');
  });

  it('offers it to no one else, and a filter with no match says that instead', async () => {
    open('MANAGEMENT', { '/movements': page([]) });
    const empty = await screen.findByTestId('empty-state');
    expect(within(empty).queryByRole('link')).not.toBeInTheDocument();
    await userEvent.setup().selectOptions(screen.getByLabelText('Type'), 'Void');
    expect(await screen.findByText('No movements match these filters.')).toBeInTheDocument();
  });

  it('a failed read shows why and tries again', async () => {
    let fail = true;
    open('MANAGEMENT', { '/movements': () => (fail ? reply(500, { code: 'INTERNAL' }) : page([row('a')])) });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    fail = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
