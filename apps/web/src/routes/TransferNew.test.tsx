import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, RouterProvider, Routes, createMemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import { bodyOf, callsTo, deferred, reply, stubApi } from '../test/stubApi';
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

function open(role: string, handlers: Parameters<typeof stubApi>[0] = {}, dataRouter = false) {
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
  if (dataRouter) {
    // M22 Task 5: the leave guard needs a data router.
    const router = createMemoryRouter(
      [
        { path: '/transfers/new', element: <TransferNew /> },
        { path: '/transfers/:id', element: <p>detail screen</p> },
        { path: '/transfers', element: <p>transfers list</p> },
      ],
      { initialEntries: ['/transfers/new'] },
    );
    render(<AuthProvider><RouterProvider router={router} /></AuthProvider>);
    return mock;
  }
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
    // Picking an item leads to its quantity, where a key still held down sends nothing; what is available is said.
    expect(screen.getByLabelText('Quantity')).toHaveFocus();
    expect(fireEvent.keyDown(screen.getByLabelText('Quantity'), { key: 'Enter', repeat: true })).toBe(false);
    const available = await screen.findByText((_c, el) => el?.tagName === 'P' && el.textContent === `Available: ${qu('25', 'bag')}`);
    expect(available.parentElement).toHaveAttribute('aria-live', 'polite');
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '5' } });
    await u.click(screen.getByRole('button', { name: 'Dispatch' }));
    await screen.findByText('detail screen');
    expect(bodyOf(posts(mock)[0])).toMatchObject({ fromProjectId: P1, toProjectId: P2, lines: [{ itemId: I1, qty: '5' }] });
  });

  it('Enter in a quantity goes on to Add item or the next line, never sends, and an added line takes the focus', async () => {
    const u = userEvent.setup();
    const mock = open('STOREKEEPER', { '/transfers': reply(201, { id: 'new-id' }) });
    await u.selectOptions(await screen.findByLabelText('To project'), await screen.findByRole('option', { name: 'Karen' }));
    await pickCement(u);
    await u.keyboard('5{Enter}');
    expect(screen.getByRole('button', { name: 'Add item' })).toHaveFocus();
    await u.keyboard('{Enter}');
    const search = screen.getByRole('combobox', { name: 'Find an item' });
    expect(search).toHaveFocus();
    await u.click(screen.getAllByLabelText('Quantity')[0]!);
    await u.keyboard('{Enter}');
    expect(search).toHaveFocus();
    expect(posts(mock)).toHaveLength(0);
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

  it('nothing on the form can be changed while it is sent; when the send fails, it comes back as it was (D-246)', async () => {
    const u = userEvent.setup();
    const answer = deferred<ReturnType<typeof reply>>();
    const mock = open('STORES_MANAGER', { '/transfers': () => answer.promise });
    await u.selectOptions(await screen.findByLabelText('From project'), P1);
    await within(screen.getByLabelText('To project')).findByRole('option', { name: 'Kilimani' });
    await u.selectOptions(screen.getByLabelText('To project'), P2);
    await pickCement(u);
    const qty = screen.getByLabelText('Quantity');
    fireEvent.change(qty, { target: { value: '5' } });
    const send = screen.getByRole('button', { name: 'Dispatch' });
    await u.click(send);
    await waitFor(() => expect(posts(mock)).toHaveLength(1));
    const off = [qty, ...['From project', 'To project', 'Date', 'Document number (optional)', 'Note (optional)'].map((name) => screen.getByLabelText(name)), screen.getByRole('button', { name: 'Add item' })];
    for (const control of off) expect(control).toBeDisabled();
    act(() => (document.activeElement as HTMLElement).blur());
    await act(async () => answer.resolve(reply(500, { code: 'INTERNAL' })));
    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
    for (const control of off) expect(control).toBeEnabled();
    expect(qty).toHaveValue('5');
    expect(send).toHaveFocus();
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
    // Beside the lines, and again in the summary.
    expect(await screen.findAllByText('Each item may appear only once.')).toHaveLength(2);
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

describe('TransferNew required marks, blur validation and the error summary (M22 Task 3)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  const SUBMIT = { name: 'Dispatch' };

  it('marks source, destination and date as required', async () => {
    open('STORES_MANAGER');
    await screen.findByLabelText('From project');
    for (const name of ['From project', 'To project', 'Date', 'Quantity']) {
      expect(screen.getByLabelText(name)).toHaveAttribute('aria-required', 'true');
    }
    for (const name of ['Document number (optional)', 'Note (optional)']) {
      expect(screen.getByLabelText(name)).not.toHaveAttribute('aria-required');
    }
  });

  it('links the source and destination errors to their selects', async () => {
    const u = userEvent.setup();
    open('STORES_MANAGER');
    await screen.findByLabelText('From project');
    await u.click(screen.getByRole('button', SUBMIT));
    const to = await screen.findByLabelText('To project');
    await waitFor(() => expect(to).toHaveAttribute('aria-invalid', 'true'));
    expect(to.getAttribute('aria-describedby')).toContain('transfer-to-error');
    expect(to).toHaveAccessibleDescription('Choose a different destination project.');
    const from = screen.getByLabelText('From project');
    expect(from.getAttribute('aria-describedby')).toContain('transfer-from-error');
    expect(from).toHaveAccessibleDescription('Choose the source project.');
  });

  it('validates the date on blur, and says nothing for an untouched field', async () => {
    const u = userEvent.setup();
    open('STOREKEEPER');
    const date = await screen.findByLabelText('Date');
    // Tabbing through untouched fields shows nothing.
    await u.click(date);
    await u.tab();
    expect(date).not.toHaveAttribute('aria-invalid');
    await u.click(date);
    fireEvent.change(date, { target: { value: '2099-01-01' } });
    expect(date).not.toHaveAttribute('aria-invalid');
    await u.tab();
    await waitFor(() => expect(date).toHaveAttribute('aria-invalid', 'true'));
    expect(date).toHaveAccessibleDescription('Choose a date that is not in the future.');
    // No summary from a blur.
    expect(screen.queryByRole('heading', { name: /Fix \d+ problem/ })).not.toBeInTheDocument();
  });

  it('an error goes at the keystroke that fixes it, and a blur toward the submit button adds none (the click must not be lost to a layout shift)', async () => {
    const u = userEvent.setup();
    open('STOREKEEPER');
    const date = await screen.findByLabelText('Date');
    const today = (date as HTMLInputElement).value;
    await u.click(date);
    fireEvent.change(date, { target: { value: '2099-01-01' } });
    await u.tab();
    await waitFor(() => expect(date).toHaveAttribute('aria-invalid', 'true'));
    fireEvent.change(date, { target: { value: today } });
    await waitFor(() => expect(date).not.toHaveAttribute('aria-invalid'));
    fireEvent.change(date, { target: { value: '2099-01-01' } });
    fireEvent.focusOut(date, { relatedTarget: screen.getByRole('button', SUBMIT) });
    expect(date).not.toHaveAttribute('aria-invalid');
    // Control: the same blur anywhere else shows it.
    fireEvent.focusOut(date, { relatedTarget: null });
    await waitFor(() => expect(date).toHaveAttribute('aria-invalid', 'true'));
  });

  it('a failed submit shows a summary linking fields and line quantities', async () => {
    const u = userEvent.setup();
    const mock = open('STOREKEEPER');
    const to = await screen.findByLabelText('To project');
    await screen.findByRole('option', { name: 'Karen' });
    await u.selectOptions(to, P2);
    await pickCement(u);
    await u.click(screen.getByRole('button', SUBMIT));

    const heading = await screen.findByRole('heading', { name: 'Fix 1 problem before saving' });
    const summary = heading.parentElement!;
    await waitFor(() => expect(summary).toHaveFocus());
    const links = within(summary).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['Enter a number above zero and below 1,000,000,000, with at most 3 decimals. Use a point, as in 1.5.']);
    expect(posts(mock)).toHaveLength(0);
    // The link lands on that line's quantity input.
    await u.click(links[0]!);
    expect(screen.getByLabelText('Quantity')).toHaveFocus();
    expect(links[0]).toHaveAttribute('href', `#${screen.getByLabelText('Quantity').id}`);
  });

  it('the summary lists the destination and an item still to choose', async () => {
    const u = userEvent.setup();
    open('STOREKEEPER');
    await screen.findByRole('option', { name: 'Karen' });
    await u.click(screen.getByRole('button', SUBMIT));
    const heading = await screen.findByRole('heading', { name: 'Fix 3 problems before saving' });
    expect(within(heading.parentElement!).getAllByRole('link').map((l) => l.textContent)).toEqual([
      'Choose a different destination project.',
      'Choose an item.',
      'Enter a number above zero and below 1,000,000,000, with at most 3 decimals. Use a point, as in 1.5.',
    ]);
  });
});

describe('TransferNew parallel reads and per-line ids (M23 Task 14)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  const destinationsPath = `/transfers/destinations?fromProjectId=${P1}`;

  it("a storekeeper's destinations are asked for before the project list answers", async () => {
    const held = deferred<ReturnType<typeof reply>>();
    const mock = open('STOREKEEPER', { '/projects': () => held.promise });
    await waitFor(() => expect(callsTo(mock, destinationsPath)).toHaveLength(1));
    // The list is still held: the form is not shown, yet the destinations are already on their way.
    expect(screen.queryByLabelText('To project')).not.toBeInTheDocument();
    held.resolve(reply(200, { projects: [project(P1, 'Westlands')] }));
    await waitFor(() => expect(optionsOf(screen.getByLabelText('To project'))).toEqual(['Choose the destination project', 'Karen', 'Kilimani']));
  });

  it('asks for the destinations once', async () => {
    const mock = open('STOREKEEPER');
    await screen.findByRole('option', { name: 'Karen' });
    expect(callsTo(mock, destinationsPath)).toHaveLength(1);
  });

  it('a stores manager still waits for the source', async () => {
    const u = userEvent.setup();
    const mock = open('STORES_MANAGER');
    await u.selectOptions(await screen.findByLabelText('From project'), P2);
    await waitFor(() => expect(optionsOf(screen.getByLabelText('To project'))).toEqual(['Choose the destination project', 'Westlands', 'Kilimani']));
    expect(callsTo(mock, destinationsPath)).toHaveLength(0);
    expect(callsTo(mock, `/transfers/destinations?fromProjectId=${P2}`)).toHaveLength(1);
  });

  it("two lines' item errors link to their own pickers", async () => {
    const u = userEvent.setup();
    open('STOREKEEPER');
    await screen.findByRole('option', { name: 'Karen' });
    await pickCement(u);
    await u.click(screen.getByRole('button', { name: 'Add item' }));
    // Back to two empty lines: line 1 gives its item up again.
    await u.click(screen.getByRole('button', { name: 'Change item' }));
    await u.click(screen.getByRole('button', { name: 'Dispatch' }));
    const heading = await screen.findByRole('heading', { name: /Fix \d+ problems? before saving/ });
    const itemLinks = within(heading.parentElement!).getAllByRole('link', { name: 'Choose an item.' });
    expect(itemLinks).toHaveLength(2);
    const [first, second] = itemLinks.map((l) => l.getAttribute('href')!.slice(1));
    expect(first).not.toBe(second);
    await u.click(itemLinks[1]!);
    expect(document.getElementById(second!)).toHaveFocus();
    await u.click(itemLinks[0]!);
    expect(document.getElementById(first!)).toHaveFocus();
  });

  it('no two inputs share an id', async () => {
    const u = userEvent.setup();
    open('STOREKEEPER');
    await screen.findByRole('option', { name: 'Karen' });
    await pickCement(u);
    await u.click(screen.getByRole('button', { name: 'Add item' }));
    await u.click(screen.getByRole('button', { name: 'Change item' }));
    expect(document.querySelectorAll('#movement-item')).toHaveLength(0);
    const ids = screen.getAllByRole('combobox', { name: 'Find an item' }).map((c) => c.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    const all = Array.from(document.querySelectorAll('[id]')).map((el) => el.id);
    expect(new Set(all).size).toBe(all.length);
  });

  it('a failed project list with a failed prefetch raises no unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const record = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', record);
    try {
      const failure = reply(500, { code: 'INTERNAL' });
      open('STOREKEEPER', { '/projects': failure, [destinationsPath]: failure });
      // The list's failure is shown; the destinations read failed alongside it.
      await screen.findByRole('button', { name: 'Retry' });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', record);
    }
  });

  it("a storekeeper's missing source is listed without a link", async () => {
    const u = userEvent.setup();
    // A storekeeper with no home project has no source to show.
    const mock = stubApi({
      '/auth/refresh': reply(200, {
        accessToken: 't',
        user: { id: 'u', name: 'Saif', role: 'STOREKEEPER', locale: 'en', homeProjectId: null },
        company: { id: 'c', name: 'Co', defaultLocale: 'en', timezone: COMPANY_ZONE },
      }),
      '/projects': reply(200, { projects: [project(P1, 'Westlands')] }),
      '/me': reply(200, { company: { backdateLimitDays: 7 } }),
    });
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/transfers/new']}>
          <Routes><Route path="/transfers/new" element={<TransferNew />} /></Routes>
        </MemoryRouter>
      </AuthProvider>,
    );
    await u.click(await screen.findByRole('button', { name: 'Dispatch' }));
    const heading = await screen.findByRole('heading', { name: /Fix \d+ problems? before saving/ });
    const list = heading.parentElement!;
    const source = within(list).getByText('Choose the source project.');
    expect(source.closest('a')).toBeNull();
    expect(callsTo(mock, '/transfers/destinations')).toHaveLength(0);
  });

  it("no complete line links to the first line's item, never the disabled add button", async () => {
    const u = userEvent.setup();
    open('STOREKEEPER');
    await screen.findByRole('option', { name: 'Karen' });
    await u.click(screen.getByRole('button', { name: 'Dispatch' }));
    const heading = await screen.findByRole('heading', { name: /Fix \d+ problems? before saving/ });
    const hrefs = within(heading.parentElement!).getAllByRole('link').map((l) => l.getAttribute('href'));
    expect(hrefs).not.toContain('#transfer-add-line');
    const picker = screen.getByRole('combobox', { name: 'Find an item' });
    expect(hrefs).toContain(`#${picker.id}`);
    expect(picker.id).toMatch(/^transfer-item-\d+$/);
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

describe('TransferNew unsaved changes (M22 Task 5)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('asks before leaving with unsaved input', async () => {
    const u = userEvent.setup();
    open('STOREKEEPER', {}, true);
    await screen.findByRole('option', { name: 'Karen' });
    await u.click(screen.getByRole('link', { name: 'All transfers' }));
    // Control: untouched, the back link just goes.
    expect(await screen.findByText('transfers list')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    cleanup();

    open('STOREKEEPER', {}, true);
    await screen.findByRole('option', { name: 'Karen' });
    await u.selectOptions(await screen.findByLabelText('To project'), P2);
    await u.click(screen.getByRole('link', { name: 'All transfers' }));
    expect(await screen.findByRole('dialog', { name: 'Leave this page?' })).toBeInTheDocument();
    expect(screen.queryByText('transfers list')).not.toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Leave without saving' }));
    expect(await screen.findByText('transfers list')).toBeInTheDocument();
  });

  it('saves and moves on without asking', async () => {
    const u = userEvent.setup();
    open('STOREKEEPER', { '/transfers': reply(201, { id: 'new-id' }) }, true);
    const to = await screen.findByLabelText('To project');
    await screen.findByRole('option', { name: 'Karen' });
    await u.selectOptions(to, P2);
    await pickCement(u);
    fireEvent.change(screen.getByLabelText('Quantity'), { target: { value: '5' } });
    await u.click(screen.getByRole('button', { name: 'Dispatch' }));
    expect(await screen.findByText('detail screen')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
