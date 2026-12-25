import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { FIRST_PENDING_ROW_ID } from '../components/CardTable';
import { bodyOf, callsTo, deferred, fileReply, reply, spyOnSave, stubApi, type Reply } from '../test/stubApi';
import { ItemCard } from './ItemCard';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const I1 = '33333333-3333-4333-8333-333333333333';

const cement = {
  id: I1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', categoryId: 'c', unit: 'bag', minQty: null,
  tracksExpiry: false, dimensions: null, pcsPerBox: null, m2PerBox: null, imageUrl: null, notes: null,
  customFields: null, active: true, hasMovements: true, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
};
const project = (id: string, name: string) => ({
  id, name, status: 'ACTIVE', extraSeats: 0, storekeeperCanEnterPrices: false, requireApprovalOverPlan: false,
  createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
});

const bal = (qty: string, avgCost: string, value: string) => ({ qty, avgCost, value });
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, type: 'RECEIPT', direction: 'IN', projectId: P1, qty: '100', unitPrice: '700', unitCost: '700', totalValue: '70000',
  pricePending: false, occurredAt: '2026-11-03T09:00:00.000Z', voided: false, inBalance: true, negative: false,
  runningBalance: bal('100', '700', '70000'),
  actions: { void: false, correct: false, requestEdit: false }, voidReason: null, transferId: null, createdById: 'u1',
  ...over,
});
const card = (rows: unknown[], over: Record<string, unknown> = {}) =>
  reply(200, {
    rows,
    balance: { ...bal('100', '700', '70000'), provisional: false },
    openingBalance: bal('0', '0', '0'),
    pricePendingCount: 0,
    nextCursor: null,
    ...over,
  });

const sessionAs = (role: string) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: P1 },
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
  });

const CARD = `/items/${I1}/card?order=desc`;
const CARD_P1 = `/items/${I1}/card?projectId=${P1}&order=desc`;

function Where() {
  const { search } = useLocation();
  return <output data-testid="search">{search}</output>;
}

