import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, RouterProvider, Routes, createMemoryRouter, type To } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { AnnounceContext } from '../components/ui/LiveAnnouncer';
import { recentItems } from '../components/recentItems';
import { initI18n, setLocale } from '../i18n';
import { addDays, dayInZone, zonedDayBounds } from '@raseed/shared';
import { bodyOf, callsTo, deferred, reply, stubApi, type Reply } from '../test/stubApi';
import { COMPANY_ZONE, LATE, NAIROBI_DAY, pinProcessTimeZone } from '../test/timeZone';
import { MovementEntry } from './MovementEntry';
import { movementTags } from './movementTags';
import { qu } from '../test/qtyUnit';
import ar from '../locales/ar/common.json';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const I1 = '33333333-3333-4333-8333-333333333333';

const project = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id, name, status: 'ACTIVE', extraSeats: 0, storekeeperCanEnterPrices: false, requireApprovalOverPlan: false,
  createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', ...over,
});
const projects = (...list: ReturnType<typeof project>[]) => reply(200, { projects: list });

const cement = {
  id: I1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', categoryId: 'c', unit: 'bag', minQty: null,
  tracksExpiry: false, dimensions: null, pcsPerBox: null, m2PerBox: null, imageUrl: null, notes: null,
  customFields: null, active: true, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z',
};
const found = reply(200, { items: [cement], nextCursor: null });
const stock = (qty: string) => reply(200, { qty, avgCost: '10', value: '0', provisional: false });
const BALANCE = `/stock/balance?itemId=${I1}&projectId=${P1}`;
const LISTS = `/projects/${P1}/lists`;
const noLists = reply(200, { BLOCK: [], FLOOR: [], ELEMENT: [] });
const blockList = reply(200, { BLOCK: [{ id: 'b1', value: 'Block A' }, { id: 'b2', value: 'Block B' }], FLOOR: [], ELEMENT: [] });
const created = (type: string) => reply(201, { id: 'm1', type, projectId: P1, itemId: I1, qty: '8', pricePending: false });

const sessionAs = (role: string) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: P1 },
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: COMPANY_ZONE },
  });

function open(role: string, handlers: Parameters<typeof stubApi>[0] = {}, at: { path: string; to: To; state?: unknown; mode?: 'correct' | 'request' } | null = null, announce: (message: string) => void = () => undefined, dataRouter = false) {
  const mock = stubApi({
    '/auth/refresh': sessionAs(role),
    '/projects': projects(project(P1, 'Westlands')),
    '/me': reply(200, { company: { backdateLimitDays: 7 } }),
    [LISTS]: noLists,
    '/catalog/items?q=ce': found,
    [BALANCE]: stock('5'),
    ...handlers,
  });
  if (dataRouter) {
    // M22 Task 5: the leave guard needs a data router.
    const router = createMemoryRouter(
      [
        { path: at?.path ?? '/movements/new', element: <MovementEntry mode={at?.mode} /> },
        { path: '/transfers/new', element: <p>transfer screen</p> },
        { path: '/transfers', element: <p>transfers list</p> },
        { path: '/items/:id/card', element: <p>item card</p> },
      ],
      { initialEntries: [at ? { ...(typeof at.to === 'string' ? { pathname: at.to } : at.to), state: at.state } : '/movements/new'] },
    );
    render(<AnnounceContext.Provider value={announce}><AuthProvider><RouterProvider router={router} /></AuthProvider></AnnounceContext.Provider>);
    return mock;
  }
  render(
    <AnnounceContext.Provider value={announce}>
      <AuthProvider>
        <MemoryRouter initialEntries={at ? [{ ...(typeof at.to === 'string' ? { pathname: at.to } : at.to), state: at.state }] : ['/movements/new']}>
          <Routes>
            <Route path={at?.path ?? '/movements/new'} element={<MovementEntry mode={at?.mode} />} />
            <Route path="/transfers/new" element={<p>transfer screen</p>} />
            <Route path="/items/:id/card" element={<p>item card</p>} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </AnnounceContext.Provider>,
  );
  return mock;
}

/** Finds cement through the picker and chooses it. */
async function pickCement(u: ReturnType<typeof userEvent.setup>) {
  await u.type(await screen.findByRole('combobox', { name: 'Find an item' }), 'ce');
  await u.click(await screen.findByRole('option', { name: /CEM-01/ }));
}

/** A day relative to the company's today (D-024): the day the date input offers and the server counts. */
const localDate = (offsetDays = 0) => addDays(dayInZone(new Date(), COMPANY_ZONE), offsetDays);
const setQty = (value: string) => fireEvent.change(screen.getByLabelText(/^Quantity/), { target: { value } });
const submit = (u: ReturnType<typeof userEvent.setup>) => u.click(screen.getByRole('button', { name: 'Record movement' }));
const posts = (mock: ReturnType<typeof stubApi>, path: string) => callsTo(mock, path).filter(([, init]) => init?.method === 'POST');
/** Text of a paragraph, whole: the unit sits in its own <bdi>, so no single text node holds the sentence. */
const para = (match: string | RegExp) => (_content: string, el: Element | null) =>
  el?.tagName === 'P' && (typeof match === 'string' ? el.textContent === match : match.test(el.textContent ?? ''));
const optionsOf = (el: HTMLElement) => Array.from(el.querySelectorAll('option')).map((o) => o.textContent);
/** The movement types offered, in order, as the radiogroup names them. */
const typesOffered = async () => within(await screen.findByRole('radiogroup', { name: 'Movement type' })).getAllByRole('radio').map((r) => r.textContent);
/** The Corrections group's options, in order (stores manager only). */
const correctionsOffered = async () => within(await screen.findByRole('radiogroup', { name: 'Corrections' })).getAllByRole('radio').map((r) => r.textContent);
/** Leaves the confirmation of a save for the cleared form. */
const recordAnother = async (u: ReturnType<typeof userEvent.setup>) => u.click(await screen.findByRole('button', { name: 'Record another' }));

