import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type FormEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemSummary } from '../api/queries';
import { AuthProvider } from '../auth/AuthProvider';
import { initI18n, setLocale } from '../i18n';
import arMovements from '../locales/ar/movements.json';
import { resetLocalStore } from '../offline/session';
import { referenceData, seedReference, unreachable } from '../test/offlineFixtures';
import { callsTo, deferred, reply, stubApi, type Reply } from '../test/stubApi';
import { ItemPicker } from './ItemPicker';
import { recentItems } from './recentItems';
import { LiveAnnouncer } from './ui/LiveAnnouncer';

const item = (id: string, code: string, over: Partial<ItemSummary> = {}): ItemSummary => ({
  id, code, nameEn: null, nameAr: null, unit: 'bag', tracksExpiry: false, active: true, ...over,
});
const page = (items: ItemSummary[], nextCursor: string | null = null) => reply(200, { items, nextCursor });

const sessionFor = (locale: 'en' | 'ar' = 'en') => reply(200, {
  accessToken: 't',
  user: { id: 'u', name: 'Saif', role: 'STOREKEEPER', locale, homeProjectId: 'p1' },
  company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
});
const session = sessionFor();

const submitted = vi.fn();

function Harness({ projectId: initialProject, inputId, qty }: { projectId?: string; inputId?: string; qty?: string }) {
  const [picked, setPicked] = useState<ItemSummary | null>(null);
  const [projectId, setProjectId] = useState(initialProject);
  // Inside a form, as on every screen that uses it: Enter on the list must pick, never submit.
  const onSubmit = (event: FormEvent) => { event.preventDefault(); submitted(); };
  return (
    <form onSubmit={onSubmit}>
      <ItemPicker selected={picked} onSelect={setPicked} onClear={() => setPicked(null)} projectId={projectId} inputId={inputId} nextId={qty === undefined ? undefined : 'qty'} />
      {qty !== undefined && <><label>Quantity<input id="qty" defaultValue={qty} /></label><label>Supplier<input /></label></>}
      {/* The entry screen's project select, reduced to the one change these tests need. */}
      {projectId && <button type="button" onClick={() => setProjectId('p2')}>Switch project</button>}
    </form>
  );
}

function open(handlers: Parameters<typeof stubApi>[0], projectId?: string, inputId?: string, qty?: string) {
  const mock = stubApi({ '/auth/refresh': session, ...handlers });
  render(<LiveAnnouncer><AuthProvider><Harness projectId={projectId} inputId={inputId} qty={qty} /></AuthProvider></LiveAnnouncer>);
  return mock;
}

const three = page([
  item('i1', 'CEM-01', { nameEn: 'Cement' }),
  item('i2', 'CEM-02', { nameEn: 'White cement' }),
  item('i3', 'CEM-03', { nameEn: 'Rapid cement' }),
]);

const activeOption = (box: HTMLElement) => {
  const id = box.getAttribute('aria-activedescendant');
  return id ? document.getElementById(id) : null;
};

