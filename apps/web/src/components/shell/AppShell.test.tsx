import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { initI18n, setLocale } from '../../i18n';
import * as auth from '../../auth/AuthProvider';
import { P1, referenceData, seedReference } from '../../test/offlineFixtures';
import { clearSessionData } from '../../offline/session';
import { AppShell } from './AppShell';
import { HomeProjectProvider } from './HomeProject';

function signInAs(role: string, homeProjectId: string | null = null, userId = 'u', signedIn = true) {
  vi.spyOn(auth, 'useAuth').mockReturnValue({
    session: signedIn ? {
      accessToken: 't',
      user: { id: userId, name: 'Saif', role, locale: 'en', homeProjectId },
      company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
    } : null,
    loading: false, restoring: false, offline: false, notice: null,
    signup: vi.fn(), login: vi.fn(), verifyMfa: vi.fn(), logout: vi.fn(),
    authedFetch: vi.fn(async () => ({ count: 0, total: 0 }) as never), updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
  });
}

function renderShell(role: string, entry = '/', homeProjectId: string | null = null) {
  signInAs(role, homeProjectId);
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <HomeProjectProvider>
        <AppShell><main id="main">Page body</main></AppShell>
      </HomeProjectProvider>
    </MemoryRouter>,
  );
}

/** Two routes, each rendering its own AppShell as the real routes do, under one provider as in TenantApp. */
/** Whether the chip was in the DOM when each screen first committed (a layout effect runs before the browser paints). */
let chipAtFirstCommit: boolean[] = [];
function FirstCommitProbe() {
  useLayoutEffect(() => {
    chipAtFirstCommit.push(document.querySelector('[data-testid="project-chip"]') !== null);
  }, []);
  return null;
}
// Two component types, as two route files are: the same type at the same place would be kept, not remounted.
function ScreenA() {
  return <AppShell><main id="main"><FirstCommitProbe /><Link to="/b">Go /b</Link></main></AppShell>;
}
function ScreenB() {
  return <AppShell><main id="main"><FirstCommitProbe /><Link to="/a">Go /a</Link></main></AppShell>;
}
function renderTwoRoutes() {
  return render(
    <MemoryRouter initialEntries={['/a']}>
      <HomeProjectProvider>
        <Routes>
          <Route path="/a" element={<ScreenA />} />
          <Route path="/b" element={<ScreenB />} />
        </Routes>
      </HomeProjectProvider>
    </MemoryRouter>,
  );
}
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

