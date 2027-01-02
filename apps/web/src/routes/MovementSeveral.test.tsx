import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, RouterProvider, Routes, createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MOVEMENT_LINES_MAX } from '@raseed/shared';
import { AuthProvider } from '../auth/AuthProvider';
import { resolveDeviceId } from '../auth/deviceId';
import { recentItems } from '../components/recentItems';
import { initI18n, setLocale } from '../i18n';
import { db, type SyncIssue } from '../offline/db';
import { OfflineProvider } from '../offline/OfflineProvider';
import { commandEffects, earlyBalanceCheck, enqueueCommand, listIssues, listMine } from '../offline/outbox';
import { GATEWAY_CASES, I1, I2, P1, P2, localDate, referenceData, seedReference, seedSnapshot, sessionReply, unreachable } from '../test/offlineFixtures';
import { bodyOf, callsTo, reply, stubApi } from '../test/stubApi';
import { MovementEntry } from './MovementEntry';
import { MovementSeveral } from './MovementSeveral';
import { movementTags } from './movementTags';
import { SyncIssues } from './SyncIssues';

const AT = `${localDate(-1)}T09:30:00.000Z`;
const ISSUE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const QUEUED = 'Saved on this phone — will sync when online';
const item = (id: string, code: string, nameEn: string, over: object = {}) => ({
  id, code, nameEn, nameAr: null, categoryId: 'c', unit: 'bag', minQty: null, tracksExpiry: false, dimensions: null, pcsPerBox: null, m2PerBox: null,
  imageUrl: null, notes: null, customFields: null, active: true, createdAt: '', updatedAt: '', ...over,
});
const cement = item(I1, 'CEM-01', 'Cement', { tracksExpiry: true });
const steel = item(I2, 'STL-02', 'Steel bar');
const project = (id: string, name: string, over: object = {}) => ({ id, name, status: 'ACTIVE', extraSeats: 0, storekeeperCanEnterPrices: false, requireApprovalOverPlan: false, createdAt: '', updatedAt: '', ...over });
const balance = (qty: string) => reply(200, { qty, avgCost: '10', value: '0', provisional: false });

const ONLINE: Parameters<typeof stubApi>[0] = {
  '/sync/reference': reply(200, referenceData()),
  '/sync/commands': reply(200, { results: [] }),
  '/projects': reply(200, { projects: [project(P1, 'Westlands')] }),
  '/me': reply(200, { company: { backdateLimitDays: 7 } }),
  '/company': reply(200, { hiddenIssueFields: [] }),
  '/custom-fields?entity=MOVEMENT': reply(200, []),
  [`/projects/${P1}/lists`]: reply(200, { BLOCK: [], FLOOR: [], ELEMENT: [] }),
  '/catalog/items?q=cem': reply(200, { items: [cement], nextCursor: null }),
  '/catalog/items?q=stl': reply(200, { items: [steel], nextCursor: null }),
  [`/catalog/items/${I1}`]: reply(200, cement),
  [`/catalog/items/${I2}`]: reply(200, steel),
  [`/stock/balance?itemId=${I1}&projectId=${P1}`]: balance('5'),
  [`/stock/balance?itemId=${I2}&projectId=${P1}`]: balance('20'),
};

const routes = (
  <Routes>
    <Route path="/movements/several" element={<MovementSeveral />} />
    <Route path="/movements/new" element={<MovementEntry />} />
    <Route path="/sync" element={<SyncIssues />} />
  </Routes>
);

function mount(handlers: Parameters<typeof stubApi>[0], at: string) {
  const mock = stubApi(handlers);
  render(<AuthProvider><OfflineProvider><MemoryRouter initialEntries={[at]}>{routes}</MemoryRouter></OfflineProvider></AuthProvider>);
  return mock;
}
const openOnline = (handlers: Parameters<typeof stubApi>[0] = {}, role = 'STOREKEEPER', at = '/movements/several') =>
  mount({ '/auth/refresh': sessionReply(role), ...ONLINE, ...handlers }, at);
async function openOffline(at = '/movements/several', role = 'STOREKEEPER') {
  await seedSnapshot(role);
  return mount({ '/auth/refresh': unreachable, '/sync/commands': unreachable }, at);
}

const lineBox = (n: number) => within(screen.getByRole('group', { name: `Item ${n}` }));
type User = ReturnType<typeof userEvent.setup>;
async function pick(u: User, n: number, term: string) {
  await screen.findByRole('group', { name: `Item ${n}` });
  await u.type(lineBox(n).getByRole('combobox', { name: 'Find an item' }), term);
  await u.click(await lineBox(n).findByRole('option'));
}
const setQty = (n: number, value: string) => fireEvent.change(lineBox(n).getByLabelText(/^Quantity/), { target: { value } });
const add = (u: User) => u.click(screen.getByRole('button', { name: 'Add item' }));
const submit = (u: User) => u.click(screen.getByRole('button', { name: 'Record all' }));
const posts = (mock: ReturnType<typeof stubApi>, path: string) => callsTo(mock, path).filter(([, init]) => init?.method === 'POST');
/** The text on screen without the characters that isolate a name. */
const plain = (el: HTMLElement) => (el.textContent ?? '').replace(/[\u2068\u2069\u200e\u200f]/g, '').replace(/\u00a0/g, ' ');