describe('ItemPicker', () => {
  beforeEach(async () => {
    localStorage.clear();
    submitted.mockReset();
    await resetLocalStore();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('takes the input id it is given', async () => {
    open({}, undefined, 'transfer-item-7');
    const box = await screen.findByRole('combobox', { name: 'Find an item' });
    expect(box).toHaveAttribute('id', 'transfer-item-7');
    expect(document.getElementById('movement-item')).toBeNull();
  });

  it('defaults to movement-item', async () => {
    open({});
    expect(await screen.findByRole('combobox', { name: 'Find an item' })).toHaveAttribute('id', 'movement-item');
  });

  it('searches code, English name and Arabic name through one query, with a code that holds an underscore sent literally', async () => {
    const mock = open({
      '/catalog/items?q=SND_01': page([item('i1', 'SND_01', { nameAr: 'رمل' })]),
    });
    const u = userEvent.setup();
    await u.type(await screen.findByRole('combobox', { name: 'Find an item' }), 'SND_01');
    const list = await screen.findByRole('listbox', { name: 'Matching items' });
    expect(within(list).getByText('SND_01')).toBeInTheDocument();
    // One request carrying the raw text: the server escapes % and _, so the client must not.
    expect(callsTo(mock, '/catalog/items?q=SND_01')).toHaveLength(1);
  });

  it('asks for nothing until something is typed, so 647 codes are not listed unprompted', async () => {
    const mock = open({ '/catalog/items': page([item('i0', 'ALL-01')]) });
    await screen.findByRole('combobox', { name: 'Find an item' });
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(callsTo(mock, '/catalog/items')).toHaveLength(0);
  });

  it('shows the answer to the latest search when an earlier one answers last', async () => {
    let releaseSlow: () => void = () => undefined;
    const slow = new Promise<void>((resolve) => { releaseSlow = resolve; });
    const answers: Record<string, () => Promise<unknown>> = {
      '/auth/refresh': async () => session,
      '/catalog/items?q=a': async () => { await slow; return page([item('i1', 'STALE-A')]); },
      '/catalog/items?q=ab': async () => page([item('i2', 'FRESH-AB')]),
    };
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const path = Object.keys(answers).find((p) => String(url).endsWith(p));
      if (!path) throw new Error(`unexpected request to ${String(url)}`);
      seen.push(path);
      return answers[path]!();
    }));
    render(<AuthProvider><Harness /></AuthProvider>);

    const u = userEvent.setup();
    const box = await screen.findByRole('combobox', { name: 'Find an item' });
    await u.type(box, 'a');
    await vi.waitFor(() => expect(seen).toContain('/catalog/items?q=a'));
    await u.type(box, 'b');
    expect(await screen.findByText('FRESH-AB')).toBeInTheDocument();
    releaseSlow();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText('STALE-A')).not.toBeInTheDocument();
    expect(screen.getByText('FRESH-AB')).toBeInTheDocument();
  });

  it('gives each result a touch target of at least 44px and shows the picked item with a way to change it', async () => {
    open({ '/catalog/items?q=ce': page([item('i1', 'CEM-01', { nameEn: 'Cement' })]) });
    const u = userEvent.setup();
    await u.type(await screen.findByRole('combobox', { name: 'Find an item' }), 'ce');
    const result = await screen.findByRole('option', { name: /CEM-01/ });
    expect(result.className).toContain('min-h-11');
    await u.click(result);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByText('Cement')).toBeInTheDocument();
    // The picked item's Change button takes the focus the unmounted box had, and gives it back.
    expect(screen.getByRole('button', { name: 'Change item' })).toHaveFocus();
    await u.click(screen.getByRole('button', { name: 'Change item' }));
    expect(screen.getByRole('combobox', { name: 'Find an item' })).toHaveFocus();
  });

  it.each([['the keyboard', true], ['a tap', false]])('where a quantity follows, a pick by %s leads to it, and what is typed replaces what it held', async (_name, byKey) => {
    open({ '/catalog/items?q=ce': three }, undefined, undefined, '12');
    const u = userEvent.setup();
    const box = await screen.findByRole('combobox', { name: 'Find an item' });
    // Not before something is picked.
    expect(screen.getByLabelText('Quantity')).not.toHaveFocus();
    await u.type(box, 'ce');
    const option = await screen.findByRole('option', { name: /CEM-01/ });
    if (byKey) await u.keyboard('{ArrowDown}{Enter}');
    else await u.click(option);
    expect(screen.getByLabelText('Quantity')).toHaveFocus();
    await u.keyboard('7');
    expect(screen.getByLabelText('Quantity')).toHaveValue('7');
    expect(screen.getByText('CEM-01')).toBeInTheDocument();
    expect(submitted).not.toHaveBeenCalled();
    await u.click(screen.getByRole('button', { name: 'Change item' }));
    expect(screen.getByRole('combobox', { name: 'Find an item' })).toHaveFocus();
  });

  it('a result tapped after the focus had moved to another field still leads to the quantity', async () => {
    open({ '/catalog/items?q=ce': three }, undefined, undefined, '');
    const u = userEvent.setup();
    await u.type(await screen.findByRole('combobox', { name: 'Find an item' }), 'ce');
    await u.click(screen.getByLabelText('Supplier'));
    await u.click(await screen.findByRole('option', { name: /CEM-01/ }));
    expect(screen.getByLabelText('Quantity')).toHaveFocus();
  });

  it('tells the user when there are more matches than are shown', async () => {
    open({ '/catalog/items?q=ce': page([item('i1', 'CEM-01')], 'next') });
    const u = userEvent.setup();
    await u.type(await screen.findByRole('combobox', { name: 'Find an item' }), 'ce');
    expect(await screen.findByText('Showing the first matches. Type more to narrow them down.')).toBeInTheDocument();
  });

  it('arrow keys move the active option and Enter picks it', async () => {
    open({ '/catalog/items?q=ce': three });
    const u = userEvent.setup();
    const box = await screen.findByRole('combobox', { name: 'Find an item' });
    expect(box).toHaveAttribute('aria-expanded', 'false');
    await u.type(box, 'ce');
    const list = await screen.findByRole('listbox', { name: 'Matching items' });
    expect(box).toHaveAttribute('aria-expanded', 'true');
    expect(box).toHaveAttribute('aria-controls', list.id);
    expect(box).not.toHaveAttribute('aria-activedescendant');

    await u.keyboard('{ArrowDown}');
    expect(activeOption(box)).toBe(within(list).getByRole('option', { name: /CEM-01/ }));
    expect(activeOption(box)).toHaveAttribute('aria-selected', 'true');
    await u.keyboard('{ArrowDown}{ArrowDown}');
    expect(activeOption(box)).toBe(within(list).getByRole('option', { name: /CEM-03/ }));
    await u.keyboard('{ArrowUp}');
    const second = within(list).getByRole('option', { name: /CEM-02/ });
    expect(activeOption(box)).toBe(second);
    expect(within(list).getByRole('option', { name: /CEM-01/ })).toHaveAttribute('aria-selected', 'false');
    // The focus never left the box: the options are pointed at, not focused.
    expect(box).toHaveFocus();

    await u.keyboard('{Enter}');
    expect(submitted).not.toHaveBeenCalled();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByText('White cement')).toBeInTheDocument();
  });

  it('Enter on an open list with no active option neither picks nor submits the form', async () => {
    open({ '/catalog/items?q=ce': three });
    const u = userEvent.setup();
    const box = await screen.findByRole('combobox', { name: 'Find an item' });
    await u.type(box, 'ce');
    await screen.findByRole('listbox', { name: 'Matching items' });
    await u.keyboard('{Enter}');
    expect(submitted).not.toHaveBeenCalled();
    expect(box).toBeInTheDocument();
    expect(box).toHaveAttribute('aria-expanded', 'true');
  });

  it('brings the active option into view', async () => {
    const seen: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) { seen.push(this.id); });
    try {
      open({ '/catalog/items?q=ce': three });
      const u = userEvent.setup();
      const box = await screen.findByRole('combobox', { name: 'Find an item' });
      await u.type(box, 'ce');
      const list = await screen.findByRole('listbox', { name: 'Matching items' });
      await u.keyboard('{ArrowDown}{ArrowDown}');
      const [first, second] = within(list).getAllByRole('option');
      expect(seen).toEqual([first!.id, second!.id]);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('Escape closes the list', async () => {
    open({ '/catalog/items?q=ce': three });
    const u = userEvent.setup();
    const box = await screen.findByRole('combobox', { name: 'Find an item' });
    await u.type(box, 'ce');
    await screen.findByRole('listbox', { name: 'Matching items' });
    await u.keyboard('{ArrowDown}{Escape}');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(box).toHaveAttribute('aria-expanded', 'false');
    expect(box).not.toHaveAttribute('aria-activedescendant');
    // The text stays, and so does the focus.
    expect(box).toHaveValue('ce');
    expect(box).toHaveFocus();
    // Down opens it again.
    await u.keyboard('{ArrowDown}');
    expect(await screen.findByRole('listbox', { name: 'Matching items' })).toBeInTheDocument();
  });

  it('announces the result count', async () => {
    open({ '/catalog/items?q=ce': three, '/catalog/items?q=cem-01': page([item('i1', 'CEM-01')]) });
    const u = userEvent.setup();
    const region = screen.getByTestId('live-announcer');
    const box = await screen.findByRole('combobox', { name: 'Find an item' });
    await u.type(box, 'ce');
    await waitFor(() => expect(region).toHaveTextContent('3 items found'));
    await u.type(box, 'm-01');
    await waitFor(() => expect(region).toHaveTextContent('1 item found'));
  });

  it('shows recent items for this project when the box is empty', async () => {
    recentItems.push('u', 'p1', { id: 'i1', code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', unit: 'bag' });
    recentItems.push('u', 'p1', { id: 'i2', code: 'STL-02', nameEn: 'Steel bar', nameAr: null, unit: 'pc' });
    // Another project's, and another user's in this project: neither is listed.
    recentItems.push('u', 'p2', { id: 'i9', code: 'SND-09', nameEn: 'Sand', nameAr: null, unit: 'm3' });
    recentItems.push('u2', 'p1', { id: 'i8', code: 'GRV-08', nameEn: 'Gravel', nameAr: null, unit: 'm3' });
    const mock = open({ '/catalog/items/i1': reply(200, item('i1', 'CEM-01', { nameEn: 'Cement', tracksExpiry: true })) }, 'p1');
    const u = userEvent.setup();
    const box = await screen.findByRole('combobox', { name: 'Find an item' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    await u.tab();
    expect(box).toHaveFocus();
    const list = await screen.findByRole('listbox', { name: 'Recent items' });
    expect(screen.getByRole('heading', { name: 'Recent items' })).toBeInTheDocument();
    // Newest first.
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual([
      expect.stringContaining('STL-02'), expect.stringContaining('CEM-01'),
    ]);
    expect(within(list).queryByText('SND-09')).not.toBeInTheDocument();
    expect(within(list).queryByText('GRV-08')).not.toBeInTheDocument();
    // Nothing typed, so nothing searched.
    expect(callsTo(mock, '/catalog/items?q=')).toHaveLength(0);

    // A recent item is picked as the full item, read fresh.
    await u.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(await screen.findByText('Cement')).toBeInTheDocument();
    expect(callsTo(mock, '/catalog/items/i1')).toHaveLength(1);
  });

  it('lists no recent items without a project', async () => {
    recentItems.push('u', 'p1', { id: 'i1', code: 'CEM-01', nameEn: 'Cement', nameAr: null, unit: 'bag' });
    open({});
    const u = userEvent.setup();
    const box = await screen.findByRole('combobox', { name: 'Find an item' });
    await u.click(box);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(box).toHaveAttribute('aria-expanded', 'false');
  });

  it('arrow keys behave the same in Arabic', async () => {
    await setLocale('ar');
    stubApi({ '/auth/refresh': sessionFor('ar'), '/catalog/items?q=ce': three });
    render(<LiveAnnouncer><AuthProvider><Harness /></AuthProvider></LiveAnnouncer>);
    expect(document.documentElement.dir).toBe('rtl');
    const u = userEvent.setup();
    const box = await screen.findByRole('combobox', { name: arMovements.picker.label });
    await u.type(box, 'ce');
    const list = await screen.findByRole('listbox', { name: arMovements.picker.results });
    // Down is next and Up is previous whatever the direction; Left and Right stay with the text cursor.
    await u.keyboard('{ArrowDown}{ArrowDown}');
    expect(activeOption(box)).toBe(within(list).getByRole('option', { name: /CEM-02/ }));
    await u.keyboard('{ArrowLeft}{ArrowRight}');
    expect(activeOption(box)).toBe(within(list).getByRole('option', { name: /CEM-02/ }));
    await u.keyboard('{ArrowUp}');
    expect(activeOption(box)).toBe(within(list).getByRole('option', { name: /CEM-01/ }));
    await u.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: arMovements.picker.change })).toBeInTheDocument();
    expect(screen.getByText('CEM-01')).toBeInTheDocument();
  });

  it('finds an item by a folded or unfolded Arabic spelling when the search falls back to the cache', async () => {
    await seedReference(referenceData());
    // The server cannot be reached: the cached catalogue is searched through the shared fold.
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).endsWith('/auth/refresh')) return session;
      if (String(url).includes('/catalog/items?q=')) return unreachable();
      throw new Error(`unexpected request to ${String(url)}`);
    }));
    render(<LiveAnnouncer><AuthProvider><Harness /></AuthProvider></LiveAnnouncer>);
    const u = userEvent.setup();
    const box = await screen.findByRole('combobox', { name: 'Find an item' });
    // Without the hamza, as most people type it ...
    await u.type(box, 'اسمنت');
    expect(await screen.findByRole('option', { name: /CEM-01/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /STL-02/ })).not.toBeInTheDocument();
    // ... and with a diacritic the cached name («حديد تسليح») does not carry.
    await u.clear(box);
    await u.type(box, 'حَديد');
    expect(await screen.findByRole('option', { name: /STL-02/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /CEM-01/ })).not.toBeInTheDocument();
  });

  describe('a recent item still being read', () => {
    const sand = { id: 'i9', code: 'SND-09', nameEn: 'Sand', nameAr: null, unit: 'm3' };

    /** Picks the recent item Sand, whose full read hangs until `release` answers it. */
    async function pickSlowRecent(qty?: string) {
      recentItems.push('u', 'p1', sand);
      const slow = deferred<Reply>();
      const mock = open({ '/catalog/items/i9': () => slow.promise, '/catalog/items?q=ce': three }, 'p1', undefined, qty);
      const u = userEvent.setup();
      const box = await screen.findByRole('combobox', { name: 'Find an item' });
      await u.click(box);
      await screen.findByRole('listbox', { name: 'Recent items' });
      await u.keyboard('{ArrowDown}{Enter}');
      await waitFor(() => expect(callsTo(mock, '/catalog/items/i9')).toHaveLength(1));
      const release = async () => {
        slow.resolve(reply(200, item('i9', 'SND-09', { nameEn: 'Sand' })));
        await new Promise((resolve) => setTimeout(resolve, 50));
      };
      return { u, box, release };
    }

    it('leads to the quantity when it arrives', async () => {
      const { release } = await pickSlowRecent('');
      await release();
      expect(screen.getByLabelText('Quantity')).toHaveFocus();
    });

    it('arriving while the person types elsewhere, leaves the focus there', async () => {
      const { u, release } = await pickSlowRecent('');
      await u.click(screen.getByLabelText('Supplier'));
      await release();
      expect(screen.getByText('SND-09')).toBeInTheDocument();
      expect(screen.getByLabelText('Supplier')).toHaveFocus();
    });

    it('a typed result picked meanwhile stays picked when the late answer arrives', async () => {
      const { u, box, release } = await pickSlowRecent();
      await u.type(box, 'ce');
      await screen.findByRole('listbox', { name: 'Matching items' });
      await u.keyboard('{ArrowDown}{ArrowDown}{Enter}');
      expect(await screen.findByText('White cement')).toBeInTheDocument();
      await release();
      expect(screen.getByText('White cement')).toBeInTheDocument();
      expect(screen.queryByText('SND-09')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Change item' })).toHaveFocus();
    });

    it('Change item pressed meanwhile leaves the box empty when the late answer arrives', async () => {
      const { u, box, release } = await pickSlowRecent();
      await u.type(box, 'ce');
      await screen.findByRole('listbox', { name: 'Matching items' });
      await u.keyboard('{ArrowDown}{Enter}');
      await u.click(await screen.findByRole('button', { name: 'Change item' }));
      await release();
      const again = screen.getByRole('combobox', { name: 'Find an item' });
      expect(again).toHaveFocus();
      // Nothing picked: Sand is only offered again among the recent items.
      expect(screen.queryByRole('button', { name: 'Change item' })).not.toBeInTheDocument();
      expect(screen.getByRole('option', { name: /SND-09/ })).toBeInTheDocument();
    });

    it('a project switch meanwhile drops the late answer', async () => {
      const { u, release } = await pickSlowRecent();
      await u.click(screen.getByRole('button', { name: 'Switch project' }));
      await release();
      expect(screen.getByRole('combobox', { name: 'Find an item' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Change item' })).not.toBeInTheDocument();
    });

    it('typing meanwhile drops the late answer', async () => {
      const { u, box, release } = await pickSlowRecent();
      await u.type(box, 'c');
      await release();
      expect(screen.getByRole('combobox', { name: 'Find an item' })).toHaveValue('c');
      expect(screen.queryByText('Sand')).not.toBeInTheDocument();
    });
  });
});
