import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { initI18n, setLocale } from '../i18n';
import { AuthProvider } from '../auth/AuthProvider';
import { callsTo, callsToPath, reply, stubApi } from '../test/stubApi';
import * as HomeProject from '../components/shell/HomeProject';
import { Catalog } from './Catalog';

const CAT = '33333333-3333-4333-8333-333333333333';

const item = (id: string, code: string, over: Record<string, unknown> = {}) => ({
  id, code, nameEn: null, nameAr: null, categoryId: CAT, unit: 'bag', minQty: null, tracksExpiry: false,
  dimensions: null, pcsPerBox: null, m2PerBox: null, imageUrl: null, notes: null, customFields: null,
  active: true, createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', ...over,
});

const page = (items: unknown[], nextCursor: string | null = null) => reply(200, { items, nextCursor });

const sessionAs = (role: string) =>
  reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: null },
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
  });

const stockReport = (rows: Record<string, unknown>[]) => reply(200, {
  id: 'STOCK_ON_HAND', title: 'Stock on hand', filters: { from: null, to: null, projectId: null, projectName: null },
  generatedAt: '2026-11-20T09:00:00.000Z', locale: 'en', columns: [], rows, provisional: false,
});
/**
 * The rows `ReportsService.stockOnHand` really sends: `itemCells` plus the figures, and no `rowKind` (only the grouped
 * reports set it). Consolidated (a company-wide role) carries `inTransitQty`; scoped carries `minQty` and `belowMin`.
 */
const stockRow = (itemId: string, code: string, qty: string, inTransitQty = '0') => ({
  itemId, code, name: code, nameEn: code, nameAr: null, unit: 'bag', qty, avgCost: '10', value: '10', inTransitQty,
});
const scopedStockRow = (itemId: string, code: string, qty: string) => ({
  itemId, code, name: code, nameEn: code, nameAr: null, unit: 'bag', qty, avgCost: '10', value: '10', minQty: null, belowMin: null,
});
const minAlert = (itemId: string, projectId: string) => ({ type: 'MIN_QTY', projectId, projectName: 'P', itemId });

function open(role: string, handlers: Parameters<typeof stubApi>[0], homeProjectId: string | null = null) {
  const session = sessionAs(role);
  const mock = stubApi({
    '/auth/refresh': homeProjectId ? { ...session, json: async () => ({ ...(await session.json() as object), user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId } }) } : session,
    '/catalog/categories': reply(200, []),
    '/reports/STOCK_ON_HAND': stockReport([]),
    '/alerts': reply(200, { alerts: [], counts: {} }),
    ...handlers,
  });
  render(
    <AuthProvider>
      <MemoryRouter><Catalog /></MemoryRouter>
    </AuthProvider>,
  );
  return mock;
}

/** Cement has both names, Rebar only English, Sand only Arabic: every fallback case. */
const MIXED = page([
  item('i1', 'CEM-01', { nameEn: 'Cement', nameAr: 'أسمنت' }),
  item('i2', 'REB-12', { nameEn: 'Rebar' }),
  item('i3', 'SND-01', { nameAr: 'رمل' }),
]);

