import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GlobalSearchResponse } from '@raseed/shared';
import { ApiError } from '../../api/client';
import * as auth from '../../auth/AuthProvider';
import { initI18n, setLocale } from '../../i18n';
import * as offline from '../../offline/OfflineProvider';
import { deferred } from '../../test/stubApi';
import { AnnounceContext } from '../ui/LiveAnnouncer';
import { GlobalSearchDialog } from './GlobalSearchDialog';

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ITEM_1 = ID(1);
const ITEM_2 = ID(2);
const TRANSFER_1 = ID(10);
const PROJECT_1 = ID(20);

const found = (over: Partial<GlobalSearchResponse> = {}): GlobalSearchResponse => ({
  items: [
    { id: ITEM_1, code: 'CEM-01', nameEn: 'Cement', nameAr: 'اسمنت', active: true },
    { id: ITEM_2, code: 'CEM-02', nameEn: 'White cement', nameAr: null, active: false },
  ],
  transfers: [
    { id: TRANSFER_1, docNo: 'TRF-2026-0001', reference: null, status: 'DISPATCHED', fromProjectName: 'Westlands', toProjectName: 'Karen', day: '2026-03-10' },
  ],
  movements: [
    {
      id: ID(30), docNo: 'RCV-2026-0009', reference: null, voided: false, type: 'RECEIPT', itemId: ITEM_1, itemCode: 'CEM-01', itemNameEn: 'Cement', itemNameAr: 'اسمنت',
      projectId: PROJECT_1, projectName: 'Westlands', day: '2026-03-11',
    },
  ],
  ...over,
});

const authedFetch = vi.fn();

function signIn() {
  vi.spyOn(auth, 'useAuth').mockReturnValue({
    session: {
      accessToken: 't',
      user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'en', homeProjectId: null },
      company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
    },
    loading: false, restoring: false, offline: false, notice: null,
    signup: vi.fn(), login: vi.fn(), verifyMfa: vi.fn(), logout: vi.fn(),
    authedFetch: authedFetch as never, updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
  });
}

function Where() {
  const location = useLocation();
  return <p data-testid="where">{location.pathname}{location.search}</p>;
}

const announce = vi.fn();
const onClose = vi.fn();
/** Where the router was when `onClose` ran: the dialog closes first, then navigates. */
let whereOnClose: string | null = null;

function renderDialog() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <AnnounceContext.Provider value={announce}>
        <GlobalSearchDialog open onClose={onClose} />
      </AnnounceContext.Provider>
      <Where />
    </MemoryRouter>,
  );
}

const PAUSE_MS = 300;
/** Sets the box's whole text, as typing does; the keys go through `press`. fireEvent, not user-event: its waits hang on fake timers. */
const user = () => ({
  type: async (_box: HTMLElement, value: string) => { fireEvent.change(box(), { target: { value } }); },
  click: async (element: HTMLElement) => { fireEvent.click(element); },
  keyboard: async (keys: string) => {
    for (const [, key] of keys.matchAll(/\{(\w+)\}/g)) fireEvent.keyDown(box(), { key });
  },
});
const pause = () => act(async () => { await vi.advanceTimersByTimeAsync(PAUSE_MS); });
const box = () => screen.getByRole('combobox');
const where = () => screen.getByTestId('where').textContent;
const activeOption = () => {
  const id = box().getAttribute('aria-activedescendant');
  return id ? document.getElementById(id) : null;
};
const searches = () => authedFetch.mock.calls.map(([path]) => String(path));

async function typeAndWait(u: ReturnType<typeof user>, text: string) {
  await u.type(box(), text);
  await pause();
}