/** Two lines: 4 cement and 6 steel. */
async function fillTwo(u: User) {
  await pick(u, 1, 'cem');
  setQty(1, '4');
  await add(u);
  await pick(u, 2, 'stl');
  setQty(2, '6');
}

describe('MovementSeveral (D-240)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('records a receipt of two items with one request, then lists them and starts afresh', async () => {
    const u = userEvent.setup();
    const mock = openOnline({ '/movements/receipts': reply(201, { id: 'd', movements: [] }) }, 'STORES_MANAGER');
    await pick(u, 1, 'cem');
    setQty(1, '4');
    fireEvent.change(lineBox(1).getByLabelText(/^Unit price/), { target: { value: '12' } });
    fireEvent.change(lineBox(1).getByLabelText('Expiry date'), { target: { value: '2030-01-01' } });
    await add(u);
    await pick(u, 2, 'stl');
    setQty(2, '6');
    expect(lineBox(2).queryByLabelText('Expiry date')).not.toBeInTheDocument();
    await u.type(screen.getByLabelText('Supplier'), 'Bamburi');
    await u.type(screen.getByLabelText('Delivery note number'), 'DN-7');
    await submit(u);

    expect(await screen.findByRole('heading', { name: '2 items recorded.' })).toBeInTheDocument();
    expect(posts(mock, '/movements/receipts')).toHaveLength(1);
    expect(bodyOf(posts(mock, '/movements/receipts')[0])).toEqual({
      clientCommandId: expect.any(String), projectId: P1, occurredAt: expect.any(String), supplier: 'Bamburi', docNo: 'DN-7',
      lines: [{ itemId: I1, qty: '4', unitPrice: '12', expiryDate: '2030-01-01' }, { itemId: I2, qty: '6' }],
    });
    const list = within(screen.getByTestId('several-recorded'));
    expect(list.getByRole('link', { name: 'CEM-01 Cement' })).toHaveAttribute('href', `/items/${I1}/card?projectId=${P1}`);
    expect(list.getAllByRole('listitem').map(plain)).toEqual(['CEM-01 Cement4 bag', 'STL-02 Steel bar6 bag']);
    const another = screen.getByRole('button', { name: 'Record another' });
    await waitFor(() => expect(another).toHaveFocus());
    expect(recentItems.read('u', P1).map((r) => r.id)).toEqual([I1, I2]);

    await u.click(another);
    expect(screen.getAllByRole('group', { name: /^Item \d/ })).toHaveLength(1);
    expect(screen.getByLabelText('Supplier')).toHaveValue('');
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Find an item' })).toHaveFocus());
  });

  it('shows what is available on each line of an issue, warns over it, and sends the place once', async () => {
    const u = userEvent.setup();
    const mock = openOnline({ '/movements/issues': reply(201, { id: 'd', movements: [] }) });
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    await u.type(await screen.findByLabelText('Block'), 'Block A');
    await fillTwo(u);
    const available = await lineBox(1).findByText(/^Available/);
    expect(plain(available)).toBe('Available: 5 bag');
    // Said when it arrives: a pick leads past it, to the quantity.
    expect(available.parentElement).toHaveAttribute('aria-live', 'polite');
    setQty(1, '9');
    expect(plain(await lineBox(1).findByRole('status'))).toMatch(/^This is more than the 5 bag available here/);
    setQty(1, '4');
    expect(lineBox(1).queryByRole('status')).not.toBeInTheDocument();
    await submit(u);
    await screen.findByRole('heading', { name: '2 items recorded.' });
    expect(bodyOf(posts(mock, '/movements/issues')[0])).toMatchObject({ block: 'Block A', lines: [{ itemId: I1, qty: '4' }, { itemId: I2, qty: '6' }] });
    expect(movementTags.read('u', P1)).toEqual({ block: 'Block A' });
  });

  it('a storekeeper is offered no price where the project forbids it', async () => {
    openOnline();
    await screen.findByRole('group', { name: 'Item 1' });
    expect(screen.queryByLabelText(/^Unit price/)).not.toBeInTheDocument();
  });

  it('says what is missing, line by line, and sends nothing; a line left blank is not one', async () => {
    const u = userEvent.setup();
    const mock = openOnline();
    await screen.findByRole('group', { name: 'Item 1' });
    await submit(u);
    const summary = () => screen.getByText(/problem|fix/i, { selector: 'h2' }).parentElement!;
    expect(within(summary()).getAllByRole('link').map(plain)).toEqual([
      'Item 1: Choose an item.',
      expect.stringMatching(/^Item 1: Enter a number above zero/),
    ]);
    await pick(u, 1, 'cem');
    await submit(u);
    expect(within(summary()).getAllByRole('link').map(plain)).toEqual([expect.stringMatching(/^CEM-01 Cement: Enter a number above zero/)]);
    // The message goes with the edit that puts it right.
    setQty(1, '4');
    await waitFor(() => expect(lineBox(1).getByLabelText(/^Quantity/)).not.toHaveAttribute('aria-invalid', 'true'));
    expect(posts(mock, '/movements/receipts')).toHaveLength(0);
    await add(u);
    mock.mockImplementationOnce(async () => reply(201, { id: 'd', movements: [] }));
    await submit(u);
    await screen.findByRole('heading', { name: '1 item recorded.' });
  });

  it('an item chosen twice is said at once on the second line, and is not sent', async () => {
    const u = userEvent.setup();
    const mock = openOnline();
    await pick(u, 1, 'cem');
    setQty(1, '1');
    await add(u);
    await pick(u, 2, 'cem');
    setQty(2, '1');
    expect(lineBox(2).getByText('This item is already on the list.')).toBeInTheDocument();
    expect(lineBox(1).queryByText('This item is already on the list.')).not.toBeInTheDocument();
    await submit(u);
    expect(posts(mock, '/movements/receipts')).toHaveLength(0);
    await u.click(screen.getByRole('button', { name: 'Remove item 2' }));
    expect(screen.queryByText('This item is already on the list.')).not.toBeInTheDocument();
  });

  it('the server\'s refusal names the item of its line, says nothing was recorded, and keeps the form; the next try reuses nothing', async () => {
    const u = userEvent.setup();
    const mock = openOnline({ '/movements/issues': reply(409, { code: 'INSUFFICIENT_STOCK', requestId: 'r', details: { line: 1, itemId: I2, available: '5', requested: '6' } }) });
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    await fillTwo(u);
    await submit(u);
    const alert = await screen.findByRole('alert');
    expect(plain(alert)).toBe("STL-02 Steel bar: There isn't enough stock for this quantity. Enter a smaller one, or check the item card. Nothing was recorded.");
    expect(lineBox(2).getByText(/^There isn't enough stock/)).toBeInTheDocument();
    expect(lineBox(1).queryByText(/^There isn't enough stock/)).not.toBeInTheDocument();
    expect(lineBox(1).getByLabelText(/^Quantity/)).toHaveValue('4');
    setQty(2, '5');
    expect(screen.queryByText(/^There isn't enough stock/)).not.toBeInTheDocument();
    await submit(u);
    await waitFor(() => expect(posts(mock, '/movements/issues')).toHaveLength(2));
    const [first, second] = posts(mock, '/movements/issues').map(bodyOf);
    expect(second!.clientCommandId).not.toBe(first!.clientCommandId);
    expect(await listMine('u')).toHaveLength(0);
  });

  it('a line beyond the plan: says to record it on its own', async () => {
    const u = userEvent.setup();
    openOnline({ '/movements/issues': reply(409, { code: 'PLAN_APPROVAL_REQUIRED', requestId: 'r', details: { line: 0, lines: [] } }) });
    await u.click(await screen.findByRole('radio', { name: 'Issue' }));
    await pick(u, 1, 'cem');
    setQty(1, '1');
    await submit(u);
    expect(plain(await screen.findByRole('alert'))).toMatch(/^CEM-01 Cement: This issue exceeds the plan.*record it on its own: there you can ask for approval\. Nothing was recorded\.$/);
  });

  it('nothing on the form can be changed while it is saved; refused, it comes back as it was', async () => {
    const u = userEvent.setup();
    let answer: (r: ReturnType<typeof reply>) => void = () => undefined;
    const mock = openOnline({
      '/projects': reply(200, { projects: [project(P1, 'Westlands'), project(P2, 'Karen')] }),
      '/movements/receipts': () => new Promise((resolve) => { answer = resolve; }),
    }, 'STORES_MANAGER', '/movements/several');
    await u.selectOptions(await screen.findByLabelText('Project'), P1);
    await fillTwo(u);
    await u.type(screen.getByLabelText('Supplier'), 'Bamburi');
    await submit(u);
    await waitFor(() => expect(posts(mock, '/movements/receipts')).toHaveLength(1));
    const off = () => [
      screen.getByRole('button', { name: 'Add item' }), screen.getByRole('button', { name: 'Remove item 1' }), screen.getByLabelText('Supplier'), screen.getByLabelText('Project'),
      screen.getByRole('radio', { name: 'Issue' }), screen.getByLabelText('Date'), lineBox(1).getByLabelText(/^Quantity/), lineBox(2).getByRole('button', { name: /Change/ }),
    ];
    for (const control of off()) expect(control).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Record all' })).toHaveAttribute('aria-busy', 'true');
    // A browser takes the focus off a button that is turned off.
    act(() => (document.activeElement as HTMLElement).blur());

    await act(async () => answer(reply(500, { code: 'INTERNAL' })));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    for (const control of off()) expect(control).toBeEnabled();
    expect([lineBox(1).getByLabelText(/^Quantity/), lineBox(2).getByLabelText(/^Quantity/), screen.getByLabelText('Supplier')].map((el) => (el as HTMLInputElement).value)).toEqual(['4', '6', 'Bamburi']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Record all' })).toHaveFocus());

    await submit(u);
    await waitFor(() => expect(posts(mock, '/movements/receipts')).toHaveLength(2));
    await act(async () => answer(reply(201, { id: 'd', movements: [] })));
    expect(await screen.findByRole('heading', { name: '2 items recorded.' })).toBeInTheDocument();
  });

  it('an item that was still being read at the press, and so was not sent, is on the form afterwards', async () => {
    const u = userEvent.setup();
    recentItems.push('u', P1, { id: I2, code: 'STL-02', nameEn: 'Steel bar', nameAr: null, unit: 'pc' });
    let found: (r: ReturnType<typeof reply>) => void = () => undefined;
    let answer: (r: ReturnType<typeof reply>) => void = () => undefined;
    const mock = openOnline({
      [`/catalog/items/${I2}`]: () => new Promise((resolve) => { found = resolve; }),
      '/movements/receipts': () => new Promise((resolve) => { answer = resolve; }),
    });
    await pick(u, 1, 'cem');
    setQty(1, '4');
    await add(u);
    await u.click(await lineBox(2).findByRole('option', { name: /STL-02/ }));
    await submit(u);
    await waitFor(() => expect(posts(mock, '/movements/receipts')).toHaveLength(1));
    await act(async () => found(reply(200, steel)));
    await act(async () => answer(reply(201, { id: 'd', movements: [] })));
    await screen.findByRole('heading', { name: '1 item recorded.' });
    await u.click(screen.getByRole('button', { name: 'Record another' }));
    // Chosen, not merely offered among the recent ones.
    expect(lineBox(1).getByRole('button', { name: /Change/ })).toBeInTheDocument();
    expect(lineBox(1).getByText('STL-02')).toBeInTheDocument();
    await waitFor(() => expect(lineBox(1).getByLabelText(/^Quantity/)).toHaveFocus());
  });

  describe('Enter', () => {
    it('a search that has no list yet keeps the focus', async () => {
      const u = userEvent.setup();
      openOnline({}, 'STORES_MANAGER');
      const search = await screen.findByRole('combobox', { name: 'Find an item' });
      await u.type(search, 'zzz{Enter}');
      expect(search).toHaveFocus();
      expect(search).toHaveValue('zzz');
    });

    it('goes on to the next field and from the last one to Add item, which opens on its search; it never records', async () => {
      const u = userEvent.setup();
      const mock = openOnline({ '/movements/receipts': reply(201, { id: 'd', movements: [] }) }, 'STORES_MANAGER');
      await pick(u, 1, 'cem');
      await u.click(screen.getByLabelText('Supplier'));
      await u.keyboard('Bamburi{Enter}');
      expect(screen.getByLabelText('Delivery note number')).toHaveFocus();
      await u.keyboard('DN-7{Enter}');
      expect(screen.getByLabelText('Date')).toHaveFocus();
      await u.keyboard('{Enter}');
      expect(lineBox(1).getByLabelText(/^Quantity/)).toHaveFocus();
      await u.keyboard('4{Enter}');
      expect(lineBox(1).getByLabelText(/^Unit price/)).toHaveFocus();
      await u.keyboard('12{Enter}');
      expect(lineBox(1).getByLabelText('Expiry date')).toHaveFocus();
      await u.keyboard('{Enter}');
      expect(screen.getByRole('button', { name: 'Add item' })).toHaveFocus();
      await u.keyboard('{Enter}');
      const search = lineBox(2).getByRole('combobox', { name: 'Find an item' });
      expect(search).toHaveFocus();

      // The search's own Enter picks, and a second one goes on from there.
      await u.keyboard('stl');
      await lineBox(2).findByRole('option');
      await u.keyboard('{ArrowDown}{Enter}');
      expect(lineBox(2).getByText('STL-02')).toBeInTheDocument();
      expect(lineBox(2).getByLabelText(/^Quantity/)).toHaveFocus();
      // The key still held down from the pick goes no further.
      fireEvent.keyDown(document.activeElement!, { key: 'Enter', repeat: true });
      expect(lineBox(2).getByLabelText(/^Quantity/)).toHaveFocus();
      await u.keyboard('6{Enter}{Enter}');
      expect(lineBox(2).getByLabelText(/^Quantity/)).toHaveValue('6');
      expect(screen.getByRole('button', { name: 'Add item' })).toHaveFocus();
      for (const field of [screen.getByLabelText('Supplier'), lineBox(2).getByLabelText(/^Quantity/)]) expect(field).toHaveAttribute('enterkeyhint', 'next');
      expect(posts(mock, '/movements/receipts')).toHaveLength(0);
      // Nor does a submit the browser starts by itself.
      fireEvent.submit(screen.getByLabelText('Supplier').closest('form')!);
      expect(posts(mock, '/movements/receipts')).toHaveLength(0);
      await submit(u);
      expect(await screen.findByRole('heading', { name: '2 items recorded.' })).toBeInTheDocument();
    });

    it('from the last field goes to the line still without an item, as Add item is off; held down it goes one step', async () => {
      const u = userEvent.setup();
      openOnline();
      await screen.findByRole('group', { name: 'Item 1' });
      const qty = lineBox(1).getByLabelText(/^Quantity/);
      await u.click(qty);
      await u.keyboard('4{Enter}');
      expect(lineBox(1).getByRole('combobox', { name: 'Find an item' })).toHaveFocus();
      fireEvent.keyDown(document.activeElement!, { key: 'Enter', repeat: true });
      expect(lineBox(1).getByRole('combobox', { name: 'Find an item' })).toHaveFocus();
      fireEvent.keyDown(document.activeElement!, { key: 'Enter', isComposing: true });
      expect(lineBox(1).getByRole('combobox', { name: 'Find an item' })).toHaveFocus();
      await u.keyboard('{Enter}');
      expect(qty).toHaveFocus();
    });
  });

  it('opens from Record movement on the same type and project, and leads back', async () => {
    const u = userEvent.setup();
    openOnline({
      '/projects': reply(200, { projects: [project(P1, 'Westlands'), project(P2, 'Karen')] }),
      [`/projects/${P2}/lists`]: reply(200, { BLOCK: [], FLOOR: [], ELEMENT: [] }),
    }, 'STORES_MANAGER', '/movements/new');
    await u.click(await screen.findByRole('radio', { name: 'Return from site' }));
    expect(screen.queryByRole('link', { name: 'Several items' })).not.toBeInTheDocument();
    await u.click(screen.getByRole('radio', { name: 'Issue' }));
    await u.selectOptions(screen.getByLabelText('Project'), P2);
    await u.click(screen.getByRole('link', { name: 'Several items' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Record several items' })).toBeInTheDocument();
    expect(await screen.findByRole('radio', { name: 'Issue' })).toBeChecked();
    expect(screen.getByLabelText('Project')).toHaveValue(P2);
    expect(screen.getByRole('link', { name: 'Record one item' })).toHaveAttribute('href', '/movements/new');
  });

  it('asks before leaving with an item chosen', async () => {
    const u = userEvent.setup();
    stubApi({ '/auth/refresh': sessionReply('STOREKEEPER'), ...ONLINE });
    const router = createMemoryRouter([{ path: '/movements/several', element: <MovementSeveral /> }, { path: '/items', element: <p>items</p> }], { initialEntries: ['/movements/several'] });
    render(<AuthProvider><OfflineProvider><RouterProvider router={router} /></OfflineProvider></AuthProvider>);
    await pick(u, 1, 'cem');
    act(() => { void router.navigate('/items'); });
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByText('items')).not.toBeInTheDocument();
  });

  describe('offline', () => {
    it('queues one command whose payload is the online body, and the queue then counts every line', async () => {
      await seedReference(referenceData({ balances: [{ projectId: P1, itemId: I1, qty: '5' }, { projectId: P1, itemId: I2, qty: '20' }] }));
      const mock = await openOffline();
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      await fillTwo(u);
      await submit(u);
      expect(await screen.findByText(QUEUED)).toBeInTheDocument();
      expect(posts(mock, '/movements/issues')).toHaveLength(0);
      const mine = await listMine('u');
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ type: 'ISSUE_LINES', items: [{ code: 'CEM-01' }, { code: 'STL-02' }] });
      expect(mine[0]!.payload).toEqual({ projectId: P1, occurredAt: expect.any(String), lines: [{ itemId: I1, qty: '4' }, { itemId: I2, qty: '6' }] });
      expect(await earlyBalanceCheck({ userId: 'u', projectId: P1, itemId: I1, qty: '2' })).toMatchObject({ status: 'block', available: '1' });
      expect(await earlyBalanceCheck({ userId: 'u', projectId: P1, itemId: I2, qty: '14' })).toMatchObject({ status: 'ok', available: '14' });
      // Ready for the next one.
      expect(screen.getAllByRole('group', { name: /^Item \d/ })).toHaveLength(1);
    });

    it('refuses on this phone, naming the item, when one line is over a fresh figure; nothing is queued', async () => {
      await seedReference();
      await openOffline();
      const u = userEvent.setup();
      await u.click(await screen.findByRole('radio', { name: 'Issue' }));
      // 5 cement and no steel on this phone.
      await fillTwo(u);
      await submit(u);
      expect(plain(await screen.findByRole('alert'))).toMatch(/^STL-02 Steel bar: There isn't enough stock.*Nothing was recorded\.$/);
      expect(plain(lineBox(2).getByRole('status'))).toMatch(/more than the 0 pc available/);
      expect(await listMine('u')).toHaveLength(0);
    });

    it.each([['no answer', unreachable] as const, ...GATEWAY_CASES])('%s to the POST: the entry is queued under the id it was sent with', async (_name, answer) => {
      await seedReference();
      const u = userEvent.setup();
      const mock = openOnline({ '/movements/receipts': answer, '/sync/commands': unreachable });
      await fillTwo(u);
      await submit(u);
      expect(await screen.findByText(QUEUED)).toBeInTheDocument();
      const [command] = await listMine('u');
      expect(command!.id).toBe(bodyOf(posts(mock, '/movements/receipts')[0]).clientCommandId);
      expect(command!.type).toBe('RECEIPT_LINES');
      expect(command!.payload).not.toHaveProperty('clientCommandId');
    });

    describe('a required custom field (D-245)', () => {
      const required = () => { const data = referenceData(); return data.customFields.map((d) => ({ ...d, required: true })); };
      const gateLink = () => screen.findByRole('link', { name: 'Gate: This field is required.' });

      it('left blank offline is asked for before the entry waits on the phone', async () => {
        await seedReference(referenceData({ customFields: required() }));
        await openOffline();
        const u = userEvent.setup();
        await fillTwo(u);
        await submit(u);
        expect(await gateLink()).toHaveAttribute('href', '#custom-gate');
        expect(await listMine('u')).toEqual([]);
        await u.type(screen.getByLabelText('Gate'), 'North');
        await submit(u);
        expect(await screen.findByText(QUEUED)).toBeInTheDocument();
        expect((await listMine('u'))[0]!.payload).toMatchObject({ customFields: { gate: 'North' } });
      });

      it('is asked for too behind an entry still waiting', async () => {
        await seedReference(referenceData({ customFields: required() }));
        await enqueueCommand({ type: 'RECEIPT', payload: { projectId: P1, itemId: I1, qty: '1', occurredAt: AT }, userId: 'u', userName: 'Saif', deviceId: await resolveDeviceId() });
        openOnline({ '/sync/commands': unreachable, '/custom-fields?entity=MOVEMENT': reply(200, required()) });
        const u = userEvent.setup();
        await pick(u, 1, 'cem');
        setQty(1, '1');
        await screen.findByLabelText('Gate');
        await submit(u);
        expect((await gateLink()).closest('#several-form-errors')).toHaveFocus();
        expect(await listMine('u')).toHaveLength(1);
      });

      it('is the server\'s to judge when the entry is sent, even if its answer is lost', async () => {
        await seedReference(referenceData({ customFields: required() }));
        const mock = openOnline({ '/movements/receipts': unreachable, '/sync/commands': unreachable, '/custom-fields?entity=MOVEMENT': reply(200, required()) });
        const u = userEvent.setup();
        await pick(u, 1, 'cem');
        setQty(1, '1');
        await screen.findByLabelText('Gate');
        await submit(u);
        expect(await screen.findByText(QUEUED)).toBeInTheDocument();
        expect(posts(mock, '/movements/receipts')).toHaveLength(1);
        expect(await listMine('u')).toHaveLength(1);
      });
    });

    it('with an entry still waiting, a new one joins the queue rather than overtake it', async () => {
      await seedReference();
      await enqueueCommand({ type: 'RECEIPT', payload: { projectId: P1, itemId: I1, qty: '1', occurredAt: AT }, userId: 'u', userName: 'Saif', deviceId: await resolveDeviceId() });
      const u = userEvent.setup();
      const mock = openOnline({ '/sync/commands': unreachable });
      await pick(u, 1, 'cem');
      setQty(1, '1');
      await submit(u);
      expect(await screen.findByText(QUEUED)).toBeInTheDocument();
      expect(posts(mock, '/movements/receipts')).toHaveLength(0);
      expect((await listMine('u')).map((c) => c.type)).toEqual(['RECEIPT', 'RECEIPT_LINES']);
    });
  });

  describe('a refused entry on the Sync screen', () => {
    async function seedIssue(over: Partial<SyncIssue> = {}, type = 'ISSUE_LINES', payload: object = {}) {
      const command = {
        id: ISSUE_ID, type, createdAt: new Date(Date.now() - 60_000).toISOString(), userId: 'u', userName: 'Saif', deviceId: await resolveDeviceId(),
        payload: { projectId: P1, occurredAt: AT, lines: [{ itemId: I1, qty: '4' }, { itemId: I2, qty: '6' }], ...payload },
      };
      await db.issues.put({ id: ISSUE_ID, command, userId: 'u', code: 'INSUFFICIENT_STOCK', details: { line: 1, itemId: I2, available: '0', requested: '6' }, createdAt: new Date().toISOString(), ...over });
    }
    const card = () => screen.findByTestId('sync-issue');

    it('says how many items, lists them, and names the one refused; Edit and retry marks it and replaces the entry whole', async () => {
      await seedReference();
      await seedIssue();
      await openOffline('/sync');
      const u = userEvent.setup();
      const issue = await card();
      expect(plain(issue)).toContain('Issue: 2 items');
      expect(within(issue).getAllByTestId('entry-lines')[0]!.querySelectorAll('li')).toHaveLength(2);
      expect(plain(issue)).toContain('STL-02 Steel bar: Not enough stock: 0 pc available, 6 pc requested.');

      await u.click(within(issue).getByRole('link', { name: 'Edit and retry' }));
      await screen.findByRole('heading', { level: 1, name: 'Edit and retry' });
      await screen.findByRole('group', { name: 'Item 2' });
      expect(lineBox(2).getByText(/^There isn't enough stock/)).toBeInTheDocument();
      expect(lineBox(1).getByLabelText(/^Quantity/)).toHaveValue('4');
      expect(screen.getAllByRole('radio')).toHaveLength(1);
      await u.click(screen.getByRole('button', { name: 'Remove item 2' }));
      await u.click(screen.getByRole('button', { name: 'Save and retry' }));
      expect(await screen.findByText('Queued again. It will sync as soon as it can.')).toBeInTheDocument();
      expect(await listIssues('u')).toHaveLength(0);
      const [queued] = await listMine('u');
      expect(queued!.id).not.toBe(ISSUE_ID);
      expect(queued).toMatchObject({ type: 'ISSUE_LINES', payload: { occurredAt: AT, lines: [{ itemId: I1, qty: '4' }] } });
    });

    it('names a refused custom field with its reason; Edit and retry shows it on the field and asks for it before queueing (D-245)', async () => {
      const data = referenceData();
      await seedReference({ ...data, customFields: data.customFields.map((d) => ({ ...d, required: true })) });
      await seedIssue({ code: 'CUSTOM_FIELD_INVALID', details: { fields: [{ key: 'gate', reason: 'REQUIRED' }] } }, 'RECEIPT_LINES');
      await openOffline('/sync');
      const u = userEvent.setup();
      expect(plain(await card())).toContain('Gate: This field is required.');

      await u.click(within(await card()).getByRole('link', { name: 'Edit and retry' }));
      const gate = await screen.findByLabelText('Gate');
      expect(gate).toHaveAccessibleDescription('This field is required.');
      expect(screen.getByRole('link', { name: 'Gate: This field is required.' })).toHaveAttribute('href', '#custom-gate');
      await u.click(screen.getByRole('button', { name: 'Save and retry' }));
      expect(await screen.findByRole('link', { name: 'Gate: This field is required.' })).toHaveAttribute('href', '#custom-gate');
      expect(await listMine('u')).toEqual([]);

      await u.type(gate, 'North');
      await u.click(screen.getByRole('button', { name: 'Save and retry' }));
      expect(await screen.findByText('Queued again. It will sync as soon as it can.')).toBeInTheDocument();
      expect((await listMine('u'))[0]).toMatchObject({ type: 'RECEIPT_LINES', payload: { customFields: { gate: 'North' } } });
      expect(await listIssues('u')).toEqual([]);
    });

    it('an issue refused for its floor names it at the top and marks the field (D-246)', async () => {
      await seedReference();
      await seedIssue({ code: 'TAG_NOT_IN_PROJECT_LIST', details: { field: 'floor', value: '9' } }, 'ISSUE_LINES', { floor: '9' });
      await openOffline(`/movements/several?retry=${ISSUE_ID}`);
      const floor = await screen.findByLabelText('Floor');
      expect(floor).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByRole('link', { name: "Floor: This value isn't in the project's list. Choose one from the list." })).toHaveAttribute('href', '#movement-floor');
      // Another field changed: this one is still wrong.
      await userEvent.type(screen.getByLabelText('Supervisor'), 'Ann');
      expect(floor).toHaveAttribute('aria-invalid', 'true');
      await userEvent.type(floor, '0');
      expect(floor).not.toHaveAttribute('aria-invalid');
    });

    it('a price the project refuses is dropped from the retry', async () => {
      await seedReference(referenceData({ projects: [{ id: P1, name: 'Westlands', status: 'ACTIVE', storekeeperCanEnterPrices: true, requireApprovalOverPlan: false }] } as never));
      await seedIssue({ code: 'PRICE_NOT_ALLOWED', details: { projectId: P1 } }, 'RECEIPT_LINES', { lines: [{ itemId: I1, qty: '4', unitPrice: '12' }] });
      await openOffline(`/movements/several?retry=${ISSUE_ID}`);
      const u = userEvent.setup();
      await screen.findByRole('group', { name: 'Item 1' });
      expect(screen.queryByLabelText(/^Unit price/)).not.toBeInTheDocument();
      await u.click(screen.getByRole('button', { name: 'Save and retry' }));
      await waitFor(async () => expect((await listMine('u'))[0]?.payload).toMatchObject({ lines: [{ itemId: I1, qty: '4' }] }));
      expect(JSON.stringify((await listMine('u'))[0]!.payload)).not.toContain('unitPrice');
    });

    it('an item no longer active is still named, from what the entry kept of it', async () => {
      await seedReference(referenceData({ items: [] }));
      await seedIssue({ code: 'ITEM_INACTIVE', details: { line: 0 } }, 'RECEIPT_LINES', { lines: [{ itemId: I1, qty: '4' }] });
      await db.issues.update(ISSUE_ID, { 'command.items': [{ code: 'CEM-01', nameEn: 'Cement', nameAr: null, unit: 'bag' }] } as never);
      await openOffline('/sync');
      expect(plain(await card())).toContain('CEM-01 Cement: This item is inactive');
      await userEvent.setup().click(within(await card()).getByRole('link', { name: 'Edit and retry' }));
      await screen.findByRole('group', { name: 'Item 1' });
      expect(lineBox(1).getByText('CEM-01')).toBeInTheDocument();
    });

    it('a server that does not know the type yet leaves the entry whole, to send again', async () => {
      await seedReference();
      await seedIssue({ code: 'SYNC_UNKNOWN_TYPE', details: { type: 'ISSUE_LINES' } });
      await openOffline('/sync');
      await userEvent.setup().click(within(await card()).getByRole('button', { name: 'Retry' }));
      await waitFor(async () => expect(await listMine('u')).toHaveLength(1));
      expect((await listMine('u'))[0]).toMatchObject({ type: 'ISSUE_LINES', payload: { lines: [{ itemId: I1 }, { itemId: I2 }] } });
    });

    it('a field the server refuses is said with its item', async () => {
      await seedReference();
      await seedIssue({ code: 'VALIDATION_FAILED', details: undefined, fields: [{ path: 'lines.1.qty', code: 'custom' }] });
      await openOffline('/sync');
      expect(plain(await card())).toContain('STL-02 Steel bar: Enter a number above zero');
    });

    it('a day past the limit is the whole entry\'s refusal, and the copied details list every item', async () => {
      await seedReference();
      await seedIssue({ code: 'BACKDATE_NOT_ALLOWED', details: { limitDays: 7, line: 0 } });
      await openOffline('/sync');
      const u = userEvent.setup();
      const issue = await card();
      expect(within(issue).getByText(/^By the time it synced/)).toBeInTheDocument();
      const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
      await u.click(within(issue).getByRole('button', { name: 'Copy details' }));
      await waitFor(() => expect(write).toHaveBeenCalled());
      const copied = write.mock.calls[0]![0].replace(/[\u2068\u2069]/g, '').replace(/\u00a0/g, ' ');
      expect(copied).toContain('CEM-01 Cement: 4 bag');
      expect(copied).toContain('STL-02 Steel bar: 6 pc');
    });

    it('beyond the plan offers no approval there', async () => {
      await seedReference();
      await seedIssue({ code: 'PLAN_APPROVAL_REQUIRED', details: { line: 0, lines: [] } });
      await openOffline('/sync');
      expect(plain(await card())).toContain('record it on its own');
      expect(screen.queryByRole('button', { name: 'Request approval' })).not.toBeInTheDocument();
    });

    it('is not for the single form, nor a single entry for this one', async () => {
      await seedReference();
      await seedIssue({}, 'ISSUE', { itemId: I1, qty: '1', lines: undefined });
      await openOffline(`/movements/several?retry=${ISSUE_ID}`);
      expect(await screen.findByText(/cannot be edited here/)).toBeInTheDocument();
    });
  });

  it('commandEffects: one effect a line, and none for a broken one', () => {
    const lines = [{ itemId: I1, qty: '4' }, { itemId: I2, qty: 'x' }, null];
    expect(commandEffects({ type: 'RECEIPT_LINES', payload: { projectId: P1, lines } }, null)).toEqual([{ projectId: P1, itemId: I1, qty: '4', sign: 1 }]);
    expect(commandEffects({ type: 'ISSUE_LINES', payload: { projectId: P1, lines } }, null)).toEqual([{ projectId: P1, itemId: I1, qty: '4', sign: -1 }]);
    expect(commandEffects({ type: 'ISSUE_LINES', payload: { lines } }, null)).toEqual([]);
    expect(MOVEMENT_LINES_MAX).toBe(50);
  });
});