function open(role: string, handlers: Parameters<typeof stubApi>[0] = {}, entry = `/items/${I1}/card`) {
  const mock = stubApi({
    '/auth/refresh': sessionAs(role),
    [`/catalog/items/${I1}`]: reply(200, cement),
    '/projects': reply(200, { projects: [project(P1, 'Westlands'), project(P2, 'Karen')] }),
    ...handlers,
  });
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={[entry]}>
        <Routes><Route path="/items/:id/card" element={<ItemCard />} /></Routes>
        <Where />
      </MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

describe('ItemCard', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  // Deep links (checklist 01): the card's filters live in the address, so a link opens the same window.
  it('opening the card with ?projectId=&from=&to= reads that window', async () => {
    const windowUrl = `/items/${I1}/card?projectId=${P2}&from=2026-11-01&to=2026-11-30&order=desc`;
    const mock = open('STORES_MANAGER', { [windowUrl]: card([row('m1', { projectId: P2 })]) }, `/items/${I1}/card?projectId=${P2}&from=2026-11-01&to=2026-11-30`);
    await screen.findByTestId('balance-qty');
    expect(screen.getByLabelText('Project')).toHaveValue(P2);
    expect(screen.getByLabelText('From')).toHaveValue('2026-11-01');
    expect(screen.getByLabelText('To')).toHaveValue('2026-11-30');
    expect(callsTo(mock, windowUrl)).toHaveLength(1);
    expect(callsTo(mock, CARD)).toHaveLength(0);
  });

  it('opens with a header block: code, both names, unit, minimum quantity and the balance figures', async () => {
    open('STORES_MANAGER', {
      [`/catalog/items/${I1}`]: reply(200, { ...cement, minQty: '25' }),
      [CARD]: card([row('m1')]),
    });
    const qty = await screen.findByTestId('balance-qty');
    expect(screen.getByText('CEM-01')).toBeInTheDocument();
    expect(screen.getByText('Cement')).toBeInTheDocument();
    expect(screen.getByText('أسمنت')).toBeInTheDocument();
    expect(screen.getByText('Unit').nextSibling).toHaveTextContent('bag');
    expect(screen.getByTestId('card-min-qty')).toHaveTextContent('25 bag');
    // The balance is in the same card as the identity, not a separate band of tiles.
    const header = qty.closest('section[aria-label="Balance"]')!.parentElement!;
    expect(within(header).getByText('CEM-01')).toBeInTheDocument();
    expect(within(header).getByTestId('balance-value')).toHaveTextContent('70,000');
    expect(within(header).getByTestId('balance-avg')).toBeInTheDocument();
  });

  it('offers a help tip on average cost, and on price pending when a receipt waits for a price', async () => {
    open('STORES_MANAGER', { [CARD]: card([row('m1')], { pricePendingCount: 1 }) });
    await screen.findByTestId('balance-qty');
    expect(screen.getByRole('button', { name: 'What is average cost?' })).toBeInTheDocument();
    const pending = screen.getByRole('button', { name: 'What does price pending mean?' });
    expect(pending.closest('[role="status"]')).toBeNull();
  });

  it('shows a dash, not a zero, for an item with no minimum', async () => {
    open('STORES_MANAGER', { [CARD]: card([row('m1')]) });
    await screen.findByTestId('balance-qty');
    expect(screen.getByTestId('card-min-qty')).toHaveTextContent('—');
  });

  it('renders the header block in Arabic', async () => {
    await setLocale('ar');
    open('STORES_MANAGER', { [`/catalog/items/${I1}`]: reply(200, { ...cement, minQty: '25' }), [CARD]: card([row('m1')]) });
    await screen.findByTestId('balance-qty');
    expect(screen.getByText('الوحدة')).toBeInTheDocument();
    expect(screen.getByText('الحد الأدنى للكمية')).toBeInTheDocument();
    expect(screen.getByTestId('card-min-qty')).toHaveTextContent('25');
  });

  it('a filter the reader changes is written to the address', async () => {
    open('STORES_MANAGER', { [CARD]: card([row('m1')]), [CARD_P1]: card([row('m1')]), [`/items/${I1}/card?projectId=${P1}&from=2026-11-01&order=desc`]: card([row('m1')]) });
    await screen.findByTestId('balance-qty');
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: P1 } });
    await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent(`?projectId=${P1}`));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-01' } });
    await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent(`?projectId=${P1}&from=2026-11-01`));
  });

  describe('period presets and chips (M23)', () => {
    const range = (from: string, to: string) => `/items/${I1}/card?from=${from}&to=${to}&order=desc`;
    const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Nairobi' });

    it('the preset select sets the window', async () => {
      open('STORES_MANAGER', { [CARD]: card([row('m1')]) });
      await screen.findByTestId('balance-qty');
      fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'last7' } });
      await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent(/\?from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d/));
      expect(screen.getByLabelText('To')).toHaveValue(today());
      expect(screen.getByLabelText('Period')).toHaveValue('last7');
    });

    it('All dates clears both days', async () => {
      const entry = `/items/${I1}/card?from=2026-11-01&to=2026-11-30`;
      open('STORES_MANAGER', { [CARD]: card([row('m1')]), [range('2026-11-01', '2026-11-30')]: card([row('m1')]) }, entry);
      await screen.findByTestId('balance-qty');
      fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'all' } });
      await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent(/^$/));
      expect(screen.getByLabelText('From')).toHaveValue('');
      expect(screen.getByLabelText('To')).toHaveValue('');
    });

    it('a date chip clears the window', async () => {
      const entry = `/items/${I1}/card?from=2026-11-01&to=2026-11-30`;
      open('STORES_MANAGER', { [CARD]: card([row('m1')]), [range('2026-11-01', '2026-11-30')]: card([row('m1')]) }, entry);
      await screen.findByTestId('balance-qty');
      fireEvent.click(screen.getByRole('button', { name: /Remove filter Period: .*2026-11-01\sto\s2026-11-30/ }));
      await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent(/^$/));
      expect(screen.queryByRole('list', { name: 'Active filters' })).not.toBeInTheDocument();
    });

    it('a project chip shows only when the project differs from the role default', async () => {
      open('STORES_MANAGER', { [CARD]: card([row('m1')]), [CARD_P1]: card([row('m1')]) });
      await screen.findByTestId('balance-qty');
      expect(screen.queryByRole('list', { name: 'Active filters' })).not.toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Project'), { target: { value: P1 } });
      fireEvent.click(await screen.findByRole('button', { name: /Remove filter Project: .*Westlands/ }));
      await waitFor(() => expect(screen.getByLabelText('Project')).toHaveValue(''));
    });

    it('the card stores nothing', async () => {
      open('STORES_MANAGER', { [CARD]: card([row('m1')]), [CARD_P1]: card([row('m1')]) });
      await screen.findByTestId('balance-qty');
      fireEvent.change(screen.getByLabelText('Project'), { target: { value: P1 } });
      await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent(`?projectId=${P1}`));
      fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'last30' } });
      await waitFor(() => expect(screen.getByTestId('search')).toHaveTextContent('from='));
      const keys = Object.keys(localStorage).filter((k) => k.startsWith('raseed.filters.'));
      expect(keys).toEqual([]);
    });
  });

  it('a project the reader cannot pick from is ignored: the card opens on its default scope', async () => {
    const mock = open('STORES_MANAGER', { [CARD]: card([row('m1')]) }, `/items/${I1}/card?projectId=99999999-9999-4999-8999-999999999999`);
    await screen.findByTestId('balance-qty');
    expect(screen.getByLabelText('Project')).toHaveValue('');
    expect(callsTo(mock, CARD)).toHaveLength(1);
  });

  // M22 Task 7: the three independent reads start together, not one after the other.
  it('asks for the card once, before the item answers', async () => {
    const item = deferred<Reply>();
    const list = deferred<Reply>();
    const mock = open('STORES_MANAGER', {
      [`/catalog/items/${I1}`]: () => item.promise,
      '/projects': () => list.promise,
      [CARD]: card([row('m1')]),
    });
    await waitFor(() => expect(callsTo(mock, CARD)).toHaveLength(1));
    item.resolve(reply(200, cement));
    list.resolve(reply(200, { projects: [project(P1, 'Westlands'), project(P2, 'Karen')] }));
    expect(await screen.findByTestId('balance-qty')).toHaveTextContent('100');
    expect(callsTo(mock, CARD)).toHaveLength(1);
  });

  it('asks once for a scoped role too, on its home project', async () => {
    const list = deferred<Reply>();
    const mock = open('STOREKEEPER', { '/projects': () => list.promise, [CARD_P1]: card([row('m1')]) });
    await waitFor(() => expect(callsTo(mock, CARD_P1)).toHaveLength(1));
    list.resolve(reply(200, { projects: [project(P1, 'Westlands')] }));
    await screen.findByTestId('balance-qty');
    expect(callsTo(mock, CARD_P1)).toHaveLength(1);
  });

  it('reads afresh when the URL project is not offered', async () => {
    const other = '99999999-9999-4999-8999-999999999999';
    const mock = open(
      'STORES_MANAGER',
      { [`/items/${I1}/card?projectId=${other}&order=desc`]: reply(403, { code: 'FORBIDDEN' }), [CARD]: card([row('m1')]) },
      `/items/${I1}/card?projectId=${other}`,
    );
    await screen.findByTestId('balance-qty');
    const cardCalls = mock.mock.calls.filter(([url]) => String(url).includes('/card'));
    expect(cardCalls).toHaveLength(2);
    expect(String(cardCalls[1]![0]).endsWith(CARD)).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('has one page heading', async () => {
    open('STORES_MANAGER', { [CARD]: card([row('m1')], { balance: { ...bal('90', '700', '63000'), provisional: false } }) });
    await screen.findByTestId('balance-qty');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('carries the balance on the testids the milestone acceptance spec reads', async () => {
    open('STORES_MANAGER', { [CARD]: card([row('m1')], { balance: { ...bal('90', '700', '63000'), provisional: false } }) });
    // Exact text, not a substring: the hook holds the figure and nothing else.
    expect((await screen.findByTestId('balance-qty')).textContent).toBe('90');
    expect(screen.getByTestId('balance-value').textContent).toBe('63,000.00');
  });

  it('shows the balance unit in the company currency, KES when the session has none', async () => {
    await setLocale('ar');
    open('STORES_MANAGER', { [CARD]: card([row('m1')]), '/auth/refresh': reply(200, { accessToken: 't', user: { id: 'u', name: 'Saif', role: 'STORES_MANAGER', locale: 'ar', homeProjectId: P1 }, company: { id: 'c', name: 'N', defaultLocale: 'en', timezone: 'Africa/Nairobi', currency: 'EGP' } }) });
    await screen.findByTestId('balance-value');
    expect(screen.getByTestId('balance-value').parentElement).toHaveTextContent('جنيه');
  });

  it('falls back to KES for a session without a currency', async () => {
    open('STORES_MANAGER', { [CARD]: card([row('m1')]) });
    await screen.findByTestId('balance-value');
    expect(screen.getByTestId('balance-value').parentElement).toHaveTextContent('KES');
  });

  it('shows the running balance column with Western digits in Arabic', async () => {
    await setLocale('ar');
    open('STORES_MANAGER', {
      [CARD]: card([row('m1', { runningBalance: bal('1250.5', '700', '875350') })], {
        balance: { ...bal('1250.5', '700', '875350'), provisional: false },
      }),
    });
    const table = await screen.findByRole('table');
    const cells = within(table).getAllByRole('cell').map((c) => c.textContent ?? '');
    expect(cells.some((text) => text.includes('1,250.5'))).toBe(true);
    expect(cells.some((text) => text.includes('875,350.00'))).toBe(true);
    // No Eastern Arabic digits anywhere in the figures, though the page is Arabic.
    expect(screen.getByTestId('balance-qty').textContent).not.toMatch(/[٠-٩۰-۹]/);
    expect(table.textContent).not.toMatch(/[٠-٩۰-۹]/);
    expect(document.documentElement.dir).toBe('rtl');
  });

  describe('provisional valuation', () => {
    it('shows a provisional-value notice when a price is pending', async () => {
      open('STORES_MANAGER', {
        [CARD]: card([row('m1', { pricePending: true, unitPrice: null })], {
          pricePendingCount: 2,
          balance: { ...bal('100', '700', '70000'), provisional: true },
        }),
      });
      expect(await screen.findByText('Value is provisional: 2 receipts are waiting for a price.')).toBeInTheDocument();
      expect(screen.getByText('Price pending')).toBeInTheDocument();
    });

    it('uses the singular for one pending receipt', async () => {
      open('STORES_MANAGER', { [CARD]: card([row('m1')], { pricePendingCount: 1 }) });
      expect(await screen.findByText('Value is provisional: 1 receipt is waiting for a price.')).toBeInTheDocument();
    });

    it('says nothing when no price is pending', async () => {
      open('STORES_MANAGER', { [CARD]: card([row('m1')]) });
      await screen.findByTestId('balance-qty');
      expect(screen.queryByText(/provisional/i)).not.toBeInTheDocument();
    });

    it('picks the Arabic dual form for two pending receipts', async () => {
      await setLocale('ar');
      open('STORES_MANAGER', { [CARD]: card([row('m1')], { pricePendingCount: 2 }) });
      expect(await screen.findByText(/إيصالان/)).toBeInTheDocument();
    });
  });

  describe('row flags', () => {
    const rows = [
      row('voided-row', { voided: true, inBalance: false, runningBalance: null, qty: '7' }),
      row('excluded-row', { inBalance: false, runningBalance: null, qty: '9' }),
      row('negative-row', { type: 'ISSUE', direction: 'OUT', negative: true, qty: '150', runningBalance: bal('-50', '700', '-35000') }),
      row('plain-row', { qty: '11' }),
    ];
    const rowFor = (qty: string) => screen.getAllByRole('row').find((r) => within(r).queryByText(qty, { selector: '[data-cell="qty"]' }))!;

    beforeEach(async () => {
      open('STORES_MANAGER', { [CARD]: card(rows) });
      await screen.findByRole('table');
    });

    it('strikes a voided row through and keeps it visible', () => {
      const voided = rowFor('7');
      expect(voided.className).toContain('line-through');
      expect(within(voided).getByText('Voided')).toBeInTheDocument();
    });

    it('marks a row the replay left out as not counted, with no running balance', () => {
      const excluded = rowFor('9');
      expect(within(excluded).getByText('Not counted in the balance')).toBeInTheDocument();
      expect(within(excluded).getByTestId('running-qty')).toHaveTextContent('—');
      // A row that IS counted shows its balance: "—" is the null, not the default.
      expect(within(rowFor('11')).getByTestId('running-qty')).toHaveTextContent('100');
    });

    it('reports a row that went below zero, still showing the figure, without calling it an error', () => {
      const negative = rowFor('150');
      expect(within(negative).getByText('Below zero here')).toBeInTheDocument();
      expect(within(negative).getByTestId('running-qty')).toHaveTextContent('-50');
      expect(within(negative).queryByRole('alert')).not.toBeInTheDocument();
    });

    it('flags nothing on an ordinary row', () => {
      const plain = rowFor('11');
      expect(within(plain).queryByText('Voided')).not.toBeInTheDocument();
      expect(within(plain).queryByText('Below zero here')).not.toBeInTheDocument();
      expect(within(plain).queryByText('Not counted in the balance')).not.toBeInTheDocument();
      expect(plain.className).not.toContain('line-through');
    });
  });

  describe('scope by role', () => {
    it('asks a STORES_MANAGER for the consolidated card by default, with no project', async () => {
      const mock = open('STORES_MANAGER', { [CARD]: card([row('m1')]) });
      await screen.findByTestId('balance-qty');
      expect(callsTo(mock, CARD)).toHaveLength(1);
      expect(callsTo(mock, CARD)[0]![0]).not.toContain('projectId');
      const select = screen.getByLabelText('Project');
      expect(Array.from(select.querySelectorAll('option')).map((o) => o.textContent)).toEqual(['All projects', 'Westlands', 'Karen']);
    });

    it('asks for one project when a company-wide role picks one', async () => {
      const mock = open('MANAGEMENT', { [CARD]: card([row('m1')]), [CARD_P1]: card([row('m2')], { balance: { ...bal('40', '700', '28000'), provisional: false } }) });
      await screen.findByTestId('balance-qty');
      await userEvent.setup().selectOptions(screen.getByLabelText('Project'), P1);
      await waitFor(() => expect(screen.getByTestId('balance-qty')).toHaveTextContent('40'));
      expect(callsTo(mock, CARD_P1)).toHaveLength(1);
    });

    it.each(['STOREKEEPER', 'ACCOUNTANT'])('never offers or requests the consolidated card to %s, and asks for their project', async (role) => {
      const mock = open(role, {
        '/projects': reply(200, { projects: [project(P1, 'Westlands')] }),
        [CARD_P1]: card([row('m1')]),
      });
      expect(await screen.findByTestId('balance-qty')).toHaveTextContent('100');
      expect(screen.queryByText('All projects')).not.toBeInTheDocument();
      // Every card request that went out named the project; none was the bare consolidated path.
      const cardCalls = mock.mock.calls.filter(([url]) => String(url).includes(`/items/${I1}/card`));
      expect(cardCalls).toHaveLength(1);
      expect(String(cardCalls[0]![0])).toContain(`projectId=${P1}`);
    });

    it('attributes each row to its project on the consolidated card, and drops the column once one project is chosen', async () => {
      // Two projects hold the item, against one combined running balance: without the column
      // these two rows read as two movements at one site.
      const mock = open('MANAGEMENT', {
        [CARD]: card([row('m1', { projectId: P1 }), row('m2', { projectId: P2 })]),
        [CARD_P1]: card([row('m1', { projectId: P1 })]),
      });
      await screen.findByTestId('balance-qty');
      const columns = () => screen.getAllByRole('columnheader').map((h) => h.textContent);
      // "Project" is the filter's label too, so the header is found among the table's own.
      expect(within(screen.getByRole('table')).getAllByRole('columnheader').map((h) => h.textContent)).toContain('Project');
      expect(screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[1]?.textContent)).toEqual([
        'Westlands',
        'Karen',
      ]);

      await userEvent.setup().selectOptions(screen.getByLabelText('Project'), P1);
      await waitFor(() => expect(callsTo(mock, CARD_P1)).toHaveLength(1));
      await waitFor(() => expect(columns()).not.toContain('Project'));
      // The row is still there: the column went, not the ledger.
      expect(screen.getAllByRole('row').slice(1)).toHaveLength(1);
    });

    it('surfaces the API refusal, since hiding the consolidated view is a courtesy and not the guarantee', async () => {
      open('STORES_MANAGER', { [CARD]: reply(403, { code: 'FORBIDDEN' }) });
      expect(await screen.findByText('Your role doesn\'t allow this. Ask your manager if you need it.')).toBeInTheDocument();
      expect(screen.queryByTestId('balance-qty')).not.toBeInTheDocument();
    });
  });

  describe('a date window', () => {
    // D-024: days, not instants. Where a day starts is the company's timezone, which the API owns.
    it('sends the window as company-zone days and shows the balance carried into it', async () => {
      const mock = open('STORES_MANAGER', {
        [CARD]: card([row('m1')]),
        [`/items/${I1}/card?from=${'2026-11-02'}&order=desc`]: card([row('m1')], {
          openingBalance: bal('60', '700', '42000'),
        }),
      });
      await screen.findByTestId('balance-qty');
      expect(screen.queryByTestId('opening-qty')).not.toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-02' } });
      expect(await screen.findByTestId('opening-qty')).toHaveTextContent('60');
      expect(callsTo(mock, `/items/${I1}/card?from=${'2026-11-02'}&order=desc`)).toHaveLength(1);
    });

    it('ends a window on the chosen day, sent as that day', async () => {
      const to = `/items/${I1}/card?to=2026-11-05&order=desc`;
      const mock = open('STORES_MANAGER', { [CARD]: card([row('m1')]), [to]: card([row('m1')]) });
      await screen.findByTestId('balance-qty');
      fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-11-05' } });
      await waitFor(() => expect(callsTo(mock, to)).toHaveLength(1));
    });

    it("dates the rows in the session's company zone", async () => {
      open('STORES_MANAGER', { [CARD]: card([row('m1', { occurredAt: '2026-11-18T22:30:00.000Z' })]) });
      await screen.findByTestId('balance-qty');
      const [first] = screen.getAllByRole('row').slice(1);
      expect(within(first!).getAllByRole('cell')[0]).toHaveTextContent('2026-11-19');
    });
  });

  describe('paging', () => {
    it('appends the next page by cursor and keeps the server balance, never summing rows itself', async () => {
      // Page two carries a DIFFERENT balance: if the screen took its balance from page two, or summed rows, 100 would change.
      const mock = open('STORES_MANAGER', {
        [CARD]: card([row('m1', { qty: '11' })], { nextCursor: 'c2' }),
        [`${CARD}&cursor=c2`]: card([row('m2', { qty: '22', runningBalance: bal('999', '1', '999') })], { balance: { ...bal('999', '1', '999'), provisional: false } }),
      });
      const u = userEvent.setup();
      await screen.findByTestId('balance-qty');
      await u.click(screen.getByRole('button', { name: 'Load more' }));
      await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(3));
      expect(callsTo(mock, `${CARD}&cursor=c2`)).toHaveLength(1);
      expect(screen.getByTestId('balance-qty').textContent).toBe('100');
      expect(screen.getByTestId('balance-value').textContent).toBe('70,000.00');
      // The first page rows are as they were, each with the server running figure.
      expect(screen.getAllByTestId('running-qty').map((c) => c.textContent)).toEqual(['100', '999']);
      expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    });
  });

  describe('changing the scope', () => {
    it('clears the previous project figures while the next ones load', async () => {
      // Karen never answers: the Westlands balance must not stay up under the Karen label.
      const KAREN = `/items/${I1}/card?projectId=${P2}&order=desc`;
      open('STORES_MANAGER', {
        [CARD_P1]: card([row('m1')], { balance: { ...bal('40', '700', '28000'), provisional: false } }),
        [KAREN]: () => new Promise<never>(() => undefined) as never,
      });
      const u = userEvent.setup();
      await waitFor(() => expect(screen.getByLabelText('Project')).toBeInTheDocument());
      await u.selectOptions(screen.getByLabelText('Project'), P1);
      expect(await screen.findByTestId('balance-qty')).toHaveTextContent('40');
      await u.selectOptions(screen.getByLabelText('Project'), P2);
      await waitFor(() => expect(screen.queryByTestId('balance-qty')).not.toBeInTheDocument());
      expect(screen.queryByTestId('running-qty')).not.toBeInTheDocument();
    });
  });

  describe('changing the scope after a failure', () => {
    it('removes the failed request alert while the next project loads', async () => {
      const KAREN = `/items/${I1}/card?projectId=${P2}&order=desc`;
      open('STORES_MANAGER', {
        [CARD_P1]: reply(500, { code: 'INTERNAL' }),
        [KAREN]: () => new Promise<never>(() => undefined) as never,
      });
      const u = userEvent.setup();
      await waitFor(() => expect(screen.getByLabelText('Project')).toBeInTheDocument());
      await u.selectOptions(screen.getByLabelText('Project'), P1);
      expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
      await u.selectOptions(screen.getByLabelText('Project'), P2);
      await waitFor(() => expect(screen.queryByText('Something went wrong. Please try again.')).not.toBeInTheDocument());
    });
  });

  /**
   * HANDOVER section 7.3: the price arrives after the receipt, and setting it replays the ledger
   * from that receipt forward. 63 of the pilot customer's 149 receipts arrive unpriced, and entering
   * them is the ACCOUNTANT's whole responsibility under section 4.
   */
  describe('late price entry', () => {
    const M = '44444444-4444-4444-8444-444444444444';
    const PRICE = `/movements/${M}/price`;
    const SAVED = 'Price saved. The movements from it onward have been revalued.';
    const GOTO = 'Go to the first receipt waiting for a price';

    const pendingRow = (over: Record<string, unknown> = {}) =>
      row(M, { pricePending: true, unitPrice: null, unitCost: '0', totalValue: '0', runningBalance: bal('100', '0', '0'), ...over });
    const pendingCard = () =>
      card([pendingRow()], { pricePendingCount: 1, balance: { ...bal('100', '0', '0'), provisional: true } });
    /** The movement the PATCH echoes. Its figures are wrong on purpose: none of them may reach the screen. */
    const echoed = reply(200, { id: M, type: 'RECEIPT', projectId: P1, itemId: I1, qty: '999', pricePending: false });
    const soloProject = reply(200, { projects: [project(P1, 'Westlands')] });

    const save = async (price: string) => {
      const u = userEvent.setup();
      await u.click(await screen.findByRole('button', { name: 'Enter price' }));
      await u.type(screen.getByLabelText('Unit price (KES)'), price);
      await u.click(screen.getByRole('button', { name: 'Save price' }));
    };

    /**
     * The one that matters. The replay moves the balance, every later row's value and the pending
     * count, so the only correct answer is to read the card again: patching the row from the PATCH
     * response would show a figure the server never computed, and summing rows in the browser is
     * wrong on page two of a paginated ledger anyway (section 13).
     */
    it('re-reads the whole card from the server after a price is set, rather than patching what it holds', async () => {
      const after = card([pendingRow({ pricePending: false, unitPrice: '820', unitCost: '820', totalValue: '82000', runningBalance: bal('100', '820', '82000') })], {
        pricePendingCount: 0,
        balance: { ...bal('100', '820', '82000'), provisional: false },
      });
      let reads = 0;
      const mock = open('STORES_MANAGER', {
        [CARD]: () => (reads++ === 0 ? pendingCard() : after),
        [PRICE]: echoed,
      });
      expect(await screen.findByTestId('balance-value')).toHaveTextContent('0.00');

      await save('820');

      await waitFor(() => expect(screen.getByTestId('balance-value')).toHaveTextContent('82,000.00'));
      expect(bodyOf(callsTo(mock, PRICE)[0])).toEqual({ unitPrice: '820' });
      expect(callsTo(mock, CARD)).toHaveLength(2);
      expect(screen.getByText(SAVED)).toBeInTheDocument();
      // The provisional notice went with the server's count, not with a local decrement.
      expect(screen.queryByText(/provisional/i)).not.toBeInTheDocument();
      expect(screen.getByTestId('balance-avg')).toHaveTextContent('820.00');
      // Nothing from the echoed movement: its quantity of 999 appears nowhere.
      expect(screen.getByRole('table').textContent).not.toContain('999');
    });

    it.each(['ACCOUNTANT', 'STORES_MANAGER', 'MANAGEMENT'])('offers price entry to %s, for whom prices are in scope', async (role) => {
      open(role, { '/projects': soloProject, [CARD]: pendingCard(), [CARD_P1]: pendingCard() });
      expect(await screen.findByRole('button', { name: 'Enter price' })).toBeInTheDocument();
    });

    it('offers a STOREKEEPER nothing on a project that does not let them price (section 4)', async () => {
      const mock = open('STOREKEEPER', { '/projects': soloProject, [CARD_P1]: pendingCard() });
      await screen.findByTestId('balance-qty');
      // Absent, not disabled: a disabled control still discloses the feature.
      expect(screen.queryByRole('button', { name: 'Enter price' })).not.toBeInTheDocument();
      expect(screen.queryByText('Actions')).not.toBeInTheDocument();
      // They can still see which row is waiting, and still find it.
      expect(screen.getByText('Price pending')).toBeInTheDocument();
      expect(callsTo(mock, PRICE)).toHaveLength(0);
    });

    /** H-R5: offering a control the server must refuse (PROJECT_ARCHIVED) is the H-R3 defect. */
    it('offers no price entry on a row of an archived project, for any role', async () => {
      const archived = reply(200, { projects: [{ ...project(P1, 'Westlands'), status: 'ARCHIVED' }] });
      open('MANAGEMENT', { '/projects': archived, [CARD]: pendingCard(), [CARD_P1]: pendingCard() });
      await screen.findByTestId('balance-qty');
      expect(screen.queryByRole('button', { name: 'Enter price' })).not.toBeInTheDocument();
      // The row still reads as waiting for a price.
      expect(screen.getByText('Price pending')).toBeInTheDocument();
    });

    /** The positive control: without it, the test above is satisfied by the feature being broken for everyone. */
    it('offers it to a STOREKEEPER on a project that does, and sends the price', async () => {
      const allowed = reply(200, { projects: [{ ...project(P1, 'Westlands'), storekeeperCanEnterPrices: true }] });
      const mock = open('STOREKEEPER', { '/projects': allowed, [CARD_P1]: pendingCard(), [PRICE]: echoed });
      await save('800');
      await waitFor(() => expect(callsTo(mock, PRICE)).toHaveLength(1));
      expect(bodyOf(callsTo(mock, PRICE)[0])).toEqual({ unitPrice: '800' });
    });

    /** Section 4: hiding the control is a courtesy, the API's refusal is the guarantee. Here the UI offered and the API said no. */
    it('surfaces a PRICE_NOT_ALLOWED refusal of a price the screen did offer, and does not re-read', async () => {
      const mock = open('MANAGEMENT', { [CARD]: pendingCard(), [PRICE]: reply(403, { code: 'PRICE_NOT_ALLOWED' }) });
      await save('800');
      expect(await screen.findByText('You can\'t enter prices on this project. Ask your stores manager.')).toBeInTheDocument();
      expect(callsTo(mock, CARD)).toHaveLength(1);
      expect(screen.queryByText(SAVED)).not.toBeInTheDocument();
    });

    it('treats a receipt another manager priced first as settled: says why, and re-reads', async () => {
      let reads = 0;
      const mock = open('STORES_MANAGER', {
        [CARD]: () => (reads++ === 0 ? pendingCard() : card([pendingRow({ pricePending: false, unitCost: '900', totalValue: '90000' })], { pricePendingCount: 0 })),
        [PRICE]: reply(409, { code: 'PRICE_NOT_PENDING' }),
      });
      await save('800');
      expect(await screen.findByText('This receipt already has its price. Reload the page to see it.')).toBeInTheDocument();
      await waitFor(() => expect(callsTo(mock, CARD)).toHaveLength(2));
      expect(screen.queryByRole('button', { name: 'Enter price' })).not.toBeInTheDocument();
    });

    it('sends the reader from the provisional notice to the first row waiting for a price', async () => {
      open('STORES_MANAGER', { [CARD]: card([row('priced'), pendingRow()], { pricePendingCount: 1 }) });
      await screen.findByRole('table');
      await userEvent.setup().click(screen.getByRole('button', { name: GOTO }));
      const rows = screen.getAllByRole('row');
      expect(document.activeElement).toBe(document.getElementById(FIRST_PENDING_ROW_ID));
      // The second body row, which is the pending one, not the priced row above it.
      expect(document.activeElement).toBe(rows[2]);
    });

    /**
     * `pricePendingCount` counts the whole window up to `to`, including rows before `from` and rows
     * on pages not yet fetched. A control promising to jump to one must know one is loaded.
     */
    it('states the count but offers no jump when no pending row is on this page', async () => {
      open('STORES_MANAGER', { [CARD]: card([row('priced')], { pricePendingCount: 3 }) });
      expect(await screen.findByText('Value is provisional: 3 receipts are waiting for a price.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: GOTO })).not.toBeInTheDocument();
    });
  });

  it('tells a scoped role with a home project the list does not hold what to do, with no balance and no alert', async () => {
    const mock = open('STOREKEEPER', { '/projects': reply(200, { projects: [] }), [CARD_P1]: reply(403, { code: 'FORBIDDEN' }) });
    expect(await screen.findByText('There is no project to show this card for. Ask a manager to assign you to one.')).toBeInTheDocument();
    expect(screen.queryByTestId('balance-qty')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    // One card request: the home project's, fetched beside the list (Task 7); its 403 is not shown, and no second one follows.
    expect(callsTo(mock, CARD_P1)).toHaveLength(1);
  });

  it('tells a scoped role with no project what to do, instead of an empty page', async () => {
    // No home project, so there is no scope to ask for before the list answers either.
    const noHome = reply(200, {
      accessToken: 't',
      user: { id: 'u', name: 'Saif', role: 'STOREKEEPER', locale: 'en', homeProjectId: null },
      company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
    });
    const mock = open('STOREKEEPER', { '/auth/refresh': noHome, '/projects': reply(200, { projects: [] }) });
    expect(await screen.findByText('There is no project to show this card for. Ask a manager to assign you to one.')).toBeInTheDocument();
    expect(mock.mock.calls.filter(([url]) => String(url).includes('/card'))).toHaveLength(0);
  });

  it('shows the item with its code isolated and an empty ledger as empty, not as an error', async () => {
    open('STORES_MANAGER', { [CARD]: card([], { balance: { ...bal('0', '0', '0'), provisional: false } }) });
    expect(await screen.findByText('No movements in this period.')).toBeInTheDocument();
    expect(screen.getByText('CEM-01').closest('bdi')).not.toBeNull();
    expect(screen.getByTestId('balance-qty')).toHaveTextContent('0');
  });

  /** D-033: the PDF is the card's own window, so it carries the card's current filters. */
  describe('PDF', () => {
    it('downloads card.pdf with the project and days on screen, saved under the server filename', async () => {
      const { saved: names, revoke } = spyOnSave();
      const mock = open('STORES_MANAGER', {
        [CARD]: card([row('m1')]),
        [`/items/${I1}/card?projectId=${P1}&from=2026-11-01&to=2026-11-10&order=desc`]: card([row('m1')]),
        [`/items/${I1}/card.pdf?projectId=${P1}&from=2026-11-01&to=2026-11-10`]: fileReply('item-card-CEM-01-2026-11-20.pdf'),
      });
      const u = userEvent.setup();
      await screen.findByTestId('balance-qty');
      await u.selectOptions(screen.getByLabelText('Project'), P1);
      fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-01' } });
      fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-11-10' } });
      await u.click(await screen.findByRole('button', { name: 'PDF' }));
      await waitFor(() => expect(names).toEqual(['item-card-CEM-01-2026-11-20.pdf']));
      expect(callsTo(mock, `/items/${I1}/card.pdf?projectId=${P1}&from=2026-11-01&to=2026-11-10`)).toHaveLength(1);
      await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:x'));
    });

    // C28 (D-131): the same window as a workbook, beside the PDF.
    it('downloads card.xlsx with the project and days on screen, saved under the server filename', async () => {
      const { saved: names } = spyOnSave();
      const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      const mock = open('STORES_MANAGER', {
        [CARD]: card([row('m1')]),
        [`/items/${I1}/card?projectId=${P1}&from=2026-11-01&to=2026-11-10&order=desc`]: card([row('m1')]),
        [`/items/${I1}/card.xlsx?projectId=${P1}&from=2026-11-01&to=2026-11-10`]: fileReply('item-card-CEM-01_Westlands_2026-11-20.xlsx', XLSX),
      });
      const u = userEvent.setup();
      await screen.findByTestId('balance-qty');
      await u.selectOptions(screen.getByLabelText('Project'), P1);
      fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-11-01' } });
      fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-11-10' } });
      await u.click(await screen.findByRole('button', { name: 'Excel' }));
      await waitFor(() => expect(names).toEqual(['item-card-CEM-01_Westlands_2026-11-20.xlsx']));
      expect(callsTo(mock, `/items/${I1}/card.xlsx?projectId=${P1}&from=2026-11-01&to=2026-11-10`)).toHaveLength(1);
      expect(callsTo(mock, `/items/${I1}/card.pdf?projectId=${P1}&from=2026-11-01&to=2026-11-10`)).toHaveLength(0);
    });
  });

  /** Default-hide: a project the loaded list does not name cannot be shown to allow pricing. */
  it('offers no price entry on a row whose project is missing from the loaded list', async () => {
    const pending = card([row('m9', { projectId: P2, pricePending: true, unitPrice: null })], { pricePendingCount: 1 });
    open('MANAGEMENT', {
      '/projects': reply(200, { projects: [project(P1, 'Westlands')] }),
      [CARD]: pending,
    });
    await screen.findByTestId('balance-qty');
    expect(screen.getByText('Price pending')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enter price' })).not.toBeInTheDocument();
  });
});