describe('MovementEntry', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  describe('company currency label', () => {
    const sessionIn = (currency?: string) => reply(200, {
      accessToken: 't',
      user: { id: 'u', name: 'Saif', role: 'STORES_MANAGER', locale: 'en', homeProjectId: P1 },
      company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: COMPANY_ZONE, ...(currency ? { currency } : {}) },
    });
    it('labels the receipt price in the session currency, in English', async () => {
      open('STORES_MANAGER', { '/auth/refresh': sessionIn('EGP') });
      expect(await screen.findByLabelText('Unit price (EGP)')).toBeInTheDocument();
    });
    it('labels it in Arabic', async () => {
      await setLocale('ar');
      open('STORES_MANAGER', { '/auth/refresh': sessionIn('EGP') });
      expect(await screen.findByLabelText('سعر الوحدة (جنيه)')).toBeInTheDocument();
    });
    it('falls back to KES when the session carries no currency (an old session)', async () => {
      open('STORES_MANAGER', { '/auth/refresh': sessionIn() });
      expect(await screen.findByLabelText('Unit price (KES)')).toBeInTheDocument();
    });
  });

  it('has one page heading', async () => {
    open('STOREKEEPER');
    await screen.findByRole('radiogroup', { name: 'Movement type' });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  describe('faster and clearer entry (M12 Task 8)', () => {
    /** Answers the balance with each figure in turn, then the last one: the re-read after a save sees the new figure. */
    const balances = (...figures: string[]) => {
      let call = 0;
      return () => stock(figures[Math.min(call++, figures.length - 1)]!);
    };

    it('type is a radiogroup; Transfer is a link to /transfers/new', async () => {
      open('STOREKEEPER');
      const group = await screen.findByRole('radiogroup', { name: 'Movement type' });
      expect(within(group).getByRole('radio', { name: 'Receipt' })).toBeChecked();
      expect(within(group).queryByRole('radio', { name: 'Transfer to another project' })).not.toBeInTheDocument();
      const transfer = screen.getByRole('link', { name: 'Transfer to another project' });
      expect(transfer).toHaveAttribute('href', '/transfers/new');
      const u = userEvent.setup();
      await u.click(within(group).getByRole('radio', { name: 'Issue' }));
      expect(within(group).getByRole('radio', { name: 'Issue' })).toBeChecked();
      // The issue's own fields came with it.
      expect(await screen.findByLabelText('Block')).toBeInTheDocument();
    });

    it('the quantity label carries the unit', async () => {
      open('STOREKEEPER');
      const u = userEvent.setup();
      // No item yet, so no unit to name.
      expect(await screen.findByLabelText('Quantity')).toBeInTheDocument();
      await pickCement(u);
      const field = await screen.findByLabelText('Quantity (bag)');
      const label = document.querySelector('label[for="movement-qty"]')!;
      expect(label.textContent).toBe('Quantity (bag)');
      // The unit is isolated, so a Latin unit cannot reorder the Arabic label around it.
      expect(label.querySelector('bdi')?.textContent).toBe('bag');
      expect(field).toHaveAttribute('id', 'movement-qty');
    });

    it('the quantity label carries the unit in Arabic', async () => {
      await setLocale('ar');
      open('STOREKEEPER');
      const u = userEvent.setup();
      await u.type(await screen.findByRole('combobox', { name: 'ابحث عن صنف' }), 'ce');
      await u.click(await screen.findByRole('option', { name: /CEM-01/ }));
      expect(await screen.findByLabelText('الكمية (bag)')).toBeInTheDocument();
      expect(document.querySelector('label[for="movement-qty"] bdi')?.textContent).toBe('bag');
    });

    it('the quantity field is described by the available line', async () => {
      open('STOREKEEPER');
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await pickCement(u);
      const line = (await screen.findByText(para(`Available: ${qu('5', 'bag')}`))).closest('p')!;
      const qty = screen.getByLabelText('Quantity (bag)');
      expect(qty.getAttribute('aria-describedby')?.split(' ')).toContain(line.id);
      expect(qty).toHaveAccessibleDescription(`Available: ${qu('5', 'bag')}`);
      // Over the figure, the warning is added to the description; the available line stays in it.
      setQty('8');
      expect(qty.getAttribute('aria-describedby')?.split(' ')).toEqual([line.id, 'movement-over-issue']);
    });

    it('a date before today shows the back-dated hint', async () => {
      const mock = open('STOREKEEPER', { '/movements/receipt': created('RECEIPT') });
      const u = userEvent.setup();
      await pickCement(u);
      const date = screen.getByLabelText('Date');
      const hint = 'This day is before today, so the movement will be recorded as back-dated.';
      expect(screen.queryByText(hint)).not.toBeInTheDocument();
      fireEvent.change(date, { target: { value: localDate(-2) } });
      // Online, before anything is queued: the hint is on the form, and read with the date field.
      expect(screen.getByText(hint)).toBeInTheDocument();
      expect(date).toHaveAccessibleDescription(hint);
      fireEvent.change(date, { target: { value: localDate(0) } });
      expect(screen.queryByText(hint)).not.toBeInTheDocument();
      expect(posts(mock, '/movements/receipt')).toHaveLength(0);
    });

    it('block, floor and element from the last save are restored on the next visit', async () => {
      const mock = open('STOREKEEPER', { [LISTS]: blockList, '/movements/issue': created('ISSUE') });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await u.selectOptions(await screen.findByLabelText('Block'), 'Block B');
      fireEvent.change(screen.getByLabelText('Floor'), { target: { value: '3' } });
      fireEvent.change(screen.getByLabelText('Element'), { target: { value: 'Slab' } });
      fireEvent.change(screen.getByLabelText('Apartment'), { target: { value: '12' } });
      await pickCement(u);
      setQty('4');
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/issue')).toHaveLength(1));
      await screen.findByText('Movement recorded.');
      cleanup();

      // The next visit: a fresh screen, nothing carried in memory.
      open('STOREKEEPER', { [LISTS]: blockList });
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await waitFor(() => expect(screen.getByLabelText('Block')).toHaveValue('Block B'));
      expect(screen.getByLabelText('Floor')).toHaveValue('3');
      expect(screen.getByLabelText('Element')).toHaveValue('Slab');
      // The apartment belongs to one entry and is not remembered.
      expect(screen.getByLabelText('Apartment')).toHaveValue('');
    });

    it('a remembered tag the list no longer holds is not restored, and one for a field the company hides is not sent', async () => {
      movementTags.write('u', P1, { block: 'Block Z', floor: '3', element: 'Slab' });
      const mock = open('STOREKEEPER', {
        [LISTS]: blockList,
        '/company': reply(200, { hiddenIssueFields: ['element'] }),
        '/movements/issue': created('ISSUE'),
      });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await waitFor(() => expect(screen.getByLabelText('Floor')).toHaveValue('3'));
      // Block Z was delisted: the select offers it nowhere, and nothing is chosen.
      expect(screen.getByLabelText('Block')).toHaveValue('');
      expect(screen.queryByLabelText('Element')).not.toBeInTheDocument();
      await pickCement(u);
      setQty('4');
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/issue')).toHaveLength(1));
      const body = bodyOf(posts(mock, '/movements/issue')[0]);
      expect(body).toMatchObject({ floor: '3' });
      expect(body).not.toHaveProperty('block');
      expect(body).not.toHaveProperty('element');
    });

    it('after save the confirmation names type, item, quantity with unit and the new balance, with Record another and Open item card', async () => {
      const announced: string[] = [];
      // The POST answers with the movement only (qty 8 here, a decoy): the quantity shown is the one entered, and the
      // balance is the server's, read again after the save (5 before, 1 after).
      const mock = open('STOREKEEPER', { [BALANCE]: balances('5', '1'), '/movements/issue': created('ISSUE') }, null, (m) => announced.push(m));
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await pickCement(u);
      await screen.findByText(para(`Available: ${qu('5', 'bag')}`));
      setQty('4');
      await submit(u);
      const heading = await screen.findByRole('heading', { name: 'Movement recorded.' });
      const panel = screen.getByTestId('movement-confirmation');
      await waitFor(() => expect(within(panel).getByText(para(/^New balance/))).toBeInTheDocument());
      const lines = Array.from(panel.querySelectorAll('p')).map((line) => line.textContent);
      expect(lines).toEqual(['Type: Issue', 'Item: CEM-01 Cement', `Quantity: ${qu('4', 'bag')}`, `New balance: ${qu('1', 'bag')}`]);
      // The item and the unit are each isolated: the item in a bdi, the unit in FSI ... PDI from formatQtyUnit.
      expect(Array.from(panel.querySelectorAll('bdi')).map((b) => b.textContent)).toEqual(['CEM-01 Cement']);
      expect(callsTo(mock, BALANCE)).toHaveLength(2);
      expect(heading).toBeInTheDocument();
      // The form is gone until Record another: nothing to submit twice by accident.
      expect(screen.queryByRole('button', { name: 'Record movement' })).not.toBeInTheDocument();
      const again = screen.getByRole('button', { name: 'Record another' });
      expect(again).toHaveFocus();
      expect(screen.getByRole('link', { name: 'Open item card' })).toHaveAttribute('href', `/items/${I1}/card?projectId=${P1}`);
      // Said once, with the balance, through the app's live region (the picker announced its results before).
      expect(announced.filter((m) => m.startsWith('Recorded'))).toEqual([`Recorded: Issue, ${qu('4', 'bag')} of CEM-01. New balance ${qu('1', 'bag')}.`]);
    });

    it('on an issue, picking an item leads to the place, so that it is not passed unseen; to the first one the company shows', async () => {
      const mock = open('STOREKEEPER', {});
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await pickCement(u);
      const block = screen.getByLabelText('Block');
      expect(block).toHaveFocus();
      expect(fireEvent.keyDown(block, { key: 'Enter', repeat: true })).toBe(false);
      expect(posts(mock, '/movements/issue')).toHaveLength(0);
    });

    it('on an issue without a block or a floor, picking an item leads to the apartment', async () => {
      open('STOREKEEPER', { '/company': reply(200, { hiddenIssueFields: ['block', 'floor'] }) });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await waitFor(() => expect(screen.queryByLabelText('Block')).toBeNull());
      await pickCement(u);
      expect(screen.getByLabelText('Apartment')).toHaveFocus();
    });

    it('picking an item leads to its quantity, where a key still held down records nothing; what is available is said', async () => {
      const mock = open('STOREKEEPER', { [BALANCE]: stock('5') });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Receipt' }));
      expect(screen.getByLabelText(/^Quantity/)).not.toHaveFocus();
      await u.type(screen.getByRole('combobox', { name: 'Find an item' }), 'ce');
      await screen.findByRole('option', { name: /CEM-01/ });
      await u.keyboard('{ArrowDown}{Enter}');
      const qty = screen.getByLabelText(/^Quantity/);
      expect(qty).toHaveFocus();
      expect(fireEvent.keyDown(qty, { key: 'Enter', repeat: true })).toBe(false);
      const available = await screen.findByText(para(`Available: ${qu('5', 'bag')}`));
      expect(available.parentElement).toHaveAttribute('aria-live', 'polite');
      await u.keyboard('4');
      expect(qty).toHaveValue('4');
      expect(posts(mock, '/movements/receipt')).toHaveLength(0);
    });

    it('a failed balance re-read leaves the confirmation standing, without a balance', async () => {
      let call = 0;
      const announced: string[] = [];
      open('STOREKEEPER', {
        [BALANCE]: () => (call++ === 0 ? stock('5') : reply(500, { code: 'INTERNAL' })),
        '/movements/receipt': created('RECEIPT'),
      }, null, (m) => announced.push(m));
      const u = userEvent.setup();
      await pickCement(u);
      await screen.findByText(para(`Available: ${qu('5', 'bag')}`));
      setQty('4');
      await submit(u);
      await screen.findByRole('heading', { name: 'Movement recorded.' });
      await waitFor(() => expect(announced.filter((m) => m.startsWith('Recorded'))).toEqual([`Recorded: Receipt, ${qu('4', 'bag')} of CEM-01.`]));
      expect(screen.queryByText(para(/^New balance/))).not.toBeInTheDocument();
      expect(screen.getByText(para(`Quantity: ${qu('4', 'bag')}`))).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('leaving for the item card before the balance re-read settles announces nothing on the next screen', async () => {
      const announced: string[] = [];
      const late = deferred<ReturnType<typeof stock>>();
      let call = 0;
      const mock = open('STOREKEEPER', {
        // The first read fills the available line; the re-read after the save is held until the screen is gone.
        [BALANCE]: () => (call++ === 0 ? stock('5') : late.promise),
        '/movements/receipt': created('RECEIPT'),
      }, null, (m) => announced.push(m));
      const u = userEvent.setup();
      await pickCement(u);
      await screen.findByText(para(`Available: ${qu('5', 'bag')}`));
      setQty('4');
      await submit(u);
      await u.click(await screen.findByRole('link', { name: 'Open item card' }));
      // The entry screen is gone; the card stands in for whatever screen comes next.
      expect(await screen.findByText('item card')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Movement recorded.' })).not.toBeInTheDocument();
      expect(callsTo(mock, BALANCE)).toHaveLength(2);
      late.resolve(stock('1'));
      await act(async () => { await late.promise; await new Promise((r) => setTimeout(r, 0)); });
      expect(announced.filter((m) => m.startsWith('Recorded'))).toEqual([]);
    });

    it('Record another focuses the item picker', async () => {
      open('STOREKEEPER', { '/movements/issue': created('ISSUE') });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await pickCement(u);
      setQty('4');
      await submit(u);
      await u.click(await screen.findByRole('button', { name: 'Record another' }));
      const picker = await screen.findByRole('combobox', { name: 'Find an item' });
      await waitFor(() => expect(picker).toHaveFocus());
      // Cleared for the next entry, with the type kept for the run.
      expect(screen.getByLabelText('Quantity')).toHaveValue('');
      expect(screen.getByRole('radio', { name: 'Issue' })).toBeChecked();
    });

    it('on submit with errors the summary takes focus and links to the first invalid field', async () => {
      open('STORES_MANAGER', { '/projects': projects(project(P1, 'Westlands'), project(P2, 'Karen')) });
      const u = userEvent.setup();
      await waitFor(() => expect(optionsOf(screen.getByLabelText('Project'))).toContain('Karen'));
      // No project, no item, no quantity: the project comes first on the form.
      await submit(u);
      expect(await screen.findByRole('heading', { level: 2, name: 'Fix 3 problems before saving' })).toBeInTheDocument();
      const summary = document.getElementById('movement-form-errors')!;
      await waitFor(() => expect(summary).toHaveFocus());
      expect(summary).toHaveAttribute('id', 'movement-form-errors');
      const select = screen.getByLabelText('Project');
      expect(select).not.toHaveFocus();
      expect(select).toHaveAttribute('aria-invalid', 'true');
      expect(select).toHaveAccessibleDescription('Choose a project.');
      await u.click(within(summary).getByRole('link', { name: 'Choose a project.' }));
      expect(select).toHaveFocus();
      await u.selectOptions(select, P1);
      await pickCement(u);
      // Now only the quantity is missing: the summary takes the focus again.
      await submit(u);
      await waitFor(() => expect(document.getElementById('movement-form-errors')).toHaveFocus());
      expect(within(document.getElementById('movement-form-errors')!).getAllByRole('link')).toHaveLength(1);
    });

    it('each problem is listed in form order', async () => {
      const u = userEvent.setup();
      open('STORES_MANAGER', { '/projects': projects(project(P1, 'Westlands'), project(P2, 'Karen')) });
      await u.click(await screen.findByRole('radio', { name: 'Adjustment' }));
      await waitFor(() => expect(optionsOf(screen.getByLabelText('Project'))).toContain('Karen'));
      // The adjustment adds its reason; the price is bad and the date is in the future (last on the form).
      await u.selectOptions(screen.getByLabelText('Direction'), 'IN');
      fireEvent.change(screen.getByLabelText(/^Unit cost/), { target: { value: 'abc' } });
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: localDate(2) } });
      await submit(u);
      const summary = await screen.findByText(/^Fix \d+ problems? before saving$/);
      const list = within(summary.closest('div')!).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')]);
      expect(list).toEqual([
        ['Choose a project.', '#movement-project'],
        ['Choose an item.', '#movement-item'],
        ['Enter a number above zero and below 1,000,000,000, with at most 3 decimals. Use a point, as in 1.5.', '#movement-qty'],
        ['Enter a reason of at least 3 characters.', '#movement-adjustment-reason'],
        ['Enter a valid price.', '#movement-price'],
        ['The date cannot be in the future.', '#movement-date'],
      ]);
    });

    it('a summary link focuses its field', async () => {
      const u = userEvent.setup();
      open('STOREKEEPER');
      await screen.findByRole('radiogroup', { name: 'Movement type' });
      await pickCement(u);
      await submit(u);
      const link = await screen.findByRole('link', { name: 'Enter a number above zero and below 1,000,000,000, with at most 3 decimals. Use a point, as in 1.5.' });
      await u.click(link);
      expect(screen.getByLabelText('Quantity (bag)')).toHaveFocus();
    });

    it("the date's future and blank errors make one entry", async () => {
      const u = userEvent.setup();
      open('STOREKEEPER');
      await pickCement(u);
      setQty('4');
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: localDate(2) } });
      await submit(u);
      const summaryOf = () => document.getElementById('movement-form-errors')!;
      await waitFor(() => expect(summaryOf()).toBeInTheDocument());
      expect(within(summaryOf()).getAllByRole('link').map((a) => a.textContent)).toEqual(['The date cannot be in the future.']);
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '' } });
      await submit(u);
      await waitFor(() => expect(within(summaryOf()).getByRole('link', { name: 'Choose a valid date.' })).toBeInTheDocument());
      expect(within(summaryOf()).getAllByRole('link')).toHaveLength(1);
    });

    it('nothing on the form can be changed while it is sent; when the send fails, it comes back as it was (D-246)', async () => {
      const u = userEvent.setup();
      const answer = deferred<ReturnType<typeof reply>>();
      const mock = open('STOREKEEPER', { '/movements/receipt': () => answer.promise });
      await pickCement(u);
      setQty('4');
      await u.type(screen.getByLabelText(/^Quantity/), '{Enter}');
      await waitFor(() => expect(posts(mock, '/movements/receipt')).toHaveLength(1));
      const off = [screen.getByLabelText(/^Quantity/), screen.getByLabelText('Project'), screen.getByLabelText('Supplier'), screen.getByLabelText('Date'), screen.getByRole('radio', { name: 'Issue' })];
      for (const control of off) expect(control).toBeDisabled();
      // A browser takes the focus off a field that is turned off.
      act(() => (document.activeElement as HTMLElement).blur());
      await act(async () => answer.resolve(reply(500, { code: 'INTERNAL' })));
      expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
      for (const control of off) expect(control).toBeEnabled();
      expect(screen.getByLabelText(/^Quantity/)).toHaveValue('4');
      // Back where it was: Enter in the quantity sent it.
      expect(screen.getByLabelText(/^Quantity/)).toHaveFocus();
    });

    it('a refused tag and a custom field error are listed, each with its field label', async () => {
      const u = userEvent.setup();
      const fields = reply(200, [
        { id: 'f1', entity: 'MOVEMENT', key: 'gate', labelEn: 'Gate', labelAr: null, type: 'TEXT', required: true, options: [], active: true, sortOrder: 0 },
        { id: 'f2', entity: 'MOVEMENT', key: 'driver', labelEn: 'Driver', labelAr: null, type: 'TEXT', required: true, options: [], active: true, sortOrder: 1 },
      ]);
      open('STOREKEEPER', {
        [LISTS]: blockList,
        '/custom-fields?entity=MOVEMENT': fields,
        '/movements/issue': reply(422, { code: 'TAG_NOT_IN_PROJECT_LIST', details: { field: 'block', value: 'Block Z' } }),
        '/movements/receipt': reply(422, { code: 'CUSTOM_FIELD_INVALID', details: { fields: [{ key: 'gate', reason: 'REQUIRED' }, { key: 'driver', reason: 'REQUIRED' }] } }),
      });
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await u.selectOptions(await screen.findByLabelText('Block'), 'Block A');
      await pickCement(u);
      setQty('4');
      await submit(u);
      const summaryOf = () => document.getElementById('movement-form-errors')!;
      await waitFor(() => expect(within(summaryOf()).getByRole('link', { name: "Block: This value isn't in the project's list. Choose one from the list." })).toHaveAttribute('href', '#movement-block'));
      // Switching type drops the refusal: its control is gone, so its entry must be.
      await u.click(screen.getByRole('radio', { name: 'Receipt' }));
      expect(document.getElementById('movement-form-errors')).toBeNull();
      await submit(u);
      await waitFor(() => expect(within(summaryOf()).getAllByRole('link')).toHaveLength(2));
      // Two failing fields read differently, in definition order.
      expect(within(summaryOf()).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
        ['Gate: This field is required.', '#custom-gate'],
        ['Driver: This field is required.', '#custom-driver'],
      ]);
    });

    it('lists a tag before the quantity and a custom field before the date, as the page does', async () => {
      const u = userEvent.setup();
      open('STOREKEEPER', {
        [LISTS]: blockList,
        '/custom-fields?entity=MOVEMENT': reply(200, [
          { id: 'f1', entity: 'MOVEMENT', key: 'gate', labelEn: 'Gate', labelAr: null, type: 'TEXT', required: true, options: [], active: true, sortOrder: 0 },
        ]),
        '/movements/issue': reply(422, { code: 'TAG_NOT_IN_PROJECT_LIST', details: { field: 'block', value: 'Block Z' } }),
      });
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await u.selectOptions(await screen.findByLabelText('Block'), 'Block A');
      await pickCement(u);
      setQty('4');
      await submit(u);
      await waitFor(() => expect(document.getElementById('movement-form-errors')).not.toBeNull());
      // A blur after the submit adds the quantity's entry: it lands after the tag, not before.
      const qty = screen.getByLabelText(/^Quantity/);
      await u.click(qty);
      fireEvent.change(qty, { target: { value: '0' } });
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: localDate(2) } });
      await u.tab();
      await waitFor(() => expect(qty).toHaveAttribute('aria-invalid', 'true'));
      const names = () => within(document.getElementById('movement-form-errors')!).getAllByRole('link').map((a) => a.textContent);
      expect(names()).toEqual(["Block: This value isn't in the project's list. Choose one from the list.", 'Enter a number above zero and below 1,000,000,000, with at most 3 decimals. Use a point, as in 1.5.']);
    });

    it('keeps the summary while the request that fails is out, and refocuses it on a resubmit with the same problems', async () => {
      const u = userEvent.setup();
      const answer = deferred<ReturnType<typeof reply>>();
      const mock = open('STOREKEEPER', { '/movements/receipt': () => answer.promise });
      await pickCement(u);
      // First submit: nothing to send, a client error.
      await submit(u);
      const first = await waitFor(() => { const el = document.getElementById('movement-form-errors'); expect(el).toHaveFocus(); return el!; });
      // Same problems again: the summary keeps the same element and takes the focus back.
      await u.click(within(first).getByRole('link', { name: 'Enter a number above zero and below 1,000,000,000, with at most 3 decimals. Use a point, as in 1.5.' }));
      expect(screen.getByLabelText('Quantity (bag)')).toHaveFocus();
      await submit(u);
      await waitFor(() => expect(document.getElementById('movement-form-errors')).toHaveFocus());
      // A fixed quantity sends; the summary stays on screen while the answer is out, then the 422 replaces it.
      setQty('4');
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/receipt')).toHaveLength(1));
      expect(document.getElementById('movement-form-errors')).not.toBeNull();
      answer.resolve(reply(422, { code: 'VALIDATION_FAILED', details: { fields: [{ path: 'qty', code: 'custom' }] } }));
      await waitFor(() => expect(document.getElementById('movement-form-errors')).toHaveFocus());
      expect(within(document.getElementById('movement-form-errors')!).getAllByRole('link')).toHaveLength(1);
    });

    it('the over-issue warning is not in the summary', async () => {
      const u = userEvent.setup();
      open('STOREKEEPER');
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await pickCement(u);
      await screen.findByText(para(`Available: ${qu('5', 'bag')}`));
      setQty('8');
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '' } });
      const warning = screen.getByText(para(new RegExp(`more than the ${qu('5', 'bag')} available`)));
      await submit(u);
      const summary = await waitFor(() => {
        const el = document.getElementById('movement-form-errors');
        expect(el).not.toBeNull();
        return el!;
      });
      expect(within(summary).getAllByRole('link').map((a) => a.textContent)).toEqual(['Choose a valid date.']);
      expect(summary).not.toContainElement(warning);
      expect(within(summary).queryByText(/available/)).not.toBeInTheDocument();
    });

    it('the summary uses the Arabic plural for two problems', async () => {
      await setLocale('ar');
      const u = userEvent.setup();
      open('STOREKEEPER');
      await screen.findByRole('radiogroup', { name: 'نوع الحركة' });
      await u.click(screen.getByRole('button', { name: 'تسجيل الحركة' }));
      // No item and no quantity.
      expect(await screen.findByRole('heading', { level: 2, name: ar.form.errorSummary_two })).toBeInTheDocument();
    });

    it('a blur changes an entry only after a submit showed the summary', async () => {
      const u = userEvent.setup();
      open('STOREKEEPER');
      await pickCement(u);
      const qty = screen.getByLabelText(/^Quantity/);
      await u.click(qty);
      fireEvent.change(qty, { target: { value: '0' } });
      await u.tab();
      await waitFor(() => expect(qty).toHaveAttribute('aria-invalid', 'true'));
      // The blur's error is on the field, but nothing is listed above the form yet.
      expect(document.getElementById('movement-form-errors')).toBeNull();
      await submit(u);
      await waitFor(() => expect(document.getElementById('movement-form-errors')).toHaveFocus());
      await u.click(qty);
      fireEvent.change(qty, { target: { value: '4' } });
      await u.tab();
      // Fixed on blur: the entry goes, and a clean form hides the summary.
      await waitFor(() => expect(document.getElementById('movement-form-errors')).toBeNull());
    });

    it('a server refusal against a field shows the summary and gives it the focus', async () => {
      open('STOREKEEPER', { '/movements/receipt': reply(422, { code: 'VALIDATION_FAILED', details: { fields: [{ path: 'qty', code: 'custom' }] } }) });
      const u = userEvent.setup();
      await pickCement(u);
      setQty('4');
      await submit(u);
      await waitFor(() => expect(document.getElementById('movement-form-errors')).toHaveFocus());
      expect(screen.getByRole('link', { name: 'Enter a number above zero and below 1,000,000,000, with at most 3 decimals. Use a point, as in 1.5.' })).toHaveAttribute('href', '#movement-qty');
    });
  });

  it('a storekeeper sees Return from site and Return to supplier and no Adjustment or Opening balance', async () => {
    open('STOREKEEPER');
    expect(await typesOffered()).toEqual(['Issue', 'Receipt', 'Return from site', 'Return to supplier']);
    expect(screen.queryByRole('radiogroup', { name: 'Corrections' })).not.toBeInTheDocument();
  });

  it('a stores manager sees Adjustment and Opening balance as well, in their own Corrections group', async () => {
    // The control for the test above: without it, "STOREKEEPER sees two" passes if nobody ever sees three.
    open('STORES_MANAGER');
    expect(await typesOffered()).toEqual(['Issue', 'Receipt', 'Return from site', 'Return to supplier']);
    expect(await correctionsOffered()).toEqual(['Adjustment', 'Opening balance']);
  });

  it('exactly one type is checked across both groups, arrows stay inside a group, and Transfer is a link, not a radio', async () => {
    open('STORES_MANAGER');
    const u = userEvent.setup();
    const main = await screen.findByRole('radiogroup', { name: 'Movement type' });
    const corrections = screen.getByRole('radiogroup', { name: 'Corrections' });
    const checked = () => screen.getAllByRole('radio').filter((r) => r.getAttribute('aria-checked') === 'true').map((r) => r.textContent);
    // The default is unchanged: Receipt.
    expect(checked()).toEqual(['Receipt']);
    await u.click(within(corrections).getByRole('radio', { name: 'Adjustment' }));
    expect(checked()).toEqual(['Adjustment']);
    // Each group still has a tab stop; option ids are unique across the two.
    const ids = screen.getAllByRole('radio').map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    // End in Corrections wraps within Corrections, never into the main group.
    within(corrections).getByRole('radio', { name: 'Adjustment' }).focus();
    await u.keyboard('{ArrowRight}');
    expect(checked()).toEqual(['Opening balance']);
    await u.keyboard('{ArrowRight}');
    expect(checked()).toEqual(['Adjustment']);
    await u.click(within(main).getByRole('radio', { name: 'Issue' }));
    expect(checked()).toEqual(['Issue']);
    expect(within(main).queryByRole('radio', { name: /Transfer/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Transfer/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Transfer to another project' })).toHaveAttribute('href', '/transfers/new');
  });

  it('renders both groups and the Transfer link in Arabic', async () => {
    await setLocale('ar');
    open('STORES_MANAGER');
    const main = await screen.findByRole('radiogroup', { name: 'نوع الحركة' });
    const corrections = screen.getByRole('radiogroup', { name: 'التصحيحات' });
    expect(within(main).getAllByRole('radio')).toHaveLength(4);
    expect(within(corrections).getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'تحويل إلى مشروع آخر' })).toHaveAttribute('href', '/transfers/new');
  });

  it('shows the available quantity for the picked item and project', async () => {
    const mock = open('STOREKEEPER');
    await pickCement(userEvent.setup());
    expect(await screen.findByText(para(`Available: ${qu('5', 'bag')}`))).toBeInTheDocument();
    expect(callsTo(mock, BALANCE)).toHaveLength(1);
  });

  // Formerly "warns before submitting an issue larger than the cached balance, and still lets the server decide".
  it('over-issue still warns and still submits (D-097)', async () => {
    const mock = open('STOREKEEPER', { '/movements/issue': created('ISSUE') });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    await pickCement(u);
    await screen.findByText(para(`Available: ${qu('5', 'bag')}`));

    setQty('4');
    expect(screen.queryByText(para(new RegExp(`more than the ${qu('5', 'bag')} available`)))).not.toBeInTheDocument();
    setQty('8');
    expect(screen.getByText(para(new RegExp(`more than the ${qu('5', 'bag')} available`)))).toBeInTheDocument();
    // The warning is early help, not a gate: nothing has been sent, and the submit still reaches the server.
    expect(posts(mock, '/movements/issue')).toHaveLength(0);
    await submit(u);
    await waitFor(() => expect(posts(mock, '/movements/issue')).toHaveLength(1));
    // The server took it, so it is confirmed like any other entry.
    expect(await screen.findByText('Movement recorded.')).toBeInTheDocument();
  });

  it('does not show the previous project figure for the next project while it loads', async () => {
    // The cached balance is per item and project. A figure for Westlands under Karen is a wrong number.
    const BALANCE_P2 = `/stock/balance?itemId=${I1}&projectId=${P2}`;
    open('STORES_MANAGER', {
      '/projects': projects(project(P1, 'Westlands'), project(P2, 'Karen')),
      // Never answers: the screen must not fill the gap with the other project's quantity.
      [BALANCE_P2]: () => new Promise<never>(() => undefined) as never,
    });
    const u = userEvent.setup();
    await waitFor(() => expect(optionsOf(screen.getByLabelText('Project'))).toContain('Karen'));
    await u.selectOptions(screen.getByLabelText('Project'), P1);
    await pickCement(u);
    expect(await screen.findByText(para(`Available: ${qu('5', 'bag')}`))).toBeInTheDocument();
    await u.selectOptions(screen.getByLabelText('Project'), P2);
    await waitFor(() => expect(screen.queryByText(para(`Available: ${qu('5', 'bag')}`))).not.toBeInTheDocument());
  });

  it('isolates the unit (FSI ... PDI), so a Latin unit cannot reorder an Arabic sentence', async () => {
    await setLocale('ar');
    open('STOREKEEPER');
    const u = userEvent.setup();
    // The picker is labelled in Arabic here.
    await u.type(await screen.findByRole('combobox', { name: 'ابحث عن صنف' }), 'ce');
    await u.click(await screen.findByRole('option', { name: /CEM-01/ }));
    const line = (await screen.findByText(para(/5/))).closest('p')!;
    // The whole sentence, so the unit cannot be isolated inside an otherwise broken line.
    expect(line.textContent).toBe(`المتاح: ${qu('5', 'bag')}`);
  });

  describe('Arabic keyboards', () => {
    it.each([
      ['Arabic-Indic', '٥', '5'],
      ['Eastern Arabic-Indic', '۸', '8'],
    ])('accepts %s digits in the quantity and sends them as Western digits', async (_range, typed, western) => {
      const mock = open('STOREKEEPER', { '/movements/receipt': created('RECEIPT') });
      const u = userEvent.setup();
      await pickCement(u);
      setQty(typed);
      // The field shows what will be sent, so nothing differs silently from what was typed.
      expect(screen.getByLabelText(/^Quantity/)).toHaveValue(western);
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/receipt')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/movements/receipt')[0]).qty).toBe(western);
    });

    it('accepts the Arabic decimal separator, and Arabic digits in the price', async () => {
      const mock = open('STORES_MANAGER', { '/movements/receipt': created('RECEIPT') });
      const u = userEvent.setup();
      await pickCement(u);
      setQty('١٢٫٥');
      fireEvent.change(await screen.findByLabelText('Unit price (KES)'), { target: { value: '٧٢٥' } });
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/receipt')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/movements/receipt')[0])).toMatchObject({ qty: '12.5', unitPrice: '725' });
    });
  });

  it('does not warn about a receipt of any size', async () => {
    open('STOREKEEPER');
    const u = userEvent.setup();
    await pickCement(u);
    await screen.findByText(para(`Available: ${qu('5', 'bag')}`));
    setQty('500');
    expect(screen.queryByText(para(/more than the/))).not.toBeInTheDocument();
  });

  it('still shows INSUFFICIENT_STOCK when the server refuses', async () => {
    // The cache says 100 so the client has nothing to warn about; the server knows better (section 7.2).
    const mock = open('STOREKEEPER', {
      [BALANCE]: stock('100'),
      '/movements/issue': reply(409, { code: 'INSUFFICIENT_STOCK', details: { available: '5', requested: '8' } }),
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    await pickCement(u);
    await screen.findByText(para(`Available: ${qu('100', 'bag')}`));
    setQty('8');
    expect(screen.queryByText(para(/more than the/))).not.toBeInTheDocument();
    await submit(u);
    expect(await screen.findByText('There isn\'t enough stock for this quantity. Enter a smaller one, or check the item card.')).toBeInTheDocument();
    // A refused issue must not read as a recorded one.
    expect(screen.queryByText('Movement recorded.')).not.toBeInTheDocument();
    // And the stale cache is corrected from the server rather than left to mislead the next attempt.
    await waitFor(() => expect(callsTo(mock, BALANCE).length).toBeGreaterThanOrEqual(2));
  });

  it('records an issue and confirms it, clearing the item and quantity for the next one', async () => {
    const mock = open('STOREKEEPER', { '/movements/issue': created('ISSUE') });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    await pickCement(u);
    await screen.findByText(para(`Available: ${qu('5', 'bag')}`));
    setQty('4');
    await submit(u);
    expect(await screen.findByText('Movement recorded.')).toBeInTheDocument();
    const body = bodyOf(posts(mock, '/movements/issue')[0]);
    expect(body).toMatchObject({ projectId: P1, itemId: I1, qty: '4' });
    expect(body).not.toHaveProperty('unitPrice');
    await recordAnother(u);
    expect(screen.getByRole('combobox', { name: 'Find an item' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Quantity/)).toHaveValue('');
  });

  it('puts a saved item at the head of the recent items for its project, which the empty picker then lists', async () => {
    open('STOREKEEPER', { '/movements/receipt': created('RECEIPT') });
    const u = userEvent.setup();
    await pickCement(u);
    // Picking alone is not using: nothing is remembered until the entry is saved.
    expect(recentItems.read('u', P1)).toEqual([]);
    setQty('8');
    await submit(u);
    expect(await screen.findByText('Movement recorded.')).toBeInTheDocument();
    expect(recentItems.read('u', P1)).toEqual([{ id: I1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', unit: 'bag' }]);
    await recordAnother(u);
    await u.click(screen.getByRole('combobox', { name: 'Find an item' }));
    const recent = await screen.findByRole('listbox', { name: 'Recent items' });
    expect(within(recent).getByRole('option', { name: /CEM-01/ })).toBeInTheDocument();
  });

  it('remembers nothing when the save is refused', async () => {
    open('STOREKEEPER', { '/movements/receipt': reply(422, { code: 'VALIDATION_FAILED' }) });
    const u = userEvent.setup();
    await pickCement(u);
    setQty('8');
    await submit(u);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeInTheDocument());
    expect(recentItems.read('u', P1)).toEqual([]);
  });


  it('a blank custom field whose key is "constructor" does not stop a receipt', async () => {
    const mock = open('STOREKEEPER', {
      '/custom-fields?entity=MOVEMENT': reply(200, [
        { id: 'f1', entity: 'MOVEMENT', key: 'constructor', labelEn: 'Constructor', labelAr: null, type: 'TEXT', required: false, options: [], active: true, sortOrder: 0 },
      ]),
      '/movements/receipt': created('RECEIPT'),
    });
    const u = userEvent.setup();
    await pickCement(u);
    expect(await screen.findByLabelText('Constructor')).toHaveValue('');
    setQty('8');
    await submit(u);
    expect(await screen.findByText('Movement recorded.')).toBeInTheDocument();
    expect(bodyOf(posts(mock, '/movements/receipt')[0])).not.toHaveProperty('customFields');
  });

  it('an issue carries the supervisor and the custom fields, and drops a field the company hides', async () => {
    const mock = open('STOREKEEPER', {
      '/company': reply(200, { hiddenIssueFields: ['apartment'] }),
      '/custom-fields?entity=MOVEMENT': reply(200, [
        { id: 'f1', entity: 'MOVEMENT', key: 'gate', labelEn: 'Gate', labelAr: null, type: 'SELECT', required: false, options: ['North', 'South'], active: true, sortOrder: 0 },
        { id: 'f2', entity: 'MOVEMENT', key: 'load', labelEn: 'Load', labelAr: null, type: 'NUMBER', required: false, options: [], active: true, sortOrder: 1 },
      ]),
      '/movements/issue': created('ISSUE'),
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    await pickCement(u);
    await screen.findByText(para(`Available: ${qu('5', 'bag')}`));
    expect(screen.queryByLabelText('Apartment')).not.toBeInTheDocument();
    await u.type(screen.getByLabelText('Supervisor'), 'Hassan');
    await u.selectOptions(await screen.findByLabelText('Gate'), 'South');
    await u.type(screen.getByLabelText('Load'), '١٬٢٠٠٫٥');
    setQty('4');
    await submit(u);
    expect(await screen.findByText('Movement recorded.')).toBeInTheDocument();
    expect(bodyOf(posts(mock, '/movements/issue')[0])).toMatchObject({ supervisor: 'Hassan', customFields: { gate: 'South', load: '1200.5' } });
  });

  it('shows a CUSTOM_FIELD_INVALID reason under its field', async () => {
    open('STOREKEEPER', {
      '/custom-fields?entity=MOVEMENT': reply(200, [
        { id: 'f1', entity: 'MOVEMENT', key: 'gate', labelEn: 'Gate', labelAr: null, type: 'TEXT', required: true, options: [], active: true, sortOrder: 0 },
      ]),
      '/movements/receipt': reply(422, { code: 'CUSTOM_FIELD_INVALID', details: { fields: [{ key: 'gate', reason: 'REQUIRED' }] } }),
    });
    const u = userEvent.setup();
    await pickCement(u);
    await screen.findByText(para(`Available: ${qu('5', 'bag')}`));
    setQty('4');
    await submit(u);
    expect(await screen.findByRole('link', { name: 'Gate: This field is required.' })).toHaveAttribute('href', '#custom-gate');
    expect(screen.getAllByText('This field is required.')).toHaveLength(1);
    expect(screen.getByLabelText('Gate')).toHaveAccessibleDescription('This field is required.');
  });
  it('an over-plan issue offers Request approval, which posts kind ISSUE with the same body', async () => {
    const lines = [{ planLineId: 'L1', planned: '10', actual: '8', requested: '4' }];
    const mock = open('STOREKEEPER', {
      '/movements/issue': reply(409, { code: 'PLAN_APPROVAL_REQUIRED', details: { lines } }),
      '/edit-requests': reply(201, { id: 'r1', status: 'PENDING' }),
    });
    const u = userEvent.setup();
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    await pickCement(u);
    await screen.findByText(para(`Available: ${qu('5', 'bag')}`));
    setQty('4');
    await submit(u);

    // The server's figures are shown as given, and nothing is recorded.
    const shown = await screen.findByTestId('over-plan-lines');
    expect(shown).toHaveTextContent('Planned 10, issued so far 8, this issue 4');
    expect(screen.queryByText('Movement recorded.')).not.toBeInTheDocument();
    const refused = bodyOf(posts(mock, '/movements/issue')[0]);

    // A reason is asked for first.
    await u.click(screen.getByRole('button', { name: 'Request approval' }));
    expect(posts(mock, '/edit-requests')).toHaveLength(0);
    await u.type(screen.getByLabelText('Why is this issue needed beyond the plan?'), 'Slab pour moved up');
    await u.click(screen.getByRole('button', { name: 'Request approval' }));

    expect(await screen.findByText('Edit request sent for approval.')).toBeInTheDocument();
    const request = bodyOf(posts(mock, '/edit-requests')[0]);
    expect(request).toEqual({ kind: 'ISSUE', reason: 'Slab pour moved up', proposed: refused });
    expect(posts(mock, '/movements/issue')).toHaveLength(1);
  });

  describe('the unit price', () => {
    it('is hidden for a STOREKEEPER when the project forbids it, and never sent', async () => {
      const mock = open('STOREKEEPER', { '/movements/receipt': created('RECEIPT') });
      const u = userEvent.setup();
      await pickCement(u);
      await screen.findByText(para(`Available: ${qu('5', 'bag')}`));
      expect(screen.queryByLabelText('Unit price (KES)')).not.toBeInTheDocument();
      setQty('8');
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/receipt')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/movements/receipt')[0])).not.toHaveProperty('unitPrice');
    });

    it('is offered to a STOREKEEPER when the project allows it, and sent as typed', async () => {
      const mock = open('STOREKEEPER', {
        '/projects': projects(project(P1, 'Westlands', { storekeeperCanEnterPrices: true })),
        '/movements/receipt': created('RECEIPT'),
      });
      const u = userEvent.setup();
      await pickCement(u);
      const price = await screen.findByLabelText('Unit price (KES)');
      expect(price).toHaveAttribute('inputmode', 'decimal');
      fireEvent.change(price, { target: { value: '725.50' } });
      setQty('8');
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/receipt')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/movements/receipt')[0])).toMatchObject({ unitPrice: '725.50', qty: '8' });
    });

    it('is left out of the receipt when a permitted user leaves it blank, so the receipt waits for a price', async () => {
      const mock = open('STORES_MANAGER', { '/movements/receipt': created('RECEIPT') });
      const u = userEvent.setup();
      await pickCement(u);
      await screen.findByLabelText('Unit price (KES)');
      setQty('8');
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/receipt')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/movements/receipt')[0])).not.toHaveProperty('unitPrice');
    });

    it('is not shown for an issue', async () => {
      open('STORES_MANAGER');
      const u = userEvent.setup();
      await screen.findByLabelText('Unit price (KES)');
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      expect(screen.queryByLabelText('Unit price (KES)')).not.toBeInTheDocument();
    });

    it('is required as a unit cost for an opening balance', async () => {
      const mock = open('STORES_MANAGER', { '/movements/opening-balance': created('OPENING_BALANCE') });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Opening balance' }));
      await pickCement(u);
      setQty('20');
      await submit(u);
      expect(await screen.findAllByText('Enter a valid price.')).toHaveLength(2);
      expect(posts(mock, '/movements/opening-balance')).toHaveLength(0);

      fireEvent.change(screen.getByLabelText('Unit cost (KES)'), { target: { value: '700' } });
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/opening-balance')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/movements/opening-balance')[0])).toMatchObject({ unitCost: '700', qty: '20' });
    });
  });

  describe('the date', () => {
    const utcDay = localDate;

    describe('with the device behind the company zone (D-024)', () => {
      pinProcessTimeZone('UTC');
      afterEach(() => vi.useRealTimers());

      // 22:30Z on the 18th: the device (UTC) says the 18th, the company (Nairobi) the 19th. Under a
      // limit of 0 the earliest day is the company's today, so `max` must be too, or min > max and
      // no day can be picked.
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

    it('bounds the date input at the back-dating limit for a STOREKEEPER, so a too-old day cannot be picked', async () => {
      open('STOREKEEPER');
      // The limit arrives after the form is up; the bound follows it.
      await waitFor(() => expect(screen.getByLabelText('Date')).toHaveAttribute('min', utcDay(-7)));
      expect(screen.getByLabelText('Date')).toHaveAttribute('max', localDate());
    });

    it('follows a company that changed its limit', async () => {
      open('STOREKEEPER', { '/me': reply(200, { company: { backdateLimitDays: 30 } }) });
      await waitFor(() => expect(screen.getByLabelText('Date')).toHaveAttribute('min', utcDay(-30)));
    });

    it('does not bound a STORES_MANAGER, who may back-date past the limit, and still sends such a date', async () => {
      const mock = open('STORES_MANAGER', { '/movements/receipt': created('RECEIPT') });
      const u = userEvent.setup();
      await pickCement(u);
      // /me has answered by now for a storekeeper's bound to exist; the manager's input has none.
      await waitFor(() => expect(callsTo(mock, '/me')).toHaveLength(1));
      expect(screen.getByLabelText('Date')).not.toHaveAttribute('min');
      setQty('8');
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: localDate(-30) } });
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/receipt')).toHaveLength(1));
    });

    it('still lets a STOREKEEPER enter a movement when the limit cannot be read, leaving the server to refuse', async () => {
      open('STOREKEEPER', { '/me': reply(500, { code: 'INTERNAL' }), '/movements/receipt': created('RECEIPT') });
      const u = userEvent.setup();
      await pickCement(u);
      expect(screen.getByLabelText('Date')).not.toHaveAttribute('min');
      setQty('8');
      await submit(u);
      expect(await screen.findByText('Movement recorded.')).toBeInTheDocument();
    });

    it('defaults to today and sends the moment of entry', async () => {
      const mock = open('STOREKEEPER', { '/movements/receipt': created('RECEIPT') });
      const u = userEvent.setup();
      await pickCement(u);
      expect(screen.getByLabelText('Date')).toHaveValue(localDate());
      setQty('8');
      const before = Date.now();
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/receipt')).toHaveLength(1));
      const sent = new Date(bodyOf(posts(mock, '/movements/receipt')[0]).occurredAt as string).getTime();
      expect(sent).toBeGreaterThanOrEqual(before - 1000);
      expect(sent).toBeLessThanOrEqual(Date.now() + 1000);
    });

    it('rejects a future date without sending anything', async () => {
      const mock = open('STOREKEEPER', { '/movements/receipt': created('RECEIPT') });
      const u = userEvent.setup();
      await pickCement(u);
      setQty('8');
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: localDate(2) } });
      await submit(u);
      expect(await screen.findAllByText('The date cannot be in the future.')).toHaveLength(2);
      expect(posts(mock, '/movements/receipt')).toHaveLength(0);
    });

    it('sends a past date as that calendar day', async () => {
      // The control for the future-date refusal: the same path with a past date goes through.
      const mock = open('STOREKEEPER', { '/movements/receipt': created('RECEIPT') });
      const u = userEvent.setup();
      await pickCement(u);
      setQty('8');
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: localDate(-3) } });
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/receipt')).toHaveLength(1));
      expect((bodyOf(posts(mock, '/movements/receipt')[0]).occurredAt as string).slice(0, 10)).toBe(localDate(-3));
    });

    it('shows the server refusal when the date is past the back-dating limit', async () => {
      open('STOREKEEPER', { '/movements/receipt': reply(403, { code: 'BACKDATE_NOT_ALLOWED', details: { limitDays: 7 } }) });
      const u = userEvent.setup();
      await pickCement(u);
      setQty('8');
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: localDate(-30) } });
      await submit(u);
      expect(await screen.findByText(/older than your back-dating limit/)).toBeInTheDocument();
    });
  });

  it('sends an Arabic search term as typed and renders each result as a full-width min-h-11 option', async () => {
    // Class names only: jsdom has no layout, so this does not prove the 360px layout or a 44px rendered
    // target. Task 15's browser spec carries that, with a real 360px viewport.
    const arabic = encodeURIComponent('أسمنت');
    const mock = open('STOREKEEPER', { [`/catalog/items?q=${arabic}`]: found });
    const u = userEvent.setup();
    await u.type(await screen.findByRole('combobox', { name: 'Find an item' }), 'أسمنت');
    const result = await screen.findByRole('option', { name: /CEM-01/ });
    expect(callsTo(mock, `/catalog/items?q=${arabic}`)).toHaveLength(1);
    expect(result.className).toContain('min-h-11');
    expect(result.className).toContain('w-full');
  });

  it('makes quantity a decimal keypad field and every action a 44px target', async () => {
    open('STOREKEEPER');
    expect(await screen.findByLabelText(/^Quantity/)).toHaveAttribute('inputmode', 'decimal');
    expect(screen.getByRole('button', { name: 'Record movement' }).className).toContain('min-h-11');
    for (const option of await screen.findAllByRole('radio')) expect(option.className).toContain('min-h-11');
    expect(screen.getByRole('link', { name: 'Transfer to another project' }).className).toContain('min-h-11');
  });

  it('puts a server 422 against the quantity field', async () => {
    open('STOREKEEPER', {
      '/movements/receipt': reply(422, { code: 'VALIDATION_FAILED', details: { fields: [{ path: 'qty', code: 'custom' }] } }),
    });
    const u = userEvent.setup();
    await pickCement(u);
    setQty('8');
    await submit(u);
    expect(await screen.findAllByText('Enter a number above zero and below 1,000,000,000, with at most 3 decimals. Use a point, as in 1.5.')).toHaveLength(2);
  });

  it('falls back to a form message for a 422 that names no field', async () => {
    open('STOREKEEPER', { '/movements/receipt': reply(422, { code: 'VALIDATION_FAILED' }) });
    const u = userEvent.setup();
    await pickCement(u);
    setQty('8');
    await submit(u);
    expect(await screen.findByText('Some details need another look. Check the fields and try again.')).toBeInTheDocument();
  });

  it('offers only active projects, and asks a user with several to choose one', async () => {
    open('STORES_MANAGER', {
      '/projects': projects(project(P1, 'Westlands'), project(P2, 'Karen'), project('x', 'Old site', { status: 'ARCHIVED' })),
    });
    const select = await screen.findByLabelText('Project');
    await waitFor(() => expect(optionsOf(select)).toEqual(['Choose a project', 'Westlands', 'Karen']));
    expect(select).toHaveValue('');
  });

  it('refuses to submit without an item, a project and a quantity', async () => {
    const mock = open('STORES_MANAGER', {
      '/projects': projects(project(P1, 'Westlands'), project(P2, 'Karen')),
      '/movements/receipt': created('RECEIPT'),
    });
    const u = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Record movement' });
    await waitFor(() => expect(optionsOf(screen.getByLabelText('Project'))).toContain('Karen'));
    await u.click(button);
    expect(await screen.findAllByText('Choose an item.')).toHaveLength(2);
    expect(screen.getAllByText('Choose a project.')).toHaveLength(2);
    expect(screen.getAllByText('Enter a number above zero and below 1,000,000,000, with at most 3 decimals. Use a point, as in 1.5.')).toHaveLength(2);
    expect(posts(mock, '/movements/receipt')).toHaveLength(0);
  });

  describe('returns, adjustments and the correction modes', () => {
    const ISSUE_1 = '44444444-4444-4444-8444-444444444444';
    const ISSUES = `/movements/returnable-issues?projectId=${P1}&itemId=${I1}`;
    const issues = reply(200, [
      { id: ISSUE_1, occurredAt: '2026-11-05T09:00:00.000Z', qty: '10', returnedQty: '2.5', returnableQty: '7.5', block: 'A', element: 'Slab' },
    ]);
    const movement = { id: 'm1', type: 'RECEIPT', projectId: P1, itemId: I1, qty: '8', unitPrice: '12', unitCost: null, direction: 'IN', occurredAt: '2026-11-05T09:00:00.000Z' };
    const editable = { ['/catalog/items/' + I1]: reply(200, cement) };

    it('OTHER without a note shows the field error and sends nothing', async () => {
      const mock = open('STOREKEEPER', { [ISSUES]: issues, '/movements/return-from-site': created('RETURN_FROM_SITE') });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Return from site' }));
      await pickCement(u);
      setQty('2');
      await u.selectOptions(screen.getByLabelText('Reason'), 'OTHER');
      await submit(u);
      expect(await screen.findAllByText('A note is required when the reason is Other.')).toHaveLength(2);
      expect(posts(mock, '/movements/return-from-site')).toHaveLength(0);
    });

    it('sends the chosen source issue and reason with a return from site', async () => {
      const mock = open('STOREKEEPER', { [ISSUES]: issues, '/movements/return-from-site': created('RETURN_FROM_SITE') });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Return from site' }));
      await pickCement(u);
      await u.selectOptions(await screen.findByLabelText('Returning from'), ISSUE_1);
      setQty('2');
      await u.selectOptions(screen.getByLabelText('Reason'), 'DAMAGED');
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/return-from-site')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/movements/return-from-site')[0])).toMatchObject({ itemId: I1, qty: '2', returnReason: 'DAMAGED', sourceMovementId: ISSUE_1 });
    });

    it('treats "Not from a specific issue" as valid and sends no source', async () => {
      const mock = open('STOREKEEPER', { [ISSUES]: issues, '/movements/return-from-site': created('RETURN_FROM_SITE') });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Return from site' }));
      await pickCement(u);
      expect(await screen.findByRole('option', { name: 'Not from a specific issue' })).toBeInTheDocument();
      setQty('2');
      await u.selectOptions(screen.getByLabelText('Reason'), 'EXCESS');
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/return-from-site')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/movements/return-from-site')[0])).not.toHaveProperty('sourceMovementId');
    });

    describe('a return dated before the issue it comes from', () => {
      const WRONG = 'A return cannot be dated before the issue it comes from.';
      /** An issue of `issuedAgo` days ago, and a return from it dated four days ago. */
      async function returned(issuedAgo: number, answer: Reply) {
        const mock = open('STOREKEEPER', { [ISSUES]: reply(200, [{ id: ISSUE_1, occurredAt: new Date(Date.now() - issuedAgo * 86_400_000).toISOString(), qty: '10', returnedQty: '0', returnableQty: '10', block: null, element: null }]), '/movements/return-from-site': answer });
        const u = userEvent.setup();
        await u.click(await screen.findByRole('radio', { name: 'Return from site' }));
        await pickCement(u);
        await u.selectOptions(await screen.findByLabelText('Returning from'), ISSUE_1);
        setQty('2');
        await u.selectOptions(screen.getByLabelText('Reason'), 'DAMAGED');
        fireEvent.change(screen.getByLabelText('Date'), { target: { value: new Date(Date.now() - 4 * 86_400_000).toISOString().slice(0, 10) } });
        await submit(u);
        return { mock, u };
      }

      it('is said on its date before anything is sent, and goes with the date put right', async () => {
        const { mock, u } = await returned(2, created('RETURN_FROM_SITE'));
        expect(await screen.findAllByText(WRONG)).toHaveLength(2);
        expect(screen.getByRole('link', { name: WRONG })).toHaveAttribute('href', '#movement-date');
        expect(posts(mock, '/movements/return-from-site')).toHaveLength(0);
        fireEvent.change(screen.getByLabelText('Date'), { target: { value: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10) } });
        expect(screen.queryByText(WRONG)).toBeNull();
        await submit(u);
        await waitFor(() => expect(posts(mock, '/movements/return-from-site')).toHaveLength(1));
      });

      it('stays said when another issue is chosen that is later than the return too, and goes with one that is not', async () => {
        const [LATE, LATER, EARLY] = ['1', '2', '3'].map((n) => `44444444-4444-4444-8444-44444444444${n}`) as [string, string, string];
        const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString();
        const issue = (id: string, ago: number) => ({ id, occurredAt: day(ago), qty: '10', returnedQty: '0', returnableQty: '10', block: null, element: null });
        open('STOREKEEPER', { [ISSUES]: reply(200, [issue(LATE, 1), issue(LATER, 2), issue(EARLY, 6)]) });
        const u = userEvent.setup();
        await u.click(await screen.findByRole('radio', { name: 'Return from site' }));
        await pickCement(u);
        const from = await screen.findByLabelText('Returning from');
        await u.selectOptions(from, LATER);
        setQty('2');
        await u.selectOptions(screen.getByLabelText('Reason'), 'DAMAGED');
        fireEvent.change(screen.getByLabelText('Date'), { target: { value: day(4).slice(0, 10) } });
        await submit(u);
        expect(await screen.findAllByText(WRONG)).toHaveLength(2);
        await u.selectOptions(from, LATE);
        expect(screen.getAllByText(WRONG)).toHaveLength(2);
        await u.selectOptions(from, EARLY);
        expect(screen.queryByText(WRONG)).toBeNull();
      });

      it('refused by the server for its date alone, is not called a future one', async () => {
        // The issue was corrected to a later day after the list was read.
        await returned(6, reply(422, { code: 'VALIDATION_FAILED', details: { fields: [{ path: 'occurredAt', code: 'custom' }] } }));
        expect(await screen.findAllByText(WRONG)).toHaveLength(2);
        expect(screen.queryByText('The date cannot be in the future.')).toBeNull();
      });
    });

    it('picking a source issue shows its returnable quantity with Western digits in Arabic', async () => {
      await setLocale('ar');
      open('STOREKEEPER', { [ISSUES]: issues });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'مرتجع من الموقع' }));
      await u.type(await screen.findByRole('combobox', { name: 'ابحث عن صنف' }), 'ce');
      await u.click(await screen.findByRole('option', { name: /CEM-01/ }));
      await u.selectOptions(await screen.findByLabelText('المرتجع من'), ISSUE_1);
      const line = (await screen.findByText(para(/7\.5/))).closest('p')!;
      expect(line.textContent).toBe(`المتاح للإرجاع من هذا الصرف: ${qu('7.5', 'bag')}`);
    });

    it('sends an adjustment with its direction and reason, and offers a cost for IN only', async () => {
      const mock = open('STORES_MANAGER', { '/movements/adjustment': created('ADJUSTMENT') });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Adjustment' }));
      await pickCement(u);
      setQty('3');
      // Nothing is assumed: which way it goes must be chosen (D-222).
      const direction = screen.getByLabelText('Direction');
      expect(direction).toHaveValue('');
      await submit(u);
      expect((await screen.findAllByText('Choose a direction.')).length).toBeGreaterThan(0);
      expect(posts(mock, '/movements/adjustment')).toHaveLength(0);
      await u.selectOptions(direction, 'IN');
      expect(screen.getByLabelText('Unit cost (KES)')).toBeInTheDocument();
      await u.selectOptions(screen.getByLabelText('Direction'), 'OUT');
      expect(screen.queryByLabelText('Unit cost (KES)')).not.toBeInTheDocument();
      await submit(u);
      expect(await screen.findAllByText('Enter a reason of at least 3 characters.')).toHaveLength(2);
      expect(posts(mock, '/movements/adjustment')).toHaveLength(0);
      await u.type(screen.getByLabelText('Reason'), 'Stock count');
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/adjustment')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/movements/adjustment')[0])).toMatchObject({ direction: 'OUT', reason: 'Stock count', qty: '3' });
      expect(bodyOf(posts(mock, '/movements/adjustment')[0])).not.toHaveProperty('unitCost');
    });

    it('sends the user to the transfer screen when Transfer is chosen', async () => {
      open('STOREKEEPER');
      await userEvent.setup().click(await screen.findByRole('link', { name: 'Transfer to another project' }));
      expect(await screen.findByText('transfer screen')).toBeInTheDocument();
    });

    it('an inactive item says at once that no stock can come in, and nothing where stock leaves (D-218)', async () => {
      open('STOREKEEPER', { '/catalog/items?q=ce': reply(200, { items: [{ ...cement, active: false }], nextCursor: null }) });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Receipt' }));
      await pickCement(u);
      expect(await screen.findByText(/^This item is inactive, so no stock can come in\./)).toBeInTheDocument();
      await u.click(screen.getByRole('radio', { name: 'Issue' }));
      if (!screen.queryByText('Cement')) await pickCement(u);
      expect(screen.queryByText(/^This item is inactive/)).not.toBeInTheDocument();
    });

    it('RETURN_EXCEEDS_ISSUED renders its translated message', async () => {
      open('STOREKEEPER', { [ISSUES]: issues, '/movements/return-from-site': reply(409, { code: 'RETURN_EXCEEDS_ISSUED' }) });
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Return from site' }));
      await pickCement(u);
      setQty('99');
      await u.selectOptions(screen.getByLabelText('Reason'), 'EXCESS');
      await submit(u);
      // Beside the button just pressed, not at the top of the form (D-217).
      const refusal = await screen.findByText(/^This is more than was issued and not yet returned\./);
      expect(refusal.closest('.entry-submit-bar')).toContainElement(screen.getByRole('button', { name: 'Record movement' }));
    });

    it('the correct mode prefills custom fields from the corrected movement and sends them in the replacement', async () => {
      const mock = open(
        'STOREKEEPER',
        {
          ...editable,
          '/custom-fields?entity=MOVEMENT': reply(200, [
            { id: 'f1', entity: 'MOVEMENT', key: 'gate', labelEn: 'Gate', labelAr: null, type: 'TEXT', required: false, options: [], active: true, sortOrder: 0 },
          ]),
          '/movements/m1/correct': reply(201, { void: {}, replacement: {} }),
        },
        { path: '/movements/:id/correct', to: '/movements/m1/correct', state: { movement: { ...movement, customFields: { gate: 'North' } } }, mode: 'correct' },
      );
      const u = userEvent.setup();
      expect(await screen.findByLabelText('Gate')).toHaveValue('North');
      await u.type(screen.getByLabelText('Reason for the change'), 'Miscounted');
      await u.click(screen.getByRole('button', { name: 'Submit correction' }));
      await waitFor(() => expect(posts(mock, '/movements/m1/correct')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/movements/m1/correct')[0]).replacement).toMatchObject({ customFields: { gate: 'North' } });
    });

    it('the correct mode prefills qty and locks the type, and submits replacement and reason', async () => {
      const mock = open(
        'STOREKEEPER',
        { ...editable, '/projects': projects(project(P1, 'Westlands', { storekeeperCanEnterPrices: true })), '/movements/m1/correct': reply(201, { void: {}, replacement: {} }) },
        { path: '/movements/:id/correct', to: '/movements/m1/correct', state: { movement }, mode: 'correct' },
      );
      const u = userEvent.setup();
      expect(await screen.findByLabelText(/^Quantity/)).toHaveValue('8');
      // The type is locked: the only option offered is the corrected movement's own, and there is no way to Transfer.
      expect(await typesOffered()).toEqual(['Receipt']);
      expect(screen.getByRole('radio', { name: 'Receipt' })).toBeChecked();
      expect(screen.queryByRole('link', { name: 'Transfer to another project' })).not.toBeInTheDocument();
      expect(screen.getByLabelText('Project')).toBeDisabled();
      await screen.findByText(/CEM-01/);
      setQty('9');
      // A correction without a reason is refused before anything is sent.
      await u.click(screen.getByRole('button', { name: 'Submit correction' }));
      expect(await screen.findAllByText('Enter a reason of at least 3 characters.')).toHaveLength(2);
      expect(posts(mock, '/movements/m1/correct')).toHaveLength(0);
      await u.type(screen.getByLabelText('Reason for the change'), 'Miscounted');
      await u.click(screen.getByRole('button', { name: 'Submit correction' }));
      await waitFor(() => expect(posts(mock, '/movements/m1/correct')).toHaveLength(1));
      const body = bodyOf(posts(mock, '/movements/m1/correct')[0]);
      expect(body.reason).toBe('Miscounted');
      expect(body.replacement).toMatchObject({ projectId: P1, itemId: I1, qty: '9', unitPrice: '12' });
      expect((body.replacement as { projectId: string }).projectId).toBe(movement.projectId);
      // The date was left alone, so the replacement keeps the original's exact instant (not noon UTC, not "now").
      expect((body.replacement as { occurredAt: string }).occurredAt).toBe(movement.occurredAt);
    });

    it('the correct mode hides the price from a STOREKEEPER when the project forbids it, and re-sends the stored price unchanged (O3)', async () => {
      // The default project has storekeeperCanEnterPrices off; the corrected receipt was priced at 12.
      const mock = open(
        'STOREKEEPER',
        { ...editable, '/movements/m1/correct': reply(201, { void: {}, replacement: {} }) },
        { path: '/movements/:id/correct', to: '/movements/m1/correct', state: { movement }, mode: 'correct' },
      );
      const u = userEvent.setup();
      expect(await screen.findByLabelText(/^Quantity/)).toHaveValue('8');
      await screen.findByText(/CEM-01/);
      expect(screen.queryByLabelText('Unit price (KES)')).not.toBeInTheDocument();
      setQty('9');
      await u.type(screen.getByLabelText('Reason for the change'), 'Miscounted');
      await u.click(screen.getByRole('button', { name: 'Submit correction' }));
      await waitFor(() => expect(posts(mock, '/movements/m1/correct')).toHaveLength(1));
      const replacement = bodyOf(posts(mock, '/movements/m1/correct')[0]).replacement as Record<string, unknown>;
      // Fixing a quantity keeps the accountant's price: the server refuses only a price that differs from the stored one.
      expect(replacement).toMatchObject({ qty: '9', unitPrice: '12' });
    });

    it('the correct mode re-sends no price when the STOREKEEPER changes the item: the stored price was per unit of the old one (O3)', async () => {
      const sand = { ...cement, id: '44444444-4444-4444-8444-444444444444', code: 'SND-01', nameEn: 'Sand', nameAr: 'رمل', unit: 'm3' };
      const mock = open(
        'STOREKEEPER',
        {
          ...editable,
          '/catalog/items?q=sa': reply(200, { items: [sand], nextCursor: null }),
          [`/stock/balance?itemId=${sand.id}&projectId=${P1}`]: stock('0'),
          '/movements/m1/correct': reply(201, { void: {}, replacement: {} }),
        },
        { path: '/movements/:id/correct', to: '/movements/m1/correct', state: { movement }, mode: 'correct' },
      );
      const u = userEvent.setup();
      await screen.findByText(/CEM-01/);
      await u.click(screen.getByRole('button', { name: 'Change item' }));
      await u.type(await screen.findByRole('combobox', { name: 'Find an item' }), 'sa');
      await u.click(await screen.findByRole('option', { name: /SND-01/ }));
      await u.type(screen.getByLabelText('Reason for the change'), 'Wrong item');
      await u.click(screen.getByRole('button', { name: 'Submit correction' }));
      await waitFor(() => expect(posts(mock, '/movements/m1/correct')).toHaveLength(1));
      const replacement = bodyOf(posts(mock, '/movements/m1/correct')[0]).replacement as Record<string, unknown>;
      expect(replacement).toMatchObject({ itemId: sand.id, qty: '8' });
      expect(replacement).not.toHaveProperty('unitPrice');
    });

    it('an over-plan correction of an issue offers Request approval, which posts kind CORRECT with the refused body', async () => {
      const issue = { ...movement, type: 'ISSUE', direction: 'OUT', unitPrice: null, unitCost: '12' };
      const lines = [{ planLineId: 'L1', planned: '10', actual: '8', requested: '4' }];
      const mock = open(
        'STOREKEEPER',
        {
          ...editable,
          '/movements/m1/correct': reply(409, { code: 'PLAN_APPROVAL_REQUIRED', details: { lines } }),
          '/edit-requests': reply(201, { id: 'r1', status: 'PENDING' }),
        },
        { path: '/movements/:id/correct', to: '/movements/m1/correct', state: { movement: issue }, mode: 'correct' },
      );
      const u = userEvent.setup();
      expect(await screen.findByLabelText(/^Quantity/)).toHaveValue('8');
      await screen.findByText(/CEM-01/);
      setQty('12');
      await u.type(screen.getByLabelText('Reason for the change'), 'Miscounted');
      await u.click(screen.getByRole('button', { name: 'Submit correction' }));
      expect(await screen.findByTestId('over-plan-lines')).toBeInTheDocument();
      const refused = bodyOf(posts(mock, '/movements/m1/correct')[0]).replacement;
      await u.click(screen.getByRole('button', { name: 'Request approval' }));
      await waitFor(() => expect(posts(mock, '/edit-requests')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/edit-requests')[0])).toEqual({ kind: 'CORRECT', movementId: 'm1', reason: 'Miscounted', replacement: refused });
      expect(posts(mock, '/movements/m1/correct')).toHaveLength(1);
    });

    it('correcting a tracked receipt keeps its expiry date, prefilled and sent in the replacement', async () => {
      const tracked = { ...movement, expiryDate: '2027-03-01' };
      const mock = open(
        'STOREKEEPER',
        { ['/catalog/items/' + I1]: reply(200, { ...cement, tracksExpiry: true }), '/movements/m1/correct': reply(201, { void: {}, replacement: {} }) },
        { path: '/movements/:id/correct', to: '/movements/m1/correct', state: { movement: tracked }, mode: 'correct' },
      );
      const u = userEvent.setup();
      expect(await screen.findByLabelText('Expiry date')).toHaveValue('2027-03-01');
      setQty('9');
      await u.type(screen.getByLabelText('Reason for the change'), 'Miscounted');
      await u.click(screen.getByRole('button', { name: 'Submit correction' }));
      await waitFor(() => expect(posts(mock, '/movements/m1/correct')).toHaveLength(1));
      const body = bodyOf(posts(mock, '/movements/m1/correct')[0]);
      expect(body.replacement).toMatchObject({ qty: '9', expiryDate: '2027-03-01' });
    });

    it("the correct mode keeps the original's instant for a movement dated today, and converts a changed date", async () => {
      const earlier = new Date(Date.now() - 60_000).toISOString();
      const today = { ...movement, occurredAt: earlier };
      const mock = open(
        'STORES_MANAGER',
        { ...editable, '/movements/m1/correct': reply(201, { void: {}, replacement: {} }) },
        { path: '/movements/:id/correct', to: '/movements/m1/correct', state: { movement: today }, mode: 'correct' },
      );
      const u = userEvent.setup();
      await screen.findByText(/CEM-01/);
      await u.type(screen.getByLabelText('Reason for the change'), 'Wrong price');
      await u.click(screen.getByRole('button', { name: 'Submit correction' }));
      await waitFor(() => expect(posts(mock, '/movements/m1/correct')).toHaveLength(1));
      expect((bodyOf(posts(mock, '/movements/m1/correct')[0]).replacement as { occurredAt: string }).occurredAt).toBe(earlier);

      cleanup();
      const again = open(
        'STORES_MANAGER',
        { ...editable, '/movements/m1/correct': reply(201, { void: {}, replacement: {} }) },
        { path: '/movements/:id/correct', to: '/movements/m1/correct', state: { movement: today }, mode: 'correct' },
      );
      await screen.findByText(/CEM-01/);
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: localDate(-2) } });
      await u.type(screen.getByLabelText('Reason for the change'), 'Wrong day');
      await u.click(screen.getByRole('button', { name: 'Submit correction' }));
      await waitFor(() => expect(posts(again, '/movements/m1/correct')).toHaveLength(1));
      expect((bodyOf(posts(again, '/movements/m1/correct')[0]).replacement as { occurredAt: string }).occurredAt).toBe(zonedDayBounds(localDate(-2), COMPANY_ZONE).end.toISOString());
    });

    it('shows an error instead of a blank form when the correct screen is opened without the movement', async () => {
      open('STOREKEEPER', {}, { path: '/movements/:id/correct', to: '/movements/m1/correct', mode: 'correct' });
      expect(await screen.findByText(/open the movement from its item card/i)).toBeInTheDocument();
      expect(screen.queryByLabelText(/^Quantity/)).not.toBeInTheDocument();
    });

    it('shows the missing-movement error when the prefilled type cannot be recorded here', async () => {
      open('STOREKEEPER', editable, { path: '/movements/:id/correct', to: '/movements/m1/correct', state: { movement: { ...movement, type: 'TRANSFER_OUT' } }, mode: 'correct' });
      expect(await screen.findByText(/open the movement from its item card/i)).toBeInTheDocument();
      expect(screen.queryByLabelText(/^Quantity/)).not.toBeInTheDocument();
    });

    it('the request mode posts kind CORRECT with replacement', async () => {
      const mock = open(
        'STOREKEEPER',
        { ...editable, '/edit-requests': reply(201, { id: 'r1', status: 'PENDING' }) },
        { path: '/movements/:id/request-edit', to: '/movements/m1/request-edit', state: { movement }, mode: 'request' },
      );
      const u = userEvent.setup();
      await screen.findByText(/CEM-01/);
      expect(screen.getByRole('radio', { name: 'Correct it' })).toBeChecked();
      setQty('9');
      await u.type(screen.getByLabelText('Reason for the change'), 'Miscounted');
      await u.click(screen.getByRole('button', { name: 'Send request' }));
      await waitFor(() => expect(posts(mock, '/edit-requests')).toHaveLength(1));
      const body = bodyOf(posts(mock, '/edit-requests')[0]);
      expect(body).toMatchObject({ kind: 'CORRECT', movementId: 'm1', reason: 'Miscounted' });
      expect(body.replacement).toMatchObject({ qty: '9', itemId: I1, occurredAt: movement.occurredAt });
      // O3 (D-106): the price field is hidden from this storekeeper, so the stored price goes back unchanged.
      expect(screen.queryByLabelText('Unit price (KES)')).not.toBeInTheDocument();
      expect(body.replacement).toMatchObject({ unitPrice: '12' });
    });

    it('the request mode posts kind VOID with no replacement when Void it is chosen', async () => {
      const mock = open(
        'STOREKEEPER',
        { ...editable, '/edit-requests': reply(201, { id: 'r1', status: 'PENDING' }) },
        { path: '/movements/:id/request-edit', to: '/movements/m1/request-edit', state: { movement }, mode: 'request' },
      );
      const u = userEvent.setup();
      await screen.findByText(/CEM-01/);
      await u.click(screen.getByRole('radio', { name: 'Void it' }));
      await u.type(screen.getByLabelText('Reason for the change'), 'Entered twice');
      await u.click(screen.getByRole('button', { name: 'Send request' }));
      await waitFor(() => expect(posts(mock, '/edit-requests')).toHaveLength(1));
      const body = bodyOf(posts(mock, '/edit-requests')[0]);
      expect(body).toEqual({ kind: 'VOID', movementId: 'm1', reason: 'Entered twice' });
    });
  });

  describe('expiry date', () => {
    const milk = { ...cement, tracksExpiry: true };
    const tracked = { '/catalog/items?q=ce': reply(200, { items: [milk], nextCursor: null }), '/movements/receipt': created('RECEIPT') };

    it('the expiry field appears only for a tracksExpiry item and is posted as YYYY-MM-DD', async () => {
      const mock = open('STOREKEEPER', tracked);
      const u = userEvent.setup();
      expect(screen.queryByLabelText('Expiry date')).not.toBeInTheDocument();
      await pickCement(u);
      const expiry = await screen.findByLabelText('Expiry date');
      setQty('8');
      fireEvent.change(expiry, { target: { value: '2027-03-01' } });
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/receipt')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/movements/receipt')[0])).toMatchObject({ expiryDate: '2027-03-01' });
    });

    it('does not offer the field for an item that does not track expiry', async () => {
      open('STOREKEEPER');
      const u = userEvent.setup();
      await pickCement(u);
      expect(screen.queryByLabelText('Expiry date')).not.toBeInTheDocument();
    });

    it('leaves expiryDate out when blank', async () => {
      const mock = open('STOREKEEPER', tracked);
      const u = userEvent.setup();
      await pickCement(u);
      await screen.findByLabelText('Expiry date');
      setQty('8');
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/receipt')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/movements/receipt')[0])).not.toHaveProperty('expiryDate');
    });

    it('hides the field for an issue while the tracked item is still selected', async () => {
      open('STOREKEEPER', tracked);
      const u = userEvent.setup();
      await pickCement(u);
      expect(await screen.findByLabelText('Expiry date')).toBeInTheDocument();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      // The item is still chosen (its name is shown), so the field is gone because of the type alone.
      expect(screen.getByText(/CEM-01/)).toBeInTheDocument();
      expect(screen.queryByLabelText('Expiry date')).not.toBeInTheDocument();
    });
  });

  describe('issue tags from the project lists (D-025)', () => {
    const issueTarget = (extra: Record<string, unknown> = {}) => ({ '/movements/issue': created('ISSUE'), ...extra });
    async function toIssue(u: ReturnType<typeof userEvent.setup>) {
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    }

    it('with a BLOCK list the issue form offers a select, without one a text field', async () => {
      open('STOREKEEPER', { [LISTS]: blockList });
      const u = userEvent.setup();
      await toIssue(u);
      const block = await screen.findByLabelText('Block');
      expect(block.tagName).toBe('SELECT');
      expect(optionsOf(block)).toEqual(['Not specified', 'Block A', 'Block B']);
      // The kinds without entries stay free text, and apartment always is.
      expect(screen.getByLabelText('Floor').tagName).toBe('INPUT');
      expect(screen.getByLabelText('Element').tagName).toBe('INPUT');
      expect(screen.getByLabelText('Apartment').tagName).toBe('INPUT');
    });

    it('offers free text for every tag while the lists are empty, and only for an issue', async () => {
      open('STOREKEEPER');
      const u = userEvent.setup();
      await toIssue(u);
      expect((await screen.findByLabelText('Block')).tagName).toBe('INPUT');
      await u.click(await screen.findByRole('radio', { name: 'Receipt' }));
      expect(screen.queryByLabelText('Block')).not.toBeInTheDocument();
    });

    it('never sends a blank block, floor, apartment or element', async () => {
      const mock = open('STOREKEEPER', issueTarget({ [LISTS]: blockList }));
      const u = userEvent.setup();
      await toIssue(u);
      await screen.findByLabelText('Block');
      await pickCement(u);
      setQty('4');
      // Whitespace-only free text counts as blank.
      fireEvent.change(screen.getByLabelText('Apartment'), { target: { value: '   ' } });
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/issue')).toHaveLength(1));
      const body = bodyOf(posts(mock, '/movements/issue')[0]);
      for (const key of ['block', 'floor', 'apartment', 'element']) expect(body).not.toHaveProperty(key);
    });

    it('sends the chosen list value and the typed tags', async () => {
      const mock = open('STOREKEEPER', issueTarget({ [LISTS]: blockList }));
      const u = userEvent.setup();
      await toIssue(u);
      await u.selectOptions(await screen.findByLabelText('Block'), 'Block B');
      fireEvent.change(screen.getByLabelText('Floor'), { target: { value: ' 3 ' } });
      fireEvent.change(screen.getByLabelText('Apartment'), { target: { value: '12' } });
      await pickCement(u);
      setQty('4');
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/issue')).toHaveLength(1));
      expect(bodyOf(posts(mock, '/movements/issue')[0])).toMatchObject({ block: 'Block B', floor: '3', apartment: '12' });
    });

    it('clears the apartment after a save but keeps block, floor and element for the next entry', async () => {
      const mock = open('STOREKEEPER', issueTarget({ [LISTS]: blockList }));
      const u = userEvent.setup();
      await toIssue(u);
      await u.selectOptions(await screen.findByLabelText('Block'), 'Block B');
      fireEvent.change(screen.getByLabelText('Floor'), { target: { value: '3' } });
      fireEvent.change(screen.getByLabelText('Apartment'), { target: { value: '12' } });
      await pickCement(u);
      setQty('4');
      await submit(u);
      await waitFor(() => expect(posts(mock, '/movements/issue')).toHaveLength(1));
      await screen.findByText('Movement recorded.');
      await recordAnother(u);
      expect(screen.getByLabelText('Apartment')).toHaveValue('');
      expect(screen.getByLabelText('Block')).toHaveValue('Block B');
      expect(screen.getByLabelText('Floor')).toHaveValue('3');
    });

    it('re-reads the lists when the project changes and clears the tags', async () => {
      const LISTS_P2 = `/projects/${P2}/lists`;
      const mock = open('STORES_MANAGER', {
        '/projects': projects(project(P1, 'Westlands'), project(P2, 'Karen')),
        [LISTS]: blockList,
        [LISTS_P2]: reply(200, { BLOCK: [], FLOOR: [{ id: 'f1', value: 'Ground' }], ELEMENT: [] }),
      });
      const u = userEvent.setup();
      await toIssue(u);
      await waitFor(() => expect(optionsOf(screen.getByLabelText('Project'))).toContain('Karen'));
      await u.selectOptions(screen.getByLabelText('Project'), P1);
      await u.selectOptions(await screen.findByLabelText('Block'), 'Block A');
      await u.selectOptions(screen.getByLabelText('Project'), P2);
      await waitFor(() => expect(screen.getByLabelText('Floor').tagName).toBe('SELECT'));
      expect(screen.getByLabelText('Block').tagName).toBe('INPUT');
      expect(screen.getByLabelText('Block')).toHaveValue('');
      expect(callsTo(mock, LISTS_P2)).toHaveLength(1);
    });

    it('shows TAG_NOT_IN_PROJECT_LIST against the field the server named', async () => {
      open('STOREKEEPER', issueTarget({
        [LISTS]: blockList,
        '/movements/issue': reply(422, { code: 'TAG_NOT_IN_PROJECT_LIST', details: { field: 'block', value: 'Block Z' } }),
      }));
      const u = userEvent.setup();
      await toIssue(u);
      await u.selectOptions(await screen.findByLabelText('Block'), 'Block A');
      await pickCement(u);
      setQty('4');
      await submit(u);
      expect(await screen.findByRole('link', { name: "Block: This value isn't in the project's list. Choose one from the list." })).toHaveAttribute('href', '#movement-block');
      expect(screen.getAllByText("This value isn't in the project's list. Choose one from the list.")).toHaveLength(1);
      expect(screen.getByLabelText('Block')).toHaveAttribute('aria-describedby');
      // Another field changed: this one is still wrong.
      await u.type(screen.getByLabelText('Supervisor'), 'Ann');
      expect(screen.getByLabelText('Block')).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByRole('link', { name: /^Block:/ })).toBeInTheDocument();
      await u.selectOptions(screen.getByLabelText('Block'), '');
      expect(screen.getByLabelText('Block')).not.toHaveAttribute('aria-invalid');
      expect(screen.queryByRole('link', { name: /^Block:/ })).toBeNull();
    });

    describe('in the correct mode', () => {
      const issue = { id: 'm9', type: 'ISSUE', projectId: P1, itemId: I1, qty: '2', direction: 'OUT' as const, occurredAt: '2026-11-05T09:00:00.000Z', block: 'Block Q', floor: '3', apartment: '7', element: 'slab' };
      const at = { path: '/movements/:id/correct', to: '/movements/m9/correct', state: { movement: issue }, mode: 'correct' as const };
      const editable = { ['/catalog/items/' + I1]: reply(200, cement) };

      it('keeps a prefilled value that is not in the list, selected, with the hint', async () => {
        open('STOREKEEPER', { ...editable, [LISTS]: blockList }, at);
        const block = await screen.findByLabelText('Block');
        expect(block.tagName).toBe('SELECT');
        expect(block).toHaveValue('Block Q');
        expect(optionsOf(block)).toContain('Block Q');
        expect(screen.getByText("This value isn't in the project's list. Choose one from the list.")).toBeInTheDocument();
        // Free-text kinds keep their prefilled text.
        expect(screen.getByLabelText('Floor')).toHaveValue('3');
        expect(screen.getByLabelText('Apartment')).toHaveValue('7');
      });

      it('selects the canonical spelling when the prefill differs only by case', async () => {
        const slab = reply(200, { BLOCK: [], FLOOR: [], ELEMENT: [{ id: 'e1', value: 'Slab' }] });
        open('STOREKEEPER', { ...editable, [LISTS]: slab }, at);
        const element = await screen.findByLabelText('Element');
        expect(element).toHaveValue('Slab');
        expect(screen.queryByText("This value isn't in the project's list. Choose one from the list.")).not.toBeInTheDocument();
      });
    });
  });
  describe('required marks and blur validation (M22 Task 3)', () => {
    it('marks the project, item, quantity and date as required', async () => {
      open('STORES_MANAGER', { '/projects': projects(project(P1, 'Westlands'), project(P2, 'Karen')) });
      await screen.findByRole('radiogroup', { name: 'Movement type' });
      expect(screen.getByRole('combobox', { name: 'Find an item' })).toHaveAttribute('aria-required', 'true');
      for (const name of [/^Quantity/, 'Project', 'Date']) {
        expect(screen.getByLabelText(name)).toHaveAttribute('aria-required', 'true');
      }
      expect(screen.getByLabelText(/^Unit price/)).not.toHaveAttribute('aria-required');
      expect(screen.getAllByText('(required)')).toHaveLength(4);
    });

    it('marks the reason of a return and of an adjustment as required', async () => {
      const u = userEvent.setup();
      open('STORES_MANAGER');
      await u.click(await screen.findByRole('radio', { name: 'Return to supplier' }));
      expect(screen.getByLabelText('Reason')).toHaveAttribute('aria-required', 'true');
      expect(screen.getByLabelText('Note')).not.toHaveAttribute('aria-required');
      await u.click(screen.getByRole('radio', { name: 'Adjustment' }));
      expect(screen.getByLabelText('Reason')).toHaveAttribute('aria-required', 'true');
    });

    it('links the return reason error to its select', async () => {
      const u = userEvent.setup();
      open('STOREKEEPER');
      await u.click(await screen.findByRole('radio', { name: 'Return to supplier' }));
      await pickCement(u);
      setQty('3');
      await submit(u);
      const reason = screen.getByLabelText('Reason');
      await waitFor(() => expect(reason).toHaveAttribute('aria-invalid', 'true'));
      expect(reason.getAttribute('aria-describedby')).toContain('movement-return-reason-error');
      expect(reason).toHaveAccessibleDescription('Choose a reason.');
    });

    it("validates the quantity on blur with the submit's message, and not before it is edited", async () => {
      const u = userEvent.setup();
      open('STOREKEEPER');
      await pickCement(u);
      const qty = screen.getByLabelText(/^Quantity/);
      // Tabbing through the untouched, empty field says nothing.
      await u.click(qty);
      await u.tab();
      expect(qty).not.toHaveAttribute('aria-invalid');
      await u.click(qty);
      fireEvent.change(qty, { target: { value: '0' } });
      expect(qty).not.toHaveAttribute('aria-invalid');
      await u.tab();
      await waitFor(() => expect(qty).toHaveAttribute('aria-invalid', 'true'));
      expect(qty).toHaveAccessibleDescription(/Enter a number above zero and below 1,000,000,000/);
      // The error does not pull the focus back to the field that was just left.
      expect(qty).not.toHaveFocus();
      // Fixing it and leaving clears it.
      await u.click(qty);
      fireEvent.change(qty, { target: { value: '4' } });
      await u.tab();
      await waitFor(() => expect(qty).not.toHaveAttribute('aria-invalid'));
    });

    it('an error goes at the keystroke that fixes it, and a blur toward the submit button adds none (the click must not be lost to a layout shift)', async () => {
      const u = userEvent.setup();
      open('STOREKEEPER');
      await pickCement(u);
      const qty = screen.getByLabelText(/^Quantity/);
      await u.click(qty);
      fireEvent.change(qty, { target: { value: '0' } });
      await u.tab();
      await waitFor(() => expect(qty).toHaveAttribute('aria-invalid', 'true'));
      // M32 ruling 5: no blur needed.
      fireEvent.change(qty, { target: { value: '4' } });
      await waitFor(() => expect(qty).not.toHaveAttribute('aria-invalid'));
      fireEvent.change(qty, { target: { value: '0' } });
      fireEvent.focusOut(qty, { relatedTarget: screen.getByRole('button', { name: 'Record movement' }) });
      expect(qty).not.toHaveAttribute('aria-invalid');
      // Control: the same blur anywhere else shows it (the edit was not consumed by the guarded blur).
      fireEvent.focusOut(qty, { relatedTarget: null });
      await waitFor(() => expect(qty).toHaveAttribute('aria-invalid', 'true'));
    });
  });
});

