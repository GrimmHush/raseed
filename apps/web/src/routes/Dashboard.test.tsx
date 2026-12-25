import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { initI18n, setLocale } from '../i18n';
import { alertCountsOf } from '../test/alertFixtures';
import * as auth from '../auth/AuthProvider';
import { Dashboard } from './Dashboard';
import { resetAlertWatchStore } from '../components/AlertWatch';
import { qu, quN } from '../test/qtyUnit';
import { dayInZone } from '@raseed/shared';
import { presetRange } from '../components/ui/DateRangeFields';
import { AnnounceContext } from '../components/ui/LiveAnnouncer';

const session = {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'ar' as const, homeProjectId: null },
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'ar', timezone: 'Africa/Nairobi' },
};

const mover = (n: string, q: string, nameEn: string | null, nameAr: string | null) => ({ itemId: n, code: n, nameEn, nameAr, unit: 'bag', issuedQty: q });
const dashboard = {
  totalStockValue: '1234567.5',
  valueByProject: [{ projectId: 'p1', name: 'Site A', value: '1000.25' }, { projectId: 'p2', name: 'Site B', value: '5' }],
  topMovers: [mover('i1', '120', 'Cement', 'إسمنت'), mover('i2', '30', 'Sand', null)],
  bottomMovers: [mover('i3', '0', 'Nails', null)],
  openAlertsCount: 7,
  inTransitValue: '99.5',
  provisional: true,
};

