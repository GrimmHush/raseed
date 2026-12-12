import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { initI18n, setLocale } from '../../i18n';
import * as auth from '../../auth/AuthProvider';
import { P1, referenceData, seedReference } from '../../test/offlineFixtures';
import { AppShell } from './AppShell';

function signInAs(role: string, homeProjectId: string | null = null) {
  vi.spyOn(auth, 'useAuth').mockReturnValue({
    session: {
      accessToken: 't',
      user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId },
      company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
    },
    loading: false, restoring: false, offline: false, notice: null,
    signup: vi.fn(), login: vi.fn(), logout: vi.fn(),
    authedFetch: vi.fn(async () => ({ count: 0, total: 0 }) as never), updateSessionCompany: vi.fn(), acceptSession: vi.fn(),
  });
}

function renderShell(role: string, entry = '/', homeProjectId: string | null = null) {
  signInAs(role, homeProjectId);
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <AppShell><main>Page body</main></AppShell>
    </MemoryRouter>,
  );
}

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

  it.each(['STOREKEEPER', 'MANAGEMENT'])('offers %s a change-password link in the top bar (M8 Task 10)', (role) => {
    renderShell(role);
    expect(screen.getByRole('link', { name: 'Change password' })).toHaveAttribute('href', '/account/password');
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
    document.title = 'Items | Raseed';
    renderShell('MANAGEMENT');
    await act(async () => {});
    expect(document.title).toBe('Items | Raseed');
  });

  it('does not set document.title in Arabic either (R13: the page names its tab with «رصيد»)', async () => {
    await setLocale('ar');
    document.title = 'الأصناف | رصيد';
    renderShell('MANAGEMENT');
    await act(async () => {});
    expect(document.title).toBe('الأصناف | رصيد');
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

  it('keeps record movement one tap away for a storekeeper', () => {
    renderShell('STOREKEEPER');
    const link = screen.getByTestId('topbar-record-movement');
    expect(link).toHaveAttribute('href', '/movements/new');
    expect(link).toHaveAccessibleName('Record movement');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('has no record movement shortcut for management', () => {
    renderShell('MANAGEMENT');
    expect(screen.queryByTestId('topbar-record-movement')).not.toBeInTheDocument();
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