describe('MovementEntry unsaved changes (M22 Task 5)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('asks before leaving with unsaved input', async () => {
    open('STOREKEEPER', {}, null, undefined, true);
    const u = userEvent.setup();
    await screen.findByLabelText(/^Quantity/);
    setQty('4');
    await u.click(screen.getByRole('link', { name: 'Transfer to another project' }));
    expect(await screen.findByRole('dialog', { name: 'Leave this page?' })).toBeInTheDocument();
    expect(screen.queryByText('transfer screen')).not.toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Leave without saving' }));
    expect(await screen.findByText('transfer screen')).toBeInTheDocument();
  });

  it('does not ask after a field whose key is "constructor" was typed in and cleared', async () => {
    open('STOREKEEPER', {
      '/custom-fields?entity=MOVEMENT': reply(200, [
        { id: 'f1', entity: 'MOVEMENT', key: 'constructor', labelEn: 'Constructor', labelAr: null, type: 'TEXT', required: false, options: [], active: true, sortOrder: 0 },
      ]),
    }, null, undefined, true);
    const u = userEvent.setup();
    const field = await screen.findByLabelText('Constructor');
    await u.type(field, 'A');
    await u.clear(field);
    await u.click(screen.getByRole('link', { name: 'Transfer to another project' }));
    expect(await screen.findByText('transfer screen')).toBeInTheDocument();
  });

  it('saves and moves on without asking', async () => {
    open('STOREKEEPER', { '/movements/issue': created('ISSUE') }, null, undefined, true);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    await pickCement(u);
    setQty('4');
    await submit(u);
    await screen.findByRole('heading', { name: 'Movement recorded.' });
    await u.click(screen.getByRole('link', { name: 'Open item card' }));
    expect(await screen.findByText('item card')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a correction opened prefilled and left untouched leaves without asking (brief defect: the quantity starts filled)', async () => {
    const movement = { id: 'm1', type: 'RECEIPT', projectId: P1, itemId: I1, qty: '8', unitPrice: '12', unitCost: null, direction: 'IN', occurredAt: '2026-11-05T09:00:00.000Z' };
    const at = { path: '/movements/:id/correct', to: '/movements/m1/correct', state: { movement }, mode: 'correct' as const };
    open('STOREKEEPER', { ['/catalog/items/' + I1]: reply(200, cement) }, at, undefined, true);
    const u = userEvent.setup();
    expect(await screen.findByLabelText(/^Quantity/)).toHaveValue('8');
    await u.click(screen.getAllByRole('link', { name: 'Transfers' })[0]!);
    expect(await screen.findByText('transfers list')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a correction with only the price changed asks (fix round 1: every field counts in a prefilled form)', async () => {
    const movement = { id: 'm1', type: 'RECEIPT', projectId: P1, itemId: I1, qty: '8', unitPrice: '12', unitCost: null, direction: 'IN', occurredAt: '2026-11-05T09:00:00.000Z' };
    const at = { path: '/movements/:id/correct', to: '/movements/m1/correct', state: { movement }, mode: 'correct' as const };
    open('STORES_MANAGER', { ['/catalog/items/' + I1]: reply(200, cement) }, at, undefined, true);
    const u = userEvent.setup();
    const price = await screen.findByLabelText('Unit price (KES)');
    expect(price).toHaveValue('12');
    fireEvent.change(price, { target: { value: '15' } });
    await u.click(screen.getAllByRole('link', { name: 'Transfers' })[0]!);
    expect(await screen.findByRole('dialog', { name: 'Leave this page?' })).toBeInTheDocument();
  });

  it('a new entry with only the type chosen leaves without asking: a choice, not typed input', async () => {
    open('STOREKEEPER', {}, null, undefined, true);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    await u.click(screen.getAllByRole('link', { name: 'Transfers' })[0]!);
    expect(await screen.findByText('transfers list')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('after a save and Record another, the form as the save left it leaves without asking', async () => {
    open('STOREKEEPER', { '/movements/issue': created('ISSUE') }, null, undefined, true);
    const u = userEvent.setup();
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    await pickCement(u);
    setQty('4');
    // Carried over to the next entry: without a new baseline at the save it would read as unsaved input.
    fireEvent.change(screen.getByLabelText('Supervisor'), { target: { value: 'Omar' } });
    await submit(u);
    await recordAnother(u);
    await screen.findByLabelText(/^Quantity/);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await u.click(screen.getAllByRole('link', { name: 'Transfers' })[0]!);
    expect(await screen.findByText('transfers list')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a correction with a changed quantity asks', async () => {
    const movement = { id: 'm1', type: 'RECEIPT', projectId: P1, itemId: I1, qty: '8', unitPrice: '12', unitCost: null, direction: 'IN', occurredAt: '2026-11-05T09:00:00.000Z' };
    const at = { path: '/movements/:id/correct', to: '/movements/m1/correct', state: { movement }, mode: 'correct' as const };
    open('STOREKEEPER', { ['/catalog/items/' + I1]: reply(200, cement) }, at, undefined, true);
    const u = userEvent.setup();
    await screen.findByLabelText(/^Quantity/);
    setQty('6');
    await u.click(screen.getAllByRole('link', { name: 'Transfers' })[0]!);
    expect(await screen.findByRole('dialog', { name: 'Leave this page?' })).toBeInTheDocument();
  });
});