describe('Dashboard', () => {
  let fetcher: ReturnType<typeof vi.fn<(path: string) => Promise<unknown>>>;
  const signIn = (role: string, locale: 'ar' | 'en' = 'ar') => {
    vi.mocked(auth.useAuth).mockReturnValue({
      session: { ...session, user: { ...session.user, role, locale } } as never, loading: false, restoring: false, offline: false, notice: null,
      signup: vi.fn(), login: vi.fn(), verifyMfa: vi.fn(), logout: vi.fn(), authedFetch: fetcher as never, updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
    });
  };
  beforeEach(async () => {
    localStorage.clear();
    resetAlertWatchStore();
    localStorage.setItem('raseed.locale', 'ar'); // written Arabic-first; the product default is English
    await initI18n();
    fetcher = vi.fn((path: string) => Promise.resolve(path === '/dashboard' ? dashboard : { alerts: [], counts: {} }));
    vi.spyOn(auth, 'useAuth').mockReturnValue({
      session, loading: false, restoring: false, offline: false, notice: null,
      signup: vi.fn(), login: vi.fn(), verifyMfa: vi.fn(), logout: vi.fn(), authedFetch: fetcher as never, updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
    });
  });
  // useCompanyCurrency reads the real provider, which the useAuth spy does not reach: pin the company's currency here.
  beforeEach(() => {
    vi.spyOn(auth, 'useCompanyCurrency').mockReturnValue('KES');
    vi.spyOn(auth, 'useCompanyTimeZone').mockReturnValue('Africa/Nairobi');
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([['STORES_MANAGER', 'Record movement', '/movements/new'], ['MANAGEMENT', 'Reports', '/reports']])('offers %s the next step beside the title: %s', async (role, name, href) => {
    await setLocale('en');
    signIn(role, 'en');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(within(await screen.findByRole('main')).getByRole('link', { name })).toHaveAttribute('href', href);
  });

  it('has one page heading', async () => {
    signIn('MANAGEMENT', 'en');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await screen.findByText('1,234,567.50');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  // M21 severity tiers: the tile counts every open alert, but is red, with an "N urgent" note, only when some are urgent.
  const alertRows = (type: string, n: number) => Array.from({ length: n }, () => ({ type, projectId: 'p1', projectName: 'Site A' }));
  it('marks open alerts as a danger tile, with the urgent count, only when some are urgent', async () => {
    await setLocale('en');
    signIn('MANAGEMENT', 'en');
    fetcher.mockImplementation((path: string) => Promise.resolve(path === '/dashboard'
      ? dashboard
      : alertCountsOf([...alertRows('MIN_QTY', 2), ...alertRows('PRICE_PENDING', 5)])));
    const view = render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const note = await screen.findByTestId('urgent-alerts');
    expect(note).toHaveTextContent('2 urgent');
    expect(note.firstElementChild!.className).toContain('text-danger-700');
    expect(within(screen.getByRole('main')).getByText('7').className).toContain('text-danger-700');
    view.unmount();
    resetAlertWatchStore();

    // Nothing urgent: the total still shows, but plain, with no urgent note.
    fetcher.mockImplementation((path: string) => Promise.resolve(path === '/dashboard' ? dashboard : alertCountsOf([...alertRows('EXPIRY_SOON', 1), ...alertRows('PRICE_PENDING', 6)])));
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await screen.findByText('1,234,567.50');
    // The nav count shows once the banner's read of the alerts has landed in the store.
    expect((await screen.findAllByTestId('alerts-count'))[0]).toHaveAttribute('data-urgent', 'false');
    expect(within(screen.getByRole('main')).getByText('7').className).not.toContain('text-danger-700');
    expect(screen.queryByTestId('urgent-alerts')).not.toBeInTheDocument();
  });

  it('while the alert tiers are unknown the tile is neither red nor says 0 urgent', async () => {
    await setLocale('en');
    signIn('MANAGEMENT', 'en');
    fetcher.mockImplementation((path: string) => (path === '/dashboard' ? Promise.resolve(dashboard) : Promise.reject(new Error('offline'))));
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect((await within(await screen.findByRole('main')).findByText('7')).className).not.toContain('text-danger-700');
    expect(screen.queryByTestId('urgent-alerts')).not.toBeInTheDocument();
  });

  it('Arabic: the urgent note in its plural form', async () => {
    signIn('MANAGEMENT', 'ar');
    fetcher.mockImplementation((path: string) => Promise.resolve(path === '/dashboard' ? dashboard : alertCountsOf(alertRows('EXPIRED', 2))));
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByTestId('urgent-alerts')).toHaveTextContent('اثنان عاجلان');
  });

  // Checklist 01: every number links to the report behind it. STOCK_VALUATION is the valuation report's id (Reports.tsx
  // reads `?report=`); IN_TRANSIT is the Transfers list's address for its DISPATCHED filter.
  it('every figure links to its report', async () => {
    await setLocale('en');
    signIn('MANAGEMENT', 'en');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await screen.findByText('1,234,567.50');
    const link = (name: RegExp) => within(screen.getByRole('main')).getByRole('link', { name });
    expect(link(/^Total stock value/)).toHaveAttribute('href', '/reports?report=STOCK_VALUATION');
    expect(link(/^In transit/)).toHaveAttribute('href', '/transfers?status=IN_TRANSIT');
    expect(link(/^Open alerts/)).toHaveAttribute('href', '/alerts');
    expect(link(/^Total stock value/)).toHaveTextContent('In 2 projects');
    expect(link(/^Open the stock value report/)).toHaveAttribute('href', '/reports?report=STOCK_VALUATION');
    expect(link(/^Site A/)).toHaveAttribute('href', '/reports?report=STOCK_VALUATION&projectId=p1');
    expect(link(/^Site B/)).toHaveAttribute('href', '/reports?report=STOCK_VALUATION&projectId=p2');
    expect(link(/^Open the movers report/)).toHaveAttribute('href', '/reports?report=MOVERS');
  });

  // M22 Task 11: the company currency label follows the figure (D-190: KES only; the label is a translation).
  it('shows the currency label on the stock value and in-transit tiles and on each project value', async () => {
    await setLocale('en');
    signIn('MANAGEMENT', 'en');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await screen.findByText('1,234,567.50');
    const main = within(screen.getByRole('main'));
    const link = (name: RegExp) => main.getByRole('link', { name });
    for (const name of [/^Total stock value/, /^In transit/, /^Site A/, /^Site B/]) {
      expect(within(link(name)).getByTestId('stat-unit')).toHaveTextContent('KES');
    }
    expect(within(link(/^Open alerts/)).queryByTestId('stat-unit')).toBeNull();
  });

  // Decoy: the label follows the company's currency, not a constant (D-190 allows only KES to be charged today).
  it('shows the label of the company currency, not a fixed one, in English and in Arabic', async () => {
    vi.spyOn(auth, 'useCompanyCurrency').mockReturnValue('USD');
    await setLocale('en');
    signIn('MANAGEMENT', 'en');
    const en = render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await screen.findByText('1,234,567.50');
    expect(screen.getAllByTestId('stat-unit').map((u) => u.textContent)).toEqual(['USD', 'USD', 'USD', 'USD']);
    en.unmount();
    resetAlertWatchStore();
    await setLocale('ar');
    signIn('MANAGEMENT', 'ar');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await screen.findByText('1,234,567.50');
    expect(screen.getAllByTestId('stat-unit').map((u) => u.textContent)).toEqual(['دولار', 'دولار', 'دولار', 'دولار']);
  });

  it('shows the currency label after the value in Arabic', async () => {
    signIn('MANAGEMENT', 'ar');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const value = await screen.findByText('1,234,567.50');
    const unit = within(value.parentElement!).getByTestId('stat-unit');
    expect(unit.tagName).toBe('BDI');
    expect(unit).toHaveTextContent('شلن');
    expect(value.compareDocumentPosition(unit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const projectUnit = within(screen.getByText('1,000.25').parentElement!).getByTestId('stat-unit');
    expect(projectUnit).toHaveTextContent('شلن');
  });

  // M18 Task 9 (D-173), narrowed in M21: the checklist sits below the tiles; the stores manager sees its own two steps.
  it('shows the stores manager its two steps from the answer, and not once both are done', async () => {
    await setLocale('en');
    signIn('STORES_MANAGER', 'en');
    const setup = { companySaved: false, projects: 2, users: 3, items: 2, firstReceipt: false, storekeeperMovements: 4 };
    fetcher.mockImplementation((path: string) => Promise.resolve(path === '/dashboard' ? { ...dashboard, setup } : { alerts: [], counts: {} }));
    const view = render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const card = await screen.findByTestId('setup-checklist');
    expect(card).toHaveTextContent('1 of 2 done');
    expect(card.querySelectorAll('[data-step]')).toHaveLength(2);
    view.unmount();
    // Management's steps (company, storekeepers) are still open, but they are not the stores manager's.
    const done = { ...setup, firstReceipt: true };
    fetcher.mockImplementation((path: string) => Promise.resolve(path === '/dashboard' ? { ...dashboard, setup: done } : { alerts: [], counts: {} }));
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await screen.findByText('1,234,567.50');
    expect(screen.queryByTestId('setup-checklist')).toBeNull();
  });

  it('puts the setup checklist after the figures and before the value by project', async () => {
    await setLocale('en');
    signIn('MANAGEMENT', 'en');
    const setup = { companySaved: false, projects: 2, users: 3, items: 2, firstReceipt: true, storekeeperMovements: 4 };
    fetcher.mockImplementation((path: string) => Promise.resolve(path === '/dashboard' ? { ...dashboard, setup } : { alerts: [], counts: {} }));
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const card = await screen.findByTestId('setup-checklist');
    expect(card).toHaveTextContent('4 of 6 done');
    const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(screen.getByText('Open alerts'), card)).toBe(true);
    expect(follows(screen.getByText('In transit'), card)).toBe(true);
    expect(follows(card, screen.getByRole('heading', { name: 'Value by project' }))).toBe(true);
  });

  it('greets the user by name in Arabic', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const greeting = (await screen.findByText('Saif', { selector: 'bdi' })).closest('p')!;
    expect(greeting).toHaveTextContent('مرحباً، Saif');
    // The Latin name is isolated so it cannot reorder the Arabic sentence around it.
    expect(greeting.querySelector('bdi')).toHaveTextContent('Saif');
  });

  it('shows the empty state rather than fake numbers, and never calls /dashboard, for a storekeeper', async () => {
    signIn('STOREKEEPER');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByText('لا توجد بيانات بعد')).toBeInTheDocument();
    expect(screen.getAllByText('—')).toHaveLength(3);
    expect(fetcher.mock.calls.map((c) => c[0])).not.toContain('/dashboard');
  });

  it('keeps an accountant on the empty state and never calls /dashboard (company-wide roles only)', async () => {
    signIn('ACCOUNTANT');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByText('لا توجد بيانات بعد')).toBeInTheDocument();
    expect(screen.getAllByText('—')).toHaveLength(3);
    expect(fetcher.mock.calls.map((c) => c[0])).not.toContain('/dashboard');
  });

  // M23 T9 (ruling 10): the movers' window is in the address; the answer says which window it used.
  describe('the movers window', () => {
    const windowed = { ...dashboard, moversFrom: '2026-12-01', moversTo: '2026-12-10' };
    const dashboardPaths = () => fetcher.mock.calls.map((c) => c[0]).filter((p) => p.startsWith('/dashboard'));
    const answerWith = (body: unknown) => fetcher.mockImplementation((path: string) => Promise.resolve(path.startsWith('/dashboard') ? body : { alerts: [], counts: {} }));
    // The caption holds each date in a <bdi>, so match the paragraph's whole text.
    const caption = (text: string) => screen.findAllByText((_, el) => el?.tagName === 'P' && el.textContent === text);
    const announce = vi.fn();
    beforeEach(() => announce.mockClear());
    const at = (search: string) => (
      <AnnounceContext.Provider value={announce}>
        <MemoryRouter initialEntries={[`/${search}`]}><Dashboard /></MemoryRouter>
      </AnnounceContext.Provider>
    );
    const INVALID_RANGE = 'Choose a valid period: both dates are needed and the start must not be after the end. Until then the lists show the default period.';

    // The answer echoes other days than were asked (12-01 to 12-10 for 12-02 to 12-09), so the caption and the link
    // can only be right by reading the echo, never the request (final review M-a).
    it('asks for the chosen window and labels the movers with the window the server answers', async () => {
      await setLocale('en');
      signIn('MANAGEMENT', 'en');
      answerWith(windowed);
      render(at('?from=2026-12-02&to=2026-12-09'));
      expect(await caption('Issued from 2026-12-01 to 2026-12-10')).toHaveLength(1);
      expect(dashboardPaths()).toEqual(['/dashboard?from=2026-12-02&to=2026-12-09']);
    });

    it('asks for nothing when the address names no window, so the server applies its own 30 days', async () => {
      await setLocale('en');
      signIn('MANAGEMENT', 'en');
      render(at(''));
      await screen.findByText('1,234,567.50');
      expect(dashboardPaths()).toEqual(['/dashboard']);
    });

    it('a date the reader cleared sends neither day, and the preset window shows', async () => {
      await setLocale('en');
      signIn('MANAGEMENT', 'en');
      render(at('?from=&to=2026-12-10'));
      await screen.findByText('1,234,567.50');
      expect(dashboardPaths()).toEqual(['/dashboard']);
      expect(screen.getByLabelText('From')).toHaveValue('');
      expect(screen.getByLabelText('To')).toHaveValue('2026-12-10');
      expect(screen.getByTestId('dashboard-invalid-range')).toHaveTextContent(INVALID_RANGE);
      // Said through the live region, once: a pre-filled status element is not reliably announced.
      expect(announce.mock.calls).toEqual([[INVALID_RANGE]]);
    });

    // Final review I3: a window the server would refuse (422) is never sent, so the "now" figures still show.
    it.each([
      ['a reversed window', '?from=2026-12-10&to=2026-12-01'],
      ['a garbled window', '?from=x&to=y'],
    ])('%s asks for the default and still shows the stock figures, with a note by the fields', async (_, search) => {
      await setLocale('en');
      signIn('MANAGEMENT', 'en');
      render(at(search));
      expect(await screen.findByText('1,234,567.50')).toBeInTheDocument();
      expect(dashboardPaths()).toEqual(['/dashboard']);
      expect(screen.getByTestId('dashboard-invalid-range')).toHaveTextContent(INVALID_RANGE);
      // Said through the live region, once: a pre-filled status element is not reliably announced.
      expect(announce.mock.calls).toEqual([[INVALID_RANGE]]);
    });

    it('a valid window shows no note', async () => {
      await setLocale('en');
      signIn('MANAGEMENT', 'en');
      answerWith(windowed);
      render(at('?from=2026-12-01&to=2026-12-10'));
      await caption('Issued from 2026-12-01 to 2026-12-10');
      expect(screen.queryByText(INVALID_RANGE)).not.toBeInTheDocument();
      expect(announce).not.toHaveBeenCalled();
    });

    // A link that names one day: the other field shows its default, and the request uses the same pair, so no note.
    it('a link with only the start asks with the default end its field shows', async () => {
      await setLocale('en');
      signIn('MANAGEMENT', 'en');
      answerWith(windowed);
      render(at('?from=2026-01-05'));
      await caption('Issued from 2026-12-01 to 2026-12-10');
      const to = screen.getByLabelText<HTMLInputElement>('To').value;
      expect(to).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(screen.getByLabelText('From')).toHaveValue('2026-01-05');
      expect(dashboardPaths()).toEqual([`/dashboard?from=2026-01-05&to=${to}`]);
      expect(screen.queryByText(INVALID_RANGE)).not.toBeInTheDocument();
      expect(announce).not.toHaveBeenCalled();
    });

    it('the movers report link carries the window the server answers', async () => {
      await setLocale('en');
      signIn('MANAGEMENT', 'en');
      answerWith(windowed);
      render(at('?from=2026-12-02&to=2026-12-09'));
      await caption('Issued from 2026-12-01 to 2026-12-10');
      for (const m of screen.getAllByRole('link', { name: 'Open the movers report' })) {
        expect(m).toHaveAttribute('href', '/reports?report=MOVERS&from=2026-12-01&to=2026-12-10');
      }
    });

    it('an older answer without the window keeps the 30-day caption and the plain link', async () => {
      await setLocale('en');
      signIn('MANAGEMENT', 'en');
      render(at(''));
      expect(await screen.findAllByText('Issued in the last 30 days')).toHaveLength(1);
      for (const m of screen.getAllByRole('link', { name: 'Open the movers report' })) expect(m).toHaveAttribute('href', '/reports?report=MOVERS');
    });

    it('a preset reads the dashboard again', async () => {
      await setLocale('en');
      signIn('MANAGEMENT', 'en');
      answerWith(dashboard);
      render(at(''));
      await screen.findByText('1,234,567.50');
      const last7 = presetRange('last7', dayInZone(new Date(), 'Africa/Nairobi'));
      fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'last7' } });
      await vi.waitFor(() => expect(dashboardPaths()).toEqual(['/dashboard', `/dashboard?from=${last7.from}&to=${last7.to}`]));
      // The two dates are out of the way until the reader wants their own (M33).
      expect(screen.queryByLabelText('From')).toBeNull();
      fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'custom' } });
      expect(screen.getByLabelText('From')).toHaveValue(last7.from);
      expect(screen.getByLabelText('To')).toHaveValue(last7.to);
      expect(dashboardPaths()).toHaveLength(2);
    });

    it('one card shows the most requested items, or the least at a press', async () => {
      await setLocale('en');
      signIn('MANAGEMENT', 'en');
      render(at(''));
      expect(await screen.findByRole('table', { name: 'Most requested items' })).toHaveTextContent('Cement');
      fireEvent.click(screen.getByRole('radio', { name: 'Least' }));
      expect(screen.getByRole('heading', { name: 'Least requested items (in stock)' })).toBeInTheDocument();
      expect(screen.getByRole('table')).toHaveTextContent('Nails');
      expect(screen.queryByText('Cement')).toBeNull();
    });
  });

  it('ignores an older /dashboard answer that arrives after a newer one (stale-response guard)', async () => {
    await setLocale('en');
    const pending: ((value: unknown) => void)[] = [];
    fetcher.mockImplementation((path: string) =>
      path === '/dashboard' ? new Promise((resolve) => pending.push(resolve)) : Promise.resolve({ alerts: [], counts: {} }),
    );
    signIn('MANAGEMENT', 'en');
    const view = render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    // Leaving the company-wide role and coming back starts a second load while the first is in flight.
    signIn('STOREKEEPER', 'en');
    view.rerender(<MemoryRouter><Dashboard /></MemoryRouter>);
    signIn('MANAGEMENT', 'en');
    view.rerender(<MemoryRouter><Dashboard /></MemoryRouter>);
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    await act(async () => { pending[1]!({ ...dashboard, totalStockValue: '222' }); });
    expect(await screen.findByText('222.00')).toBeInTheDocument();
    await act(async () => { pending[0]!({ ...dashboard, totalStockValue: '111' }); });
    expect(screen.getByText('222.00')).toBeInTheDocument();
    expect(screen.queryByText('111.00')).toBeNull();
  });

  it('shows the empty state to management while the company has no project yet (HANDOVER section 16, M0)', async () => {
    const empty = { totalStockValue: '0', valueByProject: [], topMovers: [], bottomMovers: [], openAlertsCount: 0, inTransitValue: '0', provisional: false };
    fetcher.mockImplementation((path: string) => Promise.resolve(path === '/dashboard' ? empty : { alerts: [], counts: {} }));
    signIn('MANAGEMENT');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'لا توجد بيانات بعد' })).toBeInTheDocument();
    // The tiles still carry the server's zeros; only the empty lists give way to the empty state.
    expect(screen.getAllByText('0.00')).toHaveLength(2);
    expect(screen.queryByText('القيمة حسب المشروع')).toBeNull();
    expect(screen.queryByText('الأصناف الأكثر طلباً')).toBeNull();
  });

  it.each(['MANAGEMENT', 'STORES_MANAGER'])('offers %s the import guide from the empty state', async (role) => {
    const empty = { totalStockValue: '0', valueByProject: [], topMovers: [], bottomMovers: [], openAlertsCount: 0, inTransitValue: '0', provisional: false };
    fetcher.mockImplementation((path: string) => Promise.resolve(path === '/dashboard' ? empty : { alerts: [], counts: {} }));
    signIn(role);
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByRole('link', { name: 'تنقل بياناتك من Excel؟ اقرأ دليل الاستيراد' })).toHaveAttribute('href', '/imports/guide');
  });

  it.each(['STOREKEEPER', 'ACCOUNTANT'])('does not offer %s the import guide, which they cannot open', async (role) => {
    signIn(role);
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByText('لا توجد بيانات بعد')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /دليل الاستيراد/ })).toBeNull();
  });

  it('renders in English after switching', async () => {
    await setLocale('en');
    signIn('STOREKEEPER', 'en');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Nothing to show yet')).toBeInTheDocument();
  });

  it('shows the company name in the header', async () => {
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByText('Nairobi Contractors Ltd')).toBeInTheDocument();
    expect(screen.getByText('Nairobi Contractors Ltd').tagName).toBe('BDI');
  });

  it('shows the server figures, a provisional badge and an alerts link', async () => {
    await setLocale('en');
    signIn('MANAGEMENT', 'en');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    expect(await screen.findByText('1,234,567.50')).toBeInTheDocument();
    expect(fetcher.mock.calls.map((c) => c[0])).toContain('/dashboard');
    expect(screen.getByText('99.50')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    // The note sits inside the stock-value and in-transit tiles, under the value, not beside them.
    const notes = screen.getAllByTestId('provisional-badge');
    expect(notes).toHaveLength(2);
    expect(notes[0]!.closest('a')).toHaveAttribute('href', expect.stringContaining('report=STOCK_VALUATION'));
    expect(notes[1]!.closest('a')).toHaveAttribute('href', '/transfers?status=IN_TRANSIT');
    expect(screen.getByText('Open alerts').closest('a')).toHaveAttribute('href', '/alerts');
  });

  it('has no provisional badge when not flagged', async () => {
    fetcher.mockImplementation((path: string) => Promise.resolve(path === '/dashboard' ? { ...dashboard, provisional: false } : { alerts: [], counts: {} }));
    signIn('STORES_MANAGER', 'en');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await screen.findByText('1,234,567.50');
    expect(screen.queryByTestId('provisional-badge')).toBeNull();
  });

  it('draws one bar per item and a table of the values, in the viewer language with fallback, Western digits', async () => {
    signIn('MANAGEMENT', 'ar');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    const bars = await screen.findAllByTestId('bar');
    expect(bars).toHaveLength(2);
    const table = screen.getByRole('table', { name: 'الأصناف الأكثر طلباً' });
    const cement = within(table).getByRole('rowheader', { name: 'إسمنت' }).closest('tr')!;
    expect(within(cement).getByRole('cell').textContent).toBe(qu('120', 'bag'));
    const sand = within(table).getByRole('rowheader', { name: 'Sand' }).closest('tr')!;
    expect(within(sand).getByRole('cell').textContent).toBe(qu('30', 'bag'));
    expect(document.body.textContent).not.toMatch(/[٠-٩]/);
  });

  it('starts bars at the inline start: left in English, right in Arabic', async () => {
    signIn('MANAGEMENT', 'en');
    const en = render(<MemoryRouter><Dashboard /></MemoryRouter>);
    let bars = await screen.findAllByTestId('bar');
    expect(bars[0]).toHaveAttribute('x', '0%');
    expect(bars[0]).toHaveAttribute('width', '100%');
    expect(bars[1]).toHaveAttribute('width', '25%');
    en.unmount();
    signIn('MANAGEMENT', 'ar');
    await setLocale('ar');
    render(<MemoryRouter><Dashboard /></MemoryRouter>);
    bars = await screen.findAllByTestId('bar');
    expect(bars[0]).toHaveAttribute('x', '0%');
    expect(bars[1]).toHaveAttribute('x', '75%');
    expect(within(bars[1]!.closest('tr')!).getByText(quN('30', 'bag'))).toBeInTheDocument();
  });
});
