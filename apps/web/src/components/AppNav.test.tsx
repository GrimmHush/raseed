import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { initI18n, setLocale } from '../i18n';
import * as auth from '../auth/AuthProvider';
import { AlertsCountBadge, AppNavLinks } from './AppNav';
import { clearKnown, writeKnown } from '../auth/alertStore';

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
    clearKnown();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.restoreAllMocks());

  // HANDOVER section 4. Each row is the whole list, so a link a role should not
  // have fails here as surely as a missing one.
  it.each([
    ['STOREKEEPER', ['Alerts', 'Items', 'Record movement', 'Transfers', 'Stock count', 'Plan', 'Assets', 'All movements', 'Reports', 'Edit requests']],
    ['ACCOUNTANT', ['Alerts', 'Items', 'Transfers', 'Stock count', 'Plan', 'Assets', 'All movements', 'Reports']],
    ['STORES_MANAGER', ['Dashboard', 'Alerts', 'Items', 'Record movement', 'Transfers', 'Stock count', 'Plan', 'Assets', 'All movements', 'Reports', 'Edit requests', 'Import', 'Users', 'Projects']],
    ['MANAGEMENT', ['Dashboard', 'Alerts', 'Items', 'Transfers', 'Stock count', 'Plan', 'Assets', 'All movements', 'Reports', 'Users', 'Projects', 'Company', 'Custom fields', 'Billing', 'Audit log']],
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

  it('groups the links by what they are for, each group after the first under its heading (M33)', () => {
    signInAs('STORES_MANAGER');
    render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
    const under = (heading: string) => within(screen.getByText(heading).closest('li')!).getAllByRole('link').map((a) => a.textContent);
    expect(under('Stock')).toEqual(['Items', 'Record movement', 'Transfers', 'Stock count', 'Plan', 'Assets']);
    expect(under('Records')).toEqual(['All movements', 'Reports', 'Edit requests', 'Import']);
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
      'Stock count': '/stock-counts',
      Plan: '/plan',
      Assets: '/assets',
      Alerts: '/alerts',
      'All movements': '/movements',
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

  // M38: both addresses start with /movements, and only one of the two links is the current page.
  it.each([
    ['/movements', 'All movements', 'Record movement'],
    ['/movements/new', 'Record movement', 'All movements'],
  ])('at %s marks %s and not %s', (path, current, other) => {
    signInAs('STOREKEEPER');
    render(<MemoryRouter initialEntries={[path]}><AppNavLinks /></MemoryRouter>);
    expect(screen.getByRole('link', { name: current })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: other })).not.toHaveAttribute('aria-current');
  });

  it('grants a role it does not know only what every role has, not the restricted links', () => {
    signInAs('SOMETHING_ELSE');
    render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
    expect(linkNames()).toEqual(['Alerts', 'Items', 'Transfers', 'Stock count', 'Plan', 'Assets', 'All movements', 'Reports']);
  });

  it('labels the links in Arabic', async () => {
    await setLocale('ar');
    signInAs('STOREKEEPER');
    render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
    expect(linkNames()).toEqual(['التنبيهات', 'الأصناف', 'تسجيل حركة', 'التحويلات', 'الجرد', 'الخطة', 'الأصول', 'كل الحركات', 'التقارير', 'طلبات التعديل']);
  });

  // M21: the open-alert count on the Alerts link, read from the banner's store (no fetch of its own).
  describe('alerts count', () => {
    const alertsLink = () => within(screen.getByRole('navigation')).getByRole('link', { name: /^Alerts/ });

    it('shows what is urgent, in red, with how many are open in all in the link name', () => {
      const authedFetch = vi.fn();
      signInAs('ACCOUNTANT', authedFetch);
      writeKnown('c:u', { urgent: 2, attention: 0, followUp: 246 });
      render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
      const badge = within(alertsLink()).getByTestId('alerts-count');
      expect(badge.querySelector('[aria-hidden="true"]')).toHaveTextContent(/^2$/);
      expect(badge.querySelector('[aria-hidden="true"] > span')!.className).toContain('text-danger-700');
      expect(alertsLink()).toHaveAccessibleName('Alerts 2 urgent alerts, 248 open alerts');
      expect(authedFetch).not.toHaveBeenCalled();
    });

    it('with nothing urgent, what is worth a check, in amber', () => {
      signInAs('STOREKEEPER');
      writeKnown('c:u', { urgent: 0, attention: 1, followUp: 3 });
      render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
      const badge = within(alertsLink()).getByTestId('alerts-count');
      expect(badge.querySelector('[aria-hidden="true"] > span')!.className).toContain('text-warning-700');
      expect(alertsLink()).toHaveAccessibleName('Alerts 1 alert to check, 4 open alerts');
    });

    it('follow-ups alone raise no number (D-217)', () => {
      signInAs('STOREKEEPER');
      writeKnown('c:u', { urgent: 0, attention: 0, followUp: 246 });
      render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
      expect(screen.queryByTestId('alerts-count')).not.toBeInTheDocument();
    });

    it('no count when none are open, when nothing is known, or when the counts are another user\'s', () => {
      signInAs('MANAGEMENT');
      const { unmount } = render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
      expect(screen.queryByTestId('alerts-count')).not.toBeInTheDocument();
      unmount();
      writeKnown('c:u', { urgent: 0, attention: 0, followUp: 0 });
      const second = render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
      expect(screen.queryByTestId('alerts-count')).not.toBeInTheDocument();
      second.unmount();
      writeKnown('c:someone-else', { urgent: 3, attention: 0, followUp: 0 });
      render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
      expect(screen.queryByTestId('alerts-count')).not.toBeInTheDocument();
    });

    // M23: the markup is exported so the bottom bar shows the same count; the sidebar's text is unchanged through it.
    it('AlertsCountBadge keeps the accessible text on its own, under the test id it is given', () => {
      render(<MemoryRouter><a href="/alerts">Alerts<AlertsCountBadge counts={{ urgent: 1, attention: 0, followUp: 2 }} testId="probe-count" /></a></MemoryRouter>);
      const link = screen.getByRole('link');
      expect(link).toHaveAccessibleName('Alerts 1 urgent alert, 3 open alerts');
      const badge = within(link).getByTestId('probe-count');
      expect(badge).toHaveAttribute('data-urgent', 'true');
      expect(badge.querySelector('[aria-hidden="true"]')).toHaveTextContent('1');
    });

    it('AlertsCountBadge renders nothing when none are open', () => {
      const { container } = render(<AlertsCountBadge counts={{ urgent: 0, attention: 0, followUp: 0 }} testId="probe-count" />);
      expect(container).toBeEmptyDOMElement();
    });

    it('Arabic: the count in the link name in its plural form', async () => {
      await setLocale('ar');
      signInAs('STORES_MANAGER', vi.fn(async () => ({ count: 0 })));
      writeKnown('c:u', { urgent: 2, attention: 0, followUp: 0 });
      render(<MemoryRouter><AppNavLinks /></MemoryRouter>);
      const link = within(screen.getByRole('navigation')).getByRole('link', { name: /^التنبيهات/ });
      expect(link).toHaveAccessibleName('التنبيهات تنبيهان عاجلان');
    });
  });
});
