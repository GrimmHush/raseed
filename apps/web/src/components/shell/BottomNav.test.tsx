import fs from 'node:fs';
import path from 'node:path';
import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { Role } from '@raseed/shared';
import { initI18n, setLocale } from '../../i18n';
import * as auth from '../../auth/AuthProvider';
import { clearKnown, writeKnown } from '../../auth/alertStore';
import { NAV_ENTRIES } from '../AppNav';
import { BOTTOM_NAV, BottomNav } from './BottomNav';

function signInAs(role: string, signedIn = true) {
  vi.spyOn(auth, 'useAuth').mockReturnValue({
    session: signedIn ? {
      accessToken: 't',
      user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: null },
      company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
    } : null,
    loading: false, restoring: false, offline: false, notice: null,
    signup: vi.fn(), login: vi.fn(), verifyMfa: vi.fn(), logout: vi.fn(),
    authedFetch: vi.fn(), updateSessionCompany: vi.fn(), acceptSession: vi.fn(), checkConnection: vi.fn(async () => true),
  });
}

function renderBar(role: string, { entry = '/', hidden = false }: { entry?: string; hidden?: boolean } = {}) {
  signInAs(role);
  return render(<MemoryRouter initialEntries={[entry]}><BottomNav hidden={hidden} /></MemoryRouter>);
}

const bar = () => screen.getByRole('navigation', { name: 'Quick links' });
const names = () => within(bar()).getAllByRole('link').map((a) => a.textContent ?? '');

describe('BottomNav', () => {
  beforeEach(async () => {
    localStorage.clear();
    clearKnown();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.restoreAllMocks());

  // D-192 ruling 1: four links per role, labels from NAV_ENTRIES ("Record" is short here, so that it fits).
  it.each([
    ['STOREKEEPER', ['Record', 'Transfers', 'Items', 'Alerts']],
    ['STORES_MANAGER', ['Dashboard', 'Record', 'Items', 'Alerts']],
    ['MANAGEMENT', ['Dashboard', 'Reports', 'Items', 'Alerts']],
    ['ACCOUNTANT', ['Reports', 'Items', 'Transfers', 'Alerts']],
  ])('each role gets its four links (%s)', (role, expected) => {
    renderBar(role!);
    expect(names()).toEqual(expected);
  });

  it('every bottom path is a nav entry the role may use', () => {
    for (const [role, paths] of Object.entries(BOTTOM_NAV)) {
      expect(paths, role).toHaveLength(4);
      for (const path of paths) {
        const entry = NAV_ENTRIES.find((e) => e.to === path);
        expect(entry, `${role} ${path}`).toBeDefined();
        // The bar never offers what the drawer hides from the role.
        expect(!entry!.roles || entry!.roles.includes(role), `${role} may use ${path}`).toBe(true);
      }
    }
    expect(Object.keys(BOTTOM_NAV).sort()).toEqual(Object.values(Role).sort());
  });

  it('points each link at its route, Dashboard at / only on the dashboard', () => {
    renderBar('STORES_MANAGER', { entry: '/items' });
    expect(within(bar()).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/', '/movements/new', '/items', '/alerts']);
    expect(within(bar()).getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current');
  });

  it('the alerts link carries the open count in its name', () => {
    signInAs('STOREKEEPER');
    writeKnown('c:u', { urgent: 2, attention: 1, followUp: 3 });
    render(<MemoryRouter><BottomNav hidden={false} /></MemoryRouter>);
    const alerts = within(bar()).getByRole('link', { name: /^Alerts/ });
    expect(alerts).toHaveAccessibleName('Alerts 2 urgent alerts, 6 open alerts');
    const badge = within(alerts).getByTestId('bottom-nav-alerts-count');
    expect(badge.querySelector('[aria-hidden="true"]')).toHaveTextContent('2');
    expect(badge.querySelector('[aria-hidden="true"] > span')!.className).toContain('text-danger-700');
  });

  it('no count when nothing is open', () => {
    signInAs('STOREKEEPER');
    writeKnown('c:u', { urgent: 0, attention: 0, followUp: 0 });
    render(<MemoryRouter><BottomNav hidden={false} /></MemoryRouter>);
    expect(screen.queryByTestId('bottom-nav-alerts-count')).not.toBeInTheDocument();
    const alerts = within(bar()).getByRole('link', { name: 'Alerts' });
    // No empty positioned wrapper either: the link holds its icon and its label, nothing else.
    expect(alerts.children).toHaveLength(2);
  });

  it('marks the current page', () => {
    renderBar('STOREKEEPER', { entry: '/items' });
    const items = within(bar()).getByRole('link', { name: 'Items' });
    expect(items).toHaveAttribute('aria-current', 'page');
    expect(items.className).toContain('text-brand-700');
    expect(within(bar()).getByRole('link', { name: 'Transfers' })).not.toHaveAttribute('aria-current');
  });

  it('is hidden from assistive tech while the drawer is open', () => {
    const { rerender } = renderBar('STOREKEEPER');
    expect(bar()).not.toHaveAttribute('aria-hidden');
    expect(bar()).not.toHaveAttribute('inert');
    rerender(<MemoryRouter><BottomNav hidden /></MemoryRouter>);
    expect(screen.queryByRole('navigation', { name: 'Quick links' })).toBeNull();
    const nav = document.querySelector('nav.bottom-nav')!;
    expect(nav).toHaveAttribute('aria-hidden', 'true');
    expect(nav).toHaveAttribute('inert');
  });

  it('is fixed at the foot below lg and gone from lg up', () => {
    renderBar('MANAGEMENT');
    expect(bar()).toHaveClass('bottom-nav', 'fixed', 'bottom-0', 'lg:hidden');
    for (const link of within(bar()).getAllByRole('link')) expect(link).toHaveClass('min-h-14');
  });

  // Review I1: a printed page is narrower than lg, so the bar's phone rules apply on paper, and a fixed element prints on
  // every page. jsdom applies no CSS, so the rule itself is pinned.
  it('is left off a printed page, with the room kept for it', () => {
    const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
    expect(css).toMatch(/@media print \{[^@]*\.bottom-nav \{\s*display: none;/);
    expect(css).toMatch(/@media print \{[^@]*\.bottom-nav-space \{\s*padding-block-end: 0;/);
  });

  it('labels the links in Arabic', async () => {
    await setLocale('ar');
    renderBar('STOREKEEPER');
    expect(screen.getByRole('navigation', { name: 'روابط سريعة' })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation')).getAllByRole('link').map((a) => a.textContent)).toEqual(
      ['تسجيل', 'التحويلات', 'الأصناف', 'التنبيهات'],
    );
  });

  it('renders nothing signed out', () => {
    signInAs('STOREKEEPER', false);
    const { container } = render(<MemoryRouter><BottomNav hidden={false} /></MemoryRouter>);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing for a role it does not know', () => {
    const { container } = renderBar('SOMETHING_ELSE');
    expect(container).toBeEmptyDOMElement();
  });
});