describe('Catalog', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  describe('filters (D-237)', () => {
    it('asks the server by category and by what to show, keeps both, and a chip takes one away', async () => {
      const mock = open('STORES_MANAGER', { '/catalog/items': MIXED, '/catalog/categories': reply(200, [{ id: CAT, nameEn: 'Binders', nameAr: null }]) });
      const u = userEvent.setup();
      await screen.findByText('CEM-01');
      await u.selectOptions(screen.getByLabelText('Show'), 'Below minimum');
      await u.selectOptions(screen.getByLabelText('Category'), 'Binders');
      const last = () => String(callsToPath(mock, '/catalog/items').at(-1)![0]);
      await waitFor(() => expect(last()).toContain(`categoryId=${CAT}`));
      expect(last()).toContain('belowMin=true');
      expect(last()).not.toContain('active=');
      expect(Object.values({ ...localStorage }).join()).toContain('"show":"low"');

      await u.click(screen.getByRole('button', { name: /Remove filter Show/ }));
      await waitFor(() => expect(last()).not.toContain('belowMin'));
      await u.selectOptions(screen.getByLabelText('Show'), 'Inactive only');
      await waitFor(() => expect(last()).toContain('active=false'));
    });

    it('a filter that finds nothing says so, instead of calling the catalog empty', async () => {
      open('STORES_MANAGER', { '/catalog/items?active=true': page([]), '/catalog/items': MIXED });
      const u = userEvent.setup();
      await screen.findByText('CEM-01');
      await u.selectOptions(screen.getByLabelText('Show'), 'Active only');
      expect(await screen.findByTestId('empty-state')).toHaveTextContent('Remove a filter to see more items.');
    });
  });

  describe('empty catalog (checklist 01: says what to do next)', () => {
    it('offers a stores manager Add item', async () => {
      open('STORES_MANAGER', { '/catalog/items': page([]) });
      const empty = await screen.findByTestId('empty-state');
      expect(empty).toHaveTextContent('No items yet.');
      expect(empty).toHaveTextContent('Add your first item to start recording stock.');
      expect(within(empty).getByRole('link', { name: 'Add item' })).toHaveAttribute('href', '/items/new');
    });

    it.each(['STOREKEEPER', 'ACCOUNTANT', 'MANAGEMENT'])('tells %s who adds items, with no action', async (role) => {
      open(role, { '/catalog/items': page([]) });
      const empty = await screen.findByTestId('empty-state');
      expect(empty).toHaveTextContent('Your stores manager adds items to the catalog.');
      expect(within(empty).queryByRole('link')).not.toBeInTheDocument();
    });
  });

  it('has one page heading', async () => {
    open('STORES_MANAGER', { '/catalog/items': MIXED });
    await screen.findByRole('link', { name: 'Item card for CEM-01' });
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('shows a loading status until the first page arrives', async () => {
    let arrive: () => void = () => undefined;
    const mock = open('STORES_MANAGER', { '/catalog/items': () => new Promise((resolve) => { arrive = () => resolve(MIXED); }) });
    // Once the page is asked for (only then is there a request to answer).
    await waitFor(() => expect(callsTo(mock, '/catalog/items')).toHaveLength(1));
    expect(screen.getByRole('status')).toHaveTextContent(/^Loading$/);
    expect(screen.getByRole('main')).toHaveAttribute('aria-busy', 'true');
    arrive();
    await screen.findByRole('link', { name: 'Item card for CEM-01' });
    expect(screen.queryByText('Loading')).toBeNull();
    expect(screen.getByRole('main')).not.toHaveAttribute('aria-busy');
  });

  it('a failed first page ends the loading status', async () => {
    open('STORES_MANAGER', { '/catalog/items': reply(500, { code: 'INTERNAL' }) });
    await screen.findByRole('alert');
    expect(screen.queryByText('Loading')).toBeNull();
    expect(screen.getByRole('main')).not.toHaveAttribute('aria-busy');
  });

  it.each(['STOREKEEPER', 'ACCOUNTANT', 'STORES_MANAGER'])('links every item to its card for %s', async (role) => {
    // Reading a ledger is open to every role; the card screen decides what scope it may ask for.
    open(role, { '/catalog/items': MIXED });
    const link = await screen.findByRole('link', { name: 'Item card for CEM-01' });
    expect(link).toHaveAttribute('href', '/items/i1/card');
  });

  describe('item names', () => {
    it('shows nameAr in Arabic and falls back to nameEn when it is missing', async () => {
      await setLocale('ar');
      open('STORES_MANAGER', { '/catalog/items': MIXED });
      const list = await screen.findByRole('table', { name: 'الأصناف' });
      expect(within(list).getByText('أسمنت')).toBeInTheDocument();
      expect(within(list).queryByText('Cement')).not.toBeInTheDocument();
      // Rebar has no Arabic name: it must still be legible, not blank.
      expect(within(list).getByText('Rebar')).toBeInTheDocument();
      expect(within(list).getByText('رمل')).toBeInTheDocument();
    });

    it('shows nameEn in English and falls back to nameAr when it is missing', async () => {
      open('STORES_MANAGER', { '/catalog/items': MIXED });
      const list = await screen.findByRole('table', { name: 'Items' });
      expect(within(list).getByText('Cement')).toBeInTheDocument();
      expect(within(list).queryByText('أسمنت')).not.toBeInTheDocument();
      expect(within(list).getByText('Rebar')).toBeInTheDocument();
      // Sand has no English name: the Arabic one stands in rather than a blank row.
      expect(within(list).getByText('رمل')).toBeInTheDocument();
    });

    it('keeps the item code in Latin digits and letters in both languages', async () => {
      for (const locale of ['ar', 'en'] as const) {
        await setLocale(locale);
        stubApi({
          '/auth/refresh': sessionAs('STORES_MANAGER'),
          '/catalog/categories': reply(200, []),
          '/catalog/items': page([item('i1', 'CEM-0042_B', { nameAr: 'أسمنت', nameEn: 'Cement' })]),
        });
        const { unmount } = render(
          <AuthProvider><MemoryRouter><Catalog /></MemoryRouter></AuthProvider>,
        );
        const code = await screen.findByText('CEM-0042_B');
        // <bdi> keeps the Latin code from reordering the Arabic text around it.
        expect(code.tagName).toBe('BDI');
        expect(document.body.textContent).not.toMatch(/[٠-٩۰-۹]/);
        unmount();
      }
    });
  });

  describe('search', () => {
    it('searches by code, English name and Arabic name', async () => {
      const mock = open('STORES_MANAGER', {
        '/catalog/items': MIXED,
        '/catalog/items?q=SND_01': page([item('i3', 'SND_01', { nameAr: 'رمل' })]),
        '/catalog/items?q=Cement': page([item('i1', 'CEM-01', { nameEn: 'Cement' })]),
        [`/catalog/items?q=${encodeURIComponent('رمل')}`]: page([item('i3', 'SND-01', { nameAr: 'رمل' })]),
      });
      const u = userEvent.setup();
      const box = await screen.findByRole('searchbox', { name: 'Search items' });

      // A code with an underscore goes to the server as typed: escaping is the server's job.
      await u.type(box, 'SND_01');
      expect(await screen.findByText('SND_01')).toBeInTheDocument();
      expect(screen.queryByText('REB-12')).not.toBeInTheDocument();
      expect(callsTo(mock, '/catalog/items?q=SND_01')).toHaveLength(1);

      await u.clear(box);
      await u.type(box, 'Cement');
      expect(await screen.findByText('CEM-01')).toBeInTheDocument();
      expect(screen.queryByText('SND_01')).not.toBeInTheDocument();

      await u.clear(box);
      await u.type(box, 'رمل');
      expect(await screen.findByText('SND-01')).toBeInTheDocument();
      expect(screen.queryByText('CEM-01')).not.toBeInTheDocument();
    });

    it('shows the results of the latest search when an earlier one answers last', async () => {
      // On a slow connection the answer to "a" can arrive after the answer to "ab". It must not win.
      let releaseSlow: () => void = () => undefined;
      const slow = new Promise<void>((resolve) => { releaseSlow = resolve; });
      const answers: Record<string, () => Promise<unknown>> = {
        '/auth/refresh': async () => sessionAs('STORES_MANAGER'),
        '/catalog/categories': async () => reply(200, []),
        '/catalog/items': async () => page([item('i0', 'ALL-01', { nameEn: 'Everything' })]),
        '/catalog/items?q=a': async () => { await slow; return page([item('i1', 'STALE-A', { nameEn: 'Stale' })]); },
        '/catalog/items?q=ab': async () => page([item('i2', 'FRESH-AB', { nameEn: 'Fresh' })]),
      };
      const seen: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        const path = Object.keys(answers).find((p) => String(url).endsWith(p));
        if (!path) throw new Error(`unexpected request to ${String(url)}`);
        seen.push(path);
        return answers[path]!();
      }));
      render(<AuthProvider><MemoryRouter><Catalog /></MemoryRouter></AuthProvider>);

      const u = userEvent.setup();
      const box = await screen.findByRole('searchbox', { name: 'Search items' });
      await screen.findByText('ALL-01');
      await u.type(box, 'a');
      await vi.waitFor(() => expect(seen).toContain('/catalog/items?q=a'));
      await u.type(box, 'b');
      expect(await screen.findByText('FRESH-AB')).toBeInTheDocument();

      releaseSlow();
      await vi.waitFor(() => expect(seen.filter((p) => p === '/catalog/items?q=a')).toHaveLength(1));
      // Let the late answer land, then check it was ignored.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(screen.queryByText('STALE-A')).not.toBeInTheDocument();
      expect(screen.getByText('FRESH-AB')).toBeInTheDocument();
    });

    it('says so when nothing matches, rather than showing an empty page', async () => {
      open('STORES_MANAGER', {
        '/catalog/items': MIXED,
        '/catalog/items?q=zzz': page([]),
      });
      await screen.findByText('CEM-01');
      await userEvent.setup().type(screen.getByRole('searchbox', { name: 'Search items' }), 'zzz');
      expect(await screen.findByText('No items match your search.')).toBeInTheDocument();
    });

    it('loads the next page with the cursor the server gave', async () => {
      const mock = open('STORES_MANAGER', {
        '/catalog/items': page([item('i1', 'AAA-01', { nameEn: 'First' })], 'cur1'),
        '/catalog/items?cursor=cur1': page([item('i2', 'BBB-01', { nameEn: 'Second' })]),
      });
      const u = userEvent.setup();
      await screen.findByText('AAA-01');
      await u.click(screen.getByRole('button', { name: 'Load more' }));
      expect(await screen.findByText('BBB-01')).toBeInTheDocument();
      expect(screen.getByText('AAA-01')).toBeInTheDocument();
      expect(callsTo(mock, '/catalog/items?cursor=cur1')).toHaveLength(1);
      // The last page ends the list.
      expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    });
  });

  it('shows the categories on the catalog screen, so a new company can add its first one', async () => {
    open('STORES_MANAGER', {
      '/catalog/items': page([]),
      '/catalog/categories': reply(200, [{ id: 'c1', nameEn: 'Cement', nameAr: null }]),
    });
    expect(await screen.findByRole('heading', { name: 'Categories', level: 2 })).toBeInTheDocument();
    // In the panel, and as a choice of the filter above the list (D-237).
    expect(await screen.findAllByText('Cement')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Add category' })).toBeInTheDocument();
  });

  describe('who can edit', () => {
    it('hides catalog editing from a STOREKEEPER', async () => {
      open('STOREKEEPER', { '/catalog/items': MIXED });
      // They still read the catalog (the movement picker needs it)...
      expect(await screen.findByText('CEM-01')).toBeInTheDocument();
      // ...but are offered no way to change it.
      expect(screen.queryByRole('link', { name: 'Add item' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^Edit(?! requests)/ })).not.toBeInTheDocument();
    });

    it('hides it from MANAGEMENT too: only the stores manager controls the codes', async () => {
      open('MANAGEMENT', { '/catalog/items': MIXED });
      expect(await screen.findByText('CEM-01')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Add item' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /^Edit(?! requests)/ })).not.toBeInTheDocument();
    });

    it('offers a STORES_MANAGER the add and edit links (the control for the two above)', async () => {
      open('STORES_MANAGER', { '/catalog/items': MIXED });
      await screen.findByText('CEM-01');
      expect(screen.getByRole('link', { name: 'Add item' })).toHaveAttribute('href', '/items/new');
      expect(screen.getByRole('link', { name: 'Edit CEM-01' })).toHaveAttribute('href', '/items/i1/edit');
    });
  });

  describe('stock on hand (M21 task 3)', () => {
    it('joins quantities by item id with the unit, and shows 0 for a road-only item and for one with no stock row', async () => {
      open('MANAGEMENT', {
        '/catalog/items': MIXED,
        '/reports/STOCK_ON_HAND': stockReport([
          stockRow('i1', 'CEM-01', '1234.5'),
          // Road-only (consolidated): nothing held, 40 in transit.
          stockRow('i2', 'REB-12', '0', '40'),
          // A row with no item id is never an item's figure (SND-01 has no stock row and must read 0, not 999).
          { itemId: null, code: null, name: 'Total', nameEn: null, nameAr: null, unit: null, qty: '999', value: '999' },
        ]),
      });
      const list = await screen.findByRole('table', { name: 'Items' });
      await waitFor(() => expect(within(list).getAllByRole('row').slice(1)[0]).toHaveTextContent('1,234.5'));
      const rows = within(list).getAllByRole('row').slice(1);
      expect(rows[0]).toHaveTextContent('bag');
      expect(rows[1]).toHaveTextContent('0');
      expect(rows[1]).not.toHaveTextContent('not available');
      expect(rows[2]).toHaveTextContent('0');
      expect(rows[2]).not.toHaveTextContent('999');
      expect(screen.getByRole('columnheader', { name: 'On hand, all projects' })).toBeInTheDocument();
      expect(screen.queryByText('Stock figures are not available right now.')).toBeNull();
    });

    it('shows a dash with "not available" while stock loads, and the list does not wait', async () => {
      open('MANAGEMENT', { '/catalog/items': MIXED, '/reports/STOCK_ON_HAND': () => new Promise(() => undefined) });
      const list = await screen.findByRole('table', { name: 'Items' });
      // The words name the quantity: below sm the column header is hidden, so the cell must stand alone.
      expect(within(list).getAllByRole('row').slice(1)[0]).toHaveTextContent('quantity not available');
      expect(within(list).getAllByRole('row').slice(1)[0]).not.toHaveTextContent(/: 0/);
    });

    it('a failed report shows dashes and one muted note, never 0', async () => {
      open('MANAGEMENT', { '/catalog/items': MIXED, '/reports/STOCK_ON_HAND': reply(500, { code: 'INTERNAL' }) });
      expect(await screen.findByText('Stock figures are not available right now.')).toBeInTheDocument();
      const rows = within(await screen.findByRole('table', { name: 'Items' })).getAllByRole('row').slice(1);
      for (const row of rows) { expect(row).toHaveTextContent('not available'); expect(row).not.toHaveTextContent(/\d\s*bag/); }
    });

    it('a failed alerts read keeps the quantities and only drops the Low marks', async () => {
      open('MANAGEMENT', {
        '/catalog/items': MIXED,
        '/reports/STOCK_ON_HAND': stockReport([stockRow('i1', 'CEM-01', '2')]),
        '/alerts': reply(500, { code: 'INTERNAL' }),
      });
      const rows = within(await screen.findByRole('table', { name: 'Items' })).getAllByRole('row').slice(1);
      await waitFor(() => expect(rows[0]).toHaveTextContent('2'));
      expect(rows[0]).not.toHaveTextContent('not available');
      expect(rows[0]).not.toHaveTextContent('Low');
      expect(screen.queryByText('Stock figures are not available right now.')).toBeNull();
    });

    it('marks an item Low when a MIN_QTY alert names it, with the project count for company-wide roles', async () => {
      open('MANAGEMENT', {
        '/catalog/items': MIXED,
        '/reports/STOCK_ON_HAND': stockReport([stockRow('i1', 'CEM-01', '2')]),
        '/alerts': reply(200, { alerts: [minAlert('i1', 'p1'), minAlert('i1', 'p2'), minAlert('i1', 'p2'), { type: 'PRICE_PENDING', projectId: 'p1', projectName: 'P', itemId: 'i2' }], counts: {} }),
      });
      const rows = within(await screen.findByRole('table', { name: 'Items' })).getAllByRole('row').slice(1);
      await waitFor(() => expect(rows[0]).toHaveTextContent('Low'));
      expect(rows[0]).toHaveTextContent('below minimum in 2 projects');
      expect(rows[1]).not.toHaveTextContent('Low');
    });

    it('reads the stock report once per visit, not again for "load more"', async () => {
      const mock = open('MANAGEMENT', {
        '/catalog/items': page([item('i1', 'CEM-01')], 'c2'),
        '/catalog/items?cursor=c2': page([item('i2', 'REB-12')]),
      });
      await screen.findByRole('link', { name: 'Item card for CEM-01' });
      await userEvent.click(screen.getByRole('button', { name: 'Load more' }));
      await screen.findByRole('link', { name: 'Item card for REB-12' });
      expect(callsTo(mock, '/reports/STOCK_ON_HAND?only=quantities')).toHaveLength(1);
    });

    it('a scoped role sees its own project in the heading of the figure', async () => {
      const mock = open('STOREKEEPER', { '/catalog/items': MIXED, '/reports/STOCK_ON_HAND': stockReport([scopedStockRow('i1', 'CEM-01', '5')]) }, '44444444-4444-4444-8444-444444444444');
      const rows = within(await screen.findByRole('table', { name: 'Items' })).getAllByRole('row').slice(1);
      await waitFor(() => expect(rows[0]).toHaveTextContent('5'));
      expect(screen.getByRole('columnheader', { name: 'On hand, your project' })).toBeInTheDocument();
      // The API refuses a scoped role that names no project (reports.e2e-spec.ts "roles and scope").
      expect(callsTo(mock, '/reports/STOCK_ON_HAND?only=quantities&projectId=44444444-4444-4444-8444-444444444444')).toHaveLength(1);
    });

    it('a scoped role with a known home project sees its name in the column head', async () => {
      const pid = '44444444-4444-4444-8444-444444444444';
      open('STOREKEEPER', { '/catalog/items': MIXED, '/reports/STOCK_ON_HAND': stockReport([]) }, pid);
      vi.spyOn(HomeProject, 'useHomeProjectName').mockReturnValue('Westlands');
      expect(await screen.findByRole('columnheader', { name: 'On hand, Westlands' })).toBeInTheDocument();
    });

    it('renders in Arabic with Arabic copy', async () => {
      await setLocale('ar');
      open('MANAGEMENT', {
        '/catalog/items': MIXED,
        '/reports/STOCK_ON_HAND': stockReport([stockRow('i1', 'CEM-01', '3')]),
        '/alerts': reply(200, { alerts: [minAlert('i1', 'p1')], counts: {} }),
      });
      const rows = within(await screen.findByRole('table', { name: 'الأصناف' })).getAllByRole('row').slice(1);
      await waitFor(() => expect(rows[0]).toHaveTextContent('منخفض'));
      expect(screen.getByRole('columnheader', { name: 'الرصيد، كل المشاريع' })).toBeInTheDocument();
      expect(rows[0]).toHaveTextContent('أقل من الحد الأدنى في مشروع واحد');
    });
  });
});