describe('GlobalSearchDialog', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    authedFetch.mockReset();
    authedFetch.mockImplementation(async () => found());
    announce.mockReset();
    onClose.mockReset();
    whereOnClose = null;
    onClose.mockImplementation(() => { whereOnClose = document.querySelector('[data-testid="where"]')?.textContent ?? null; });
    signIn();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('asks nothing below two characters, and says why', async () => {
    renderDialog();
    const u = user();
    await typeAndWait(u, 'c');
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(authedFetch).not.toHaveBeenCalled();
    expect(box()).toHaveAccessibleDescription('Type at least 2 characters.');
  });

  it('searches the trimmed term after the pause', async () => {
    renderDialog();
    const u = user();
    await u.type(box(), ' cem ');
    await act(async () => { await vi.advanceTimersByTimeAsync(PAUSE_MS - 50); });
    expect(authedFetch).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(searches()).toEqual(['/search?q=cem']);
  });

  it('a row found by the reference of its note shows it, and that it was voided (D-244)', async () => {
    const { transfers: [transfer], movements: [movement] } = found();
    authedFetch.mockImplementation(async () => found({
      items: [],
      transfers: [{ ...transfer!, docNo: null, reference: '1A2B3C4D' }],
      movements: [{ ...movement!, reference: '1A2B3C4D', voided: true }, { ...movement!, id: ID(31), docNo: '1A2B3C4D-7' }],
    }));
    renderDialog();
    await typeAndWait(user(), '1a2b3c4d');
    const [sent, voided, other] = screen.getAllByRole('option');
    expect(sent).toHaveTextContent('Reference: 1A2B3C4D');
    expect(voided).toHaveTextContent(/RCV-2026-0009.*Reference: 1A2B3C4D.*Voided/);
    expect(other).toHaveTextContent('1A2B3C4D-7');
    expect(other).not.toHaveTextContent(/Reference|Voided/);
  });

  it('shows three named groups and leaves out an empty one', async () => {
    authedFetch.mockImplementation(async () => found({ transfers: [] }));
    renderDialog();
    await typeAndWait(user(), 'cem');
    const list = screen.getByRole('listbox');
    const groups = within(list).getAllByRole('group');
    expect(groups.map((g) => g.getAttribute('aria-labelledby'))).toHaveLength(2);
    expect(within(list).getByRole('group', { name: 'Items' })).toBeInTheDocument();
    expect(within(list).getByRole('group', { name: 'Movements' })).toBeInTheDocument();
    expect(within(list).queryByRole('group', { name: 'Transfers' })).toBeNull();
    expect(screen.queryByText('Transfers')).toBeNull();
  });

  it('arrow keys walk every option across groups and wrap', async () => {
    renderDialog();
    const u = user();
    await typeAndWait(u, 'cem');
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(4);
    expect(new Set(options.map((o) => o.id)).size).toBe(4);
    await u.keyboard('{ArrowDown}');
    expect(activeOption()).toBe(options[0]);
    await u.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(activeOption()).toBe(options[3]);
    expect(options[3]).toHaveAttribute('aria-selected', 'true');
    await u.keyboard('{ArrowDown}');
    expect(activeOption()).toBe(options[0]);
    await u.keyboard('{ArrowUp}');
    expect(activeOption()).toBe(options[3]);
  });

  it("Enter opens the active item's card and closes the dialog", async () => {
    renderDialog();
    const u = user();
    await typeAndWait(u, 'cem');
    await u.keyboard('{ArrowDown}{Enter}');
    expect(where()).toBe(`/items/${ITEM_1}/card`);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(whereOnClose).toBe('/');
  });

  it('a transfer opens its detail', async () => {
    renderDialog();
    const u = user();
    await typeAndWait(u, 'cem');
    await u.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{Enter}');
    expect(where()).toBe(`/transfers/${TRANSFER_1}`);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(whereOnClose).toBe('/');
  });

  it('a movement opens the item card for its project and day', async () => {
    renderDialog();
    const u = user();
    await typeAndWait(u, 'cem');
    await u.keyboard('{ArrowUp}{Enter}');
    expect(where()).toBe(`/items/${ITEM_1}/card?projectId=${PROJECT_1}&from=2026-03-11&to=2026-03-11`);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(whereOnClose).toBe('/');
  });

  it('a click opens a result', async () => {
    renderDialog();
    const u = user();
    await typeAndWait(u, 'cem');
    await u.click(screen.getAllByRole('option')[1]!);
    expect(where()).toBe(`/items/${ITEM_2}/card`);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(whereOnClose).toBe('/');
  });

  it('a slower earlier answer is dropped', async () => {
    const slow = deferred<GlobalSearchResponse>();
    authedFetch.mockImplementation(async (path: string) => {
      if (path.endsWith('q=ce')) return slow.promise;
      return found({ items: [{ id: ITEM_2, code: 'FRESH-01', nameEn: 'Fresh', nameAr: null, active: true }], transfers: [], movements: [] });
    });
    renderDialog();
    const u = user();
    await typeAndWait(u, 'ce');
    await typeAndWait(u, 'cem');
    expect(searches()).toEqual(['/search?q=ce', '/search?q=cem']);
    expect(screen.getByText('FRESH-01')).toBeInTheDocument();
    await act(async () => {
      slow.resolve(found({ items: [{ id: ITEM_1, code: 'STALE-01', nameEn: 'Stale', nameAr: null, active: true }], transfers: [], movements: [] }));
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(screen.queryByText('STALE-01')).toBeNull();
    expect(screen.getByText('FRESH-01')).toBeInTheDocument();
  });

  it('says when nothing was found, naming the term', async () => {
    authedFetch.mockImplementation(async () => found({ items: [], transfers: [], movements: [] }));
    renderDialog();
    await typeAndWait(user(), ' zzz ');
    const note = screen.getByText(/Nothing found for/);
    expect(note).toHaveTextContent('Nothing found for zzz.');
    expect(within(note).getByText('zzz').tagName).toBe('BDI');
    expect(screen.queryByRole('option')).toBeNull();
  });

  it('while a new term is pending the old results cannot be picked', async () => {
    renderDialog();
    const u = user();
    await typeAndWait(u, 'cem');
    expect(screen.getAllByRole('option').length).toBeGreaterThanOrEqual(2);
    // More text typed, the pause not over: the answer on screen belongs to "cem", not to "ceme".
    await u.type(box(), 'ceme');
    await u.keyboard('{ArrowDown}{Enter}');
    expect(where()).toBe('/');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('option')).toBeNull();
    // The new answer arrives and can be picked.
    await pause();
    await u.keyboard('{ArrowDown}{Enter}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('nothing-found names the term that was searched', async () => {
    const pending = deferred<GlobalSearchResponse>();
    authedFetch.mockImplementation(async (path: string) => {
      if (path.endsWith('q=zzq')) return pending.promise;
      return found({ items: [], transfers: [], movements: [] });
    });
    renderDialog();
    const u = user();
    await typeAndWait(u, 'zz');
    expect(screen.getByText(/Nothing found for/)).toHaveTextContent('Nothing found for zz.');
    await u.type(box(), 'zzq');
    expect(screen.queryByText(/Nothing found/)).toBeNull();
    await pause();
    expect(searches()).toEqual(['/search?q=zz', '/search?q=zzq']);
    expect(screen.queryByText(/Nothing found/)).toBeNull();
    await act(async () => {
      pending.resolve(found({ items: [], transfers: [], movements: [] }));
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(screen.getByText(/Nothing found for/)).toHaveTextContent('Nothing found for zzq.');
  });

  it('announces the count', async () => {
    renderDialog();
    await typeAndWait(user(), 'cem');
    expect(announce).toHaveBeenCalledWith('4 results found');
  });

  it("shows the API's error text, and a new term retries", async () => {
    authedFetch.mockImplementationOnce(async () => { throw new ApiError('FORBIDDEN', 403); });
    renderDialog();
    const u = user();
    await typeAndWait(u, 'cem');
    expect(screen.getByRole('alert')).toHaveTextContent('Your role doesn\'t allow this. Ask your manager if you need it.');
    expect(screen.queryByRole('option')).toBeNull();
    await typeAndWait(u, 'ceme');
    expect(searches()).toEqual(['/search?q=cem', '/search?q=ceme']);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getAllByRole('option')).toHaveLength(4);
  });

  it('offline it says search needs a connection and sends nothing', async () => {
    vi.spyOn(offline, 'useOffline').mockReturnValue({ online: false } as never);
    renderDialog();
    await typeAndWait(user(), 'cem');
    expect(screen.getByText('Search needs a connection.')).toBeInTheDocument();
    expect(authedFetch).not.toHaveBeenCalled();
    expect(screen.queryByRole('option')).toBeNull();
  });

  it('a document number sits in bdi', async () => {
    renderDialog();
    await typeAndWait(user(), 'cem');
    expect(screen.getByText('TRF-2026-0001').tagName).toBe('BDI');
    expect(screen.getByText('RCV-2026-0009').tagName).toBe('BDI');
  });

  it('shows a transfer with its status, projects and day, and a movement with its type', async () => {
    renderDialog();
    await typeAndWait(user(), 'cem');
    const transfer = within(screen.getByRole('group', { name: 'Transfers' })).getByRole('option');
    expect(transfer).toHaveTextContent('In transit');
    expect(within(transfer).getByText('Westlands').tagName).toBe('BDI');
    expect(within(transfer).getByText('Karen').tagName).toBe('BDI');
    expect(within(transfer).getByText('2026-03-10')).toBeInTheDocument();
    const movement = within(screen.getByRole('group', { name: 'Movements' })).getByRole('option');
    expect(movement).toHaveTextContent('Receipt');
    expect(movement).toHaveTextContent('CEM-01');
    expect(movement).toHaveTextContent('Cement');
    expect(within(movement).getByText('2026-03-11')).toBeInTheDocument();
  });

  it('an inactive item is marked', async () => {
    renderDialog();
    await typeAndWait(user(), 'cem');
    const [active, inactive] = within(screen.getByRole('group', { name: 'Items' })).getAllByRole('option');
    expect(within(inactive!).getByText('Inactive')).toBeInTheDocument();
    expect(within(active!).queryByText('Inactive')).toBeNull();
  });

  it('the Arabic interface shows the Arabic item name', async () => {
    await setLocale('ar');
    renderDialog();
    await typeAndWait(user(), 'cem');
    const [first, second] = within(screen.getAllByRole('group')[0]!).getAllByRole('option');
    expect(within(first!).getByText('اسمنت')).toBeInTheDocument();
    expect(first).not.toHaveTextContent('Cement');
    // No Arabic name: the English one stands in, as the item list does.
    expect(within(second!).getByText('White cement')).toBeInTheDocument();
  });

  it('an item with no name in the interface language falls back as the item list does', async () => {
    authedFetch.mockImplementation(async () => found({
      items: [{ id: ITEM_1, code: 'NAMELESS-01', nameEn: null, nameAr: 'رمل', active: true }],
      transfers: [],
      movements: [{
        id: ID(31), docNo: 'ISS-1', reference: null, voided: false, type: 'ISSUE', itemId: ITEM_1, itemCode: 'NAMELESS-01', itemNameEn: null, itemNameAr: 'رمل',
        projectId: PROJECT_1, projectName: 'Westlands', day: '2026-03-11',
      }],
    }));
    renderDialog();
    await typeAndWait(user(), 'nameless');
    expect(screen.getAllByText('رمل')).toHaveLength(2);
  });

  it('an unknown movement type does not break the list', async () => {
    authedFetch.mockImplementation(async () => found({
      transfers: [],
      movements: [{
        id: ID(32), docNo: 'NEW-1', reference: null, voided: false, type: 'FUTURE_KIND', itemId: ITEM_1, itemCode: 'CEM-01', itemNameEn: 'Cement', itemNameAr: null,
        projectId: PROJECT_1, projectName: 'Westlands', day: '2026-03-11',
      }],
    }));
    renderDialog();
    await typeAndWait(user(), 'cem');
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(3);
    // The raw type, exactly: the kit badge alone would print its missing label key ("types.FUTURE_KIND").
    expect(within(options[2]!).getByText('FUTURE_KIND')).toBeInTheDocument();
    expect(options[2]).not.toHaveTextContent('types.');
    expect(options[2]).toHaveTextContent('NEW-1');
  });

  it('Escape with the list open closes the list first, then the dialog', async () => {
    renderDialog();
    const u = user();
    await typeAndWait(u, 'cem');
    expect(box()).toHaveAttribute('aria-expanded', 'true');
    // The list is open: Escape is kept from the browser, so the dialog's own cancel never fires.
    expect(fireEvent.keyDown(box(), { key: 'Escape' })).toBe(false);
    expect(box()).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('option')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    // The list is closed: the key goes through, and the browser's cancel closes the dialog through the kit.
    expect(fireEvent.keyDown(box(), { key: 'Escape' })).toBe(true);
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('starts empty each time it opens', async () => {
    const view = renderDialog();
    const u = user();
    await typeAndWait(u, 'cem');
    expect(screen.getAllByRole('option')).toHaveLength(4);
    view.rerender(
      <MemoryRouter initialEntries={['/']}>
        <AnnounceContext.Provider value={announce}>
          <GlobalSearchDialog open={false} onClose={onClose} />
        </AnnounceContext.Provider>
      </MemoryRouter>,
    );
    view.rerender(
      <MemoryRouter initialEntries={['/']}>
        <AnnounceContext.Provider value={announce}>
          <GlobalSearchDialog open onClose={onClose} />
        </AnnounceContext.Provider>
      </MemoryRouter>,
    );
    expect(box()).toHaveValue('');
    expect(screen.queryByRole('option')).toBeNull();
    expect(box()).toHaveFocus();
  });
});
