import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { initI18n, setLocale } from '../i18n';
import * as auth from '../auth/AuthProvider';
import { AppNavLinks } from './AppNav';

function signInAs(role: string, authedFetch: ReturnType<typeof vi.fn> = vi.fn()) {
  vi.spyOn(auth, 'useAuth').mockReturnValue({
    session: {
      accessToken: 't',
      user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: null },
      company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
    },
    loading: false, restoring: false, offline: false, notice: null,
    signup: vi.fn(), login: vi.fn(), verifyMfa: vi.fn(), logout: vi.fn(), authedFetch, updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
  });
}

function linkNames(): string[] {
  const nav = screen.getByRole('navigation');
  return within(nav).getAllByRole('link').map((a) => a.textContent ?? '');
}

describe('AppNav', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.restoreAllMocks());

  // HANDOVER section 4. Each row is the whole list, so a link a role should not
  // have fails here as surely as a missing one.
  it.each([
    ['STOREKEEPER', ['Items', 'Record movement', 'Transfers', 'Plan', 'Assets', 'Alerts', 'Reports', 'Edit requests']],
    ['ACCOUNTANT', ['Items', 'Transfers', 'Plan', 'Assets', 'Alerts', 'Reports']],
    ['STORES_MANAGER', ['Dashboard', 'Items', 'Record movement', 'Transfers', 'Plan', 'Assets', 'Alerts', 'Reports', 'Edit requests', 'Import', 'Users', 'Projects']],
    ['MANAGEMENT', ['Dashboard', 'Items', 'Transfers', 'Plan', 'Assets', 'Alerts', 'Reports', 'Users', 'Projects', 'Company', 'Custom fields', 'Billing', 'Audit log']],
  ])('shows only the links %s may use', (role, expected) => {
    signInAs(role!);
    render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
    expect(linkNames()).toEqual(expected);
  });

  it('puts the settings links under a Settings heading, and only when the role has any', () => {
    signInAs('MANAGEMENT');
    const { unmount } = render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
    const group = screen.getByText('Settings').closest('li')!;
    expect(within(group).getAllByRole('link').map((a) => a.textContent)).toEqual(
      ['Users', 'Projects', 'Company', 'Custom fields', 'Billing', 'Audit log'],
    );
    unmount();
    signInAs('ACCOUNTANT');
    render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
    expect(screen.queryByText('Settings')).not.toBeInTheDocument();
  });

  it('shows the pending count on Edit requests for the stores manager only', async () => {
    const authedFetch = vi.fn(async () => ({ count: 3 }));
    signInAs('STORES_MANAGER', authedFetch);
    render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
    expect(await screen.findByTestId('pending-badge')).toHaveTextContent('3');
    expect(authedFetch).toHaveBeenCalledWith('/edit-requests/pending-count', undefined);
  });

  it('does not ask for or show a count for a storekeeper', () => {
    const authedFetch = vi.fn(async () => ({ count: 3 }));
    signInAs('STOREKEEPER', authedFetch);
    render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
    expect(screen.queryByTestId('pending-badge')).not.toBeInTheDocument();
    expect(authedFetch).not.toHaveBeenCalled();
  });

  it('points each link at its own route', () => {
    signInAs('STORES_MANAGER');
    render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
    const hrefs = Object.fromEntries(
      screen.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')]),
    );
    expect(hrefs).toEqual({
      Dashboard: '/',
      Items: '/items',
      'Record movement': '/movements/new',
      Transfers: '/transfers',
      Plan: '/plan',
      Assets: '/assets',
      Alerts: '/alerts',
      Reports: '/reports',
      'Edit requests': '/edit-requests',
      Import: '/imports',
      Users: '/settings/users',
      Projects: '/settings/projects',
    });
  });

  it('marks the current page for assistive technology', () => {
    signInAs('MANAGEMENT');
    render(<MemoryRouter initialEntries={['/settings/projects']}><AppNavLinks /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute('aria-current', 'page');
    // "/" must not stay highlighted on every page.
    expect(screen.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current');
  });

  it('grants a role it does not know only what every role has, not the restricted links', () => {
    signInAs('SOMETHING_ELSE');
    render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
    expect(linkNames()).toEqual(['Items', 'Transfers', 'Plan', 'Assets', 'Alerts', 'Reports']);
  });

  it('labels the links in Arabic', async () => {
    await setLocale('ar');
    signInAs('STOREKEEPER');
    render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
    expect(linkNames()).toEqual(['الأصناف', 'تسجيل حركة', 'التحويلات', 'الخطة', 'الأصول', 'التنبيهات', 'التقارير', 'طلبات التعديل']);
  });
});