describe('AppShell', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.restoreAllMocks());

  // Checklist 01: the current project always visible. The name comes from the offline reference cache
  // (GET /sync/reference, read for every role), which the session does not carry: it holds only homeProjectId.
  it.each(['STOREKEEPER', 'ACCOUNTANT'])('a single-project role sees its project name (%s)', async (role) => {
    await seedReference(referenceData());
    renderShell(role, '/', P1);
    const chip = await screen.findByTestId('project-chip');
    expect(chip).toHaveTextContent('Project: Westlands');
    expect(within(chip).getByText('Westlands').tagName).toBe('BDI');
  });

  it('shows the project name once the reference cache arrives after the shell mounted (first sign-in)', async () => {
    renderShell('STOREKEEPER', '/', P1);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByTestId('project-chip')).not.toBeInTheDocument();
    await act(async () => { await seedReference(referenceData()); });
    expect(await screen.findByTestId('project-chip')).toHaveTextContent('Westlands');
  });

  // Fix round 1: the shell remounts on every route; the chip must be there on the first render after a navigation,
  // not pop in once IndexedDB answers (a header reflow on a phone on every screen).
  it('the project chip is present on the first render after a navigation', async () => {
    await seedReference(referenceData());
    signInAs('STOREKEEPER', P1);
    renderTwoRoutes();
    expect(await screen.findByTestId('project-chip')).toHaveTextContent('Westlands');
    chipAtFirstCommit = [];
    fireEvent.click(screen.getByRole('link', { name: 'Go /b' }));
    expect(await screen.findByRole('link', { name: 'Go /a' })).toBeInTheDocument();
    // The new screen's shell committed its first frame with the chip already in it.
    expect(chipAtFirstCommit).toEqual([true]);
    expect(screen.getByTestId('project-chip')).toHaveTextContent('Westlands');
  });

  it('a switch of user never shows the previous user\'s project, not even for one render', async () => {
    await seedReference(referenceData());
    signInAs('STOREKEEPER', P1);
    const view = render(
      <MemoryRouter>
        <HomeProjectProvider><AppShell><main id="main">Page body</main></AppShell></HomeProjectProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('project-chip')).toHaveTextContent('Westlands');
    // Another storekeeper of the same project signs in on this device: the cache (still user u's) is not theirs.
    signInAs('STOREKEEPER', P1, 'u2');
    view.rerender(
      <MemoryRouter>
        <HomeProjectProvider><AppShell><main id="main">Page body</main></AppShell></HomeProjectProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('project-chip')).not.toBeInTheDocument();
    await tick();
    expect(screen.queryByTestId('project-chip')).not.toBeInTheDocument();
  });

  it('sign-out clears the cache (clearSessionData) and the chip goes with it', async () => {
    await seedReference(referenceData());
    signInAs('STOREKEEPER', P1);
    renderShell('STOREKEEPER', '/', P1);
    expect(await screen.findByTestId('project-chip')).toHaveTextContent('Westlands');
    // Sign-out's own clear, under the live query.
    await act(async () => { await clearSessionData(); });
    await tick();
    expect(screen.queryByTestId('project-chip')).not.toBeInTheDocument();
  });

  it('a signed-out shell has no project chip', async () => {
    await seedReference(referenceData());
    signInAs('STOREKEEPER', P1, 'u', false);
    render(
      <MemoryRouter>
        <HomeProjectProvider><AppShell><main id="main">Page body</main></AppShell></HomeProjectProvider>
      </MemoryRouter>,
    );
    await tick();
    expect(screen.queryByTestId('project-chip')).not.toBeInTheDocument();
  });

  it.each(['MANAGEMENT', 'STORES_MANAGER'])('a company-wide role has no project chip (%s)', async (role) => {
    await seedReference(referenceData());
    renderShell(role, '/', P1);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByTestId('project-chip')).not.toBeInTheDocument();
  });

  it('groups settings links for management', () => {
    renderShell('MANAGEMENT');
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(within(nav).getByText('Settings')).toBeInTheDocument();
    const group = within(nav).getByText('Settings').closest('li')!;
    expect(within(group).getByRole('link', { name: 'Billing' })).toBeInTheDocument();
    expect(within(group).getByRole('link', { name: 'Audit log' })).toBeInTheDocument();
    expect(within(group).queryByRole('link', { name: 'Dashboard' })).not.toBeInTheDocument();
  });

  it('keeps the light page out of every dark surface, where the focus outline is white and would vanish on it (M32)', () => {
    renderShell('MANAGEMENT');
    expect(screen.getByRole('banner').closest('[class*="bg-brand-950"]')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Main navigation' }).closest('.bg-brand-950')).not.toBeNull();
  });

  it.each(['STOREKEEPER', 'MANAGEMENT'])('offers %s a change-password link in the account menu (M8 Task 10, M32)', async (role) => {
    renderShell(role);
    await userEvent.click(screen.getByRole('button', { name: /^Account/ }));
    const link = screen.getByRole('link', { name: 'Password and sign-in' });
    expect(link).toHaveAttribute('href', '/account/password');
  });

  // M17c Task 3 fix round 1 (c7): every role can reach the published Terms, outside the role-filtered nav.
  it.each(['STOREKEEPER', 'MANAGEMENT'])('offers %s a Terms link under the navigation, in the sidebar and the drawer', (role) => {
    renderShell(role);
    const sidebar = screen.getByRole('complementary');
    expect(within(sidebar).getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
    // Not one of the role-filtered entries (AppNav's lists stay as they are).
    expect(within(screen.getByRole('navigation', { name: 'Main navigation' })).queryByRole('link', { name: 'Terms' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(within(screen.getByRole('dialog')).getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms');
  });

  // M18 Task 10 (D-167): Help & support for every role, at the foot of the sidebar and of the drawer.
  it.each(['STOREKEEPER', 'MANAGEMENT'])('offers %s Help & support from the sidebar', (role) => {
    renderShell(role);
    fireEvent.click(within(screen.getByRole('complementary')).getByRole('button', { name: 'Help & support' }));
    expect(screen.getByRole('dialog', { name: 'Help & support' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('Help & support from the drawer closes the drawer and opens the dialog over the page', () => {
    renderShell('STOREKEEPER');
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    const drawer = screen.getByRole('dialog', { name: 'Main navigation' });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Help & support' }));
    expect(screen.queryByRole('dialog', { name: 'Main navigation' })).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Help & support' })).toBeInTheDocument();
  });

  // T10 review M3: the drawer's button is gone, so without the shell's help focus would land on the h1.
  it('closing Help & support opened from the drawer puts focus back on the menu button', () => {
    signInAs('STOREKEEPER');
    render(
      <MemoryRouter>
        <HomeProjectProvider>
          <AppShell><main id="main"><h1>Page title</h1></main></AppShell>
        </HomeProjectProvider>
      </MemoryRouter>,
    );
    const menu = screen.getByRole('button', { name: 'Open menu' });
    fireEvent.click(menu);
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Main navigation' })).getByRole('button', { name: 'Help & support' }));
    screen.getByRole('button', { name: 'Close' }).focus();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(menu).toHaveFocus();
  });

  // M23-b: global search, for the company-wide roles (the server decides as well).
  it.each(['STORES_MANAGER', 'MANAGEMENT'])('a stores manager and management get the search button (%s)', (role) => {
    renderShell(role);
    const button = screen.getByRole('button', { name: 'Search items, transfers and documents' });
    expect(button).toBe(screen.getByTestId('topbar-search'));
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    expect(within(screen.getByRole('banner')).getByTestId('topbar-search')).toBe(button);
  });

  it.each(['STOREKEEPER', 'ACCOUNTANT'])('a storekeeper and an accountant do not (%s)', (role) => {
    renderShell(role);
    expect(screen.queryByTestId('topbar-search')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Search items, transfers and documents' })).toBeNull();
  });

  it('the button opens the search dialog and focus returns to it on close', async () => {
    renderShell('MANAGEMENT');
    const button = screen.getByTestId('topbar-search');
    button.focus();
    fireEvent.click(button);
    const dialog = screen.getByRole('dialog', { name: 'Search' });
    expect(within(dialog).getByRole('combobox')).toHaveFocus();
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Close' })); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('hides settings from a storekeeper', () => {
    renderShell('STOREKEEPER');
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(within(nav).queryByText('Settings')).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Billing' })).not.toBeInTheDocument();
  });

  it('opens and closes the drawer', async () => {
    renderShell('MANAGEMENT');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const menu = screen.getByRole('button', { name: 'Open menu' });
    fireEvent.click(menu);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('navigation')).toBeInTheDocument();
    // Focus is inside the dialog when it closes, so only the code can put it back on the menu button.
    within(dialog).getByRole('link', { name: 'Items' }).focus();
    expect(menu).not.toHaveFocus();
    await act(async () => { fireEvent(dialog, new Event('cancel', { cancelable: true })); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(menu).toHaveFocus();
  });

  // M19 T7 (M18 carry A25): a visible close button, not only Escape and the backdrop.
  it('the drawer has a Close menu button that closes it and returns focus to the menu button', async () => {
    renderShell('MANAGEMENT');
    const menu = screen.getByRole('button', { name: 'Open menu' });
    fireEvent.click(menu);
    const dialog = screen.getByRole('dialog');
    const close = within(dialog).getByRole('button', { name: 'Close menu' });
    expect(close).toHaveClass('h-11', 'w-11');
    await act(async () => { fireEvent.click(close); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(menu).toHaveFocus();
  });

  it('closes the drawer when the viewport grows to the sidebar width', () => {
    let listener: ((e: { matches: boolean }) => void) | undefined;
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      addEventListener: (_: string, l: (e: { matches: boolean }) => void) => { listener = l; },
      removeEventListener: () => { listener = undefined; },
    }));
    renderShell('MANAGEMENT');
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    act(() => listener?.({ matches: false })); // a shrink does nothing
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    act(() => listener?.({ matches: true })); // rotating a tablet past lg
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('does not set document.title', async () => {
    // usePageTitle (PageHeader, AuthScreen) owns the title; the shell's effects run after the page's and would overwrite it.
    document.title = 'Items | Raseed Stock';
    renderShell('MANAGEMENT');
    await act(async () => {});
    expect(document.title).toBe('Items | Raseed Stock');
  });

  it('does not set document.title in Arabic either (R13: the page names its tab with «رصيد ستوك»)', async () => {
    await setLocale('ar');
    document.title = 'الأصناف | رصيد ستوك';
    renderShell('MANAGEMENT');
    await act(async () => {});
    expect(document.title).toBe('الأصناف | رصيد ستوك');
  });

  it('skip link focuses main', async () => {
    const { container } = renderShell('MANAGEMENT');
    const skip = screen.getByRole('link', { name: 'Skip to main content' });
    // First in the tab order: nothing focusable comes before it.
    expect(container.querySelector('a[href], button')).toBe(skip);
    expect(skip).toHaveAttribute('href', '#main');
    skip.focus();
    fireEvent.click(skip);
    const main = screen.getByRole('main');
    expect(main).toHaveFocus();
    expect(main).toHaveAttribute('tabindex', '-1');
  });

  // The href must name an element, not only work through the click handler: Lighthouse and axe's skip-link rule
  // resolve the fragment, and so does any activation that does not fire click (a new tab, before hydration).
  it('skip link names an element', () => {
    renderShell('MANAGEMENT');
    const skip = screen.getByRole('link', { name: 'Skip to main content' });
    expect(document.querySelector(skip.getAttribute('href')!)).toBe(screen.getByRole('main'));
  });

  it('closes the drawer on a backdrop click', () => {
    renderShell('MANAGEMENT');
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(dialog); // a click on the <dialog> itself is a click on its backdrop
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('closes the drawer on navigation', () => {
    renderShell('MANAGEMENT');
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('link', { name: 'Items' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  // M23 (D-192 ruling 1): the bottom bar holds Record movement, so the top bar's own link went: a phone shows one.
  it('the top bar has no record link of its own', () => {
    renderShell('STOREKEEPER');
    expect(screen.queryByTestId('topbar-record-movement')).not.toBeInTheDocument();
    expect(within(screen.getByRole('banner')).queryByRole('link', { name: 'Record movement' })).toBeNull();
  });

  it("a storekeeper's bottom bar holds Record movement", () => {
    renderShell('STOREKEEPER');
    const bar = screen.getByRole('navigation', { name: 'Quick links' });
    expect(within(bar).getByRole('link', { name: 'Record movement' })).toHaveAttribute('href', '/movements/new');
    // The sidebar's link and the bar's, nothing else of that name.
    expect(screen.getAllByRole('link', { name: 'Record movement' })).toHaveLength(2);
  });

  it('the bottom bar comes after the content, so the sidebar\'s links come first', () => {
    renderShell('STOREKEEPER');
    const [first] = screen.getAllByRole('link', { name: 'Items' });
    expect(within(screen.getByRole('navigation', { name: 'Main navigation' })).getByRole('link', { name: 'Items' })).toBe(first);
    const bar = screen.getByRole('navigation', { name: 'Quick links' });
    expect(screen.getByRole('main').compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The content column ends above the bar (index.css keeps that much room below lg).
    expect(screen.getByTestId('shell-content').parentElement).toHaveClass('bottom-nav-space');
  });

  it('opening the drawer hides the bottom bar from assistive tech', async () => {
    renderShell('STOREKEEPER');
    expect(screen.getByRole('navigation', { name: 'Quick links' })).not.toHaveAttribute('aria-hidden');
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(screen.queryByRole('navigation', { name: 'Quick links' })).toBeNull();
    const bar = document.querySelector('nav.bottom-nav')!;
    expect(bar).toHaveAttribute('aria-hidden', 'true');
    expect(bar).toHaveAttribute('inert');
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close menu' })); });
    expect(screen.getByRole('navigation', { name: 'Quick links' })).not.toHaveAttribute('inert');
  });

  it('the bottom bar has its own name, not Main navigation', () => {
    renderShell('MANAGEMENT');
    expect(screen.getByRole('navigation', { name: 'Quick links' })).toBeInTheDocument();
    expect(screen.getAllByRole('navigation', { name: 'Main navigation' })).toHaveLength(1);
  });

  it('mounts no live region of its own: it remounts on every route, so the region lives above the routes (R14)', () => {
    renderShell('MANAGEMENT');
    expect(screen.queryByTestId('live-announcer')).toBeNull();
  });

  it('renders children in place', () => {
    renderShell('MANAGEMENT');
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getByRole('main')).toHaveTextContent('Page body');
  });
});
