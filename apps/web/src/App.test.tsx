import { render, screen } from '@testing-library/react';
import { MemoryRouter, matchRoutes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes, appRoutes } from './App';
import { AuthProvider } from './auth/AuthProvider';
import { NAV_ENTRIES } from './components/AppNav';
import { initI18n, setLocale } from './i18n';
import { reply, stubApi } from './test/stubApi';

/**
 * Nav links whose route a later task has not registered yet. Each task REMOVES its
 * own entry here when it adds its route to appRoutes. The test below fails on a
 * nav link with no route that is not listed (so a forgotten route cannot hide) and
 * on a listed entry that is already registered (so it cannot be left behind).
 * The branch review checks that this array is empty.
 */
const KNOWN_PENDING: string[] = [];

const isRealRoute = (path: string) => matchRoutes(appRoutes, path)?.at(-1)?.route.path !== '*';

describe('navigation targets', () => {
  it('every nav link resolves to a registered route, apart from the listed pending ones', () => {
    const unregistered = NAV_ENTRIES.map((e) => e.to).filter((to) => !isRealRoute(to));
    expect(unregistered.sort()).toEqual([...KNOWN_PENDING].sort());
  });

  it('registers the correct and request-edit screens', () => {
    expect(isRealRoute('/movements/m1/correct')).toBe(true);
    expect(isRealRoute('/movements/m1/request-edit')).toBe(true);
  });

  it('tells a registered route from a missing one', () => {
    // Controls: without these the test above passes if isRealRoute is always true or always false.
    expect(isRealRoute('/settings/projects')).toBe(true);
    expect(isRealRoute('/plan')).toBe(true);
    expect(isRealRoute('/assets')).toBe(true);
    expect(isRealRoute('/reports')).toBe(true);
    expect(isRealRoute('/imports')).toBe(true);
    expect(isRealRoute('/imports/guide')).toBe(true);
    expect(isRealRoute('/assets/a1')).toBe(true);
    expect(isRealRoute('/no/such/page')).toBe(false);
  });
});

describe('route guards', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  const session = (role: string) =>
    reply(200, {
      accessToken: 't',
      user: { id: 'u', name: 'Saif', role, locale: 'en', homeProjectId: null },
      company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en' },
    });

  const open = (role: string) => {
    stubApi({
      '/auth/refresh': session(role),
      '/projects': reply(200, { projects: [], usage: { used: 0, max: 3 } }),
    });
    return render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/settings/projects']}><AppRoutes /></MemoryRouter>
      </AuthProvider>,
    );
  };

  it.each(['STOREKEEPER', 'ACCOUNTANT'])('sends %s from the projects settings to the dashboard', async (role) => {
    open(role);
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Projects', level: 1 })).not.toBeInTheDocument();
  });

  it.each(['MANAGEMENT', 'STORES_MANAGER'])('lets %s open the projects settings', async (role) => {
    open(role);
    expect(await screen.findByRole('heading', { name: 'Projects', level: 1 })).toBeInTheDocument();
  });

  const LISTS_PATH = '/settings/projects/11111111-1111-4111-8111-111111111111/lists';
  const openLists = (role: string) => {
    stubApi({
      '/auth/refresh': session(role),
      '/projects': reply(200, { projects: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Westlands Tower', status: 'ACTIVE' }] }),
      [LISTS_PATH.replace('/settings', '')]: reply(200, { BLOCK: [], FLOOR: [], ELEMENT: [] }),
    });
    return render(
      <AuthProvider>
        <MemoryRouter initialEntries={[LISTS_PATH]}><AppRoutes /></MemoryRouter>
      </AuthProvider>,
    );
  };

  it.each(['STOREKEEPER', 'ACCOUNTANT', 'MANAGEMENT'])('storekeeper sees no list management: %s is sent to the dashboard', async (role) => {
    openLists(role);
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Westlands Tower/ })).not.toBeInTheDocument();
  });

  it("lets a STORES_MANAGER open a project's lists", async () => {
    openLists('STORES_MANAGER');
    expect(await screen.findByRole('heading', { name: /Westlands Tower/, level: 1 })).toBeInTheDocument();
  });

  const openUsers = (role: string) => {
    stubApi({
      '/auth/refresh': session(role),
      '/projects': reply(200, { projects: [], usage: { used: 0, max: 3 } }),
      '/users': reply(200, { users: [], seats: null }),
    });
    return render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/settings/users']}><AppRoutes /></MemoryRouter>
      </AuthProvider>,
    );
  };

  it.each(['STOREKEEPER', 'ACCOUNTANT'])('sends %s from the users settings to the dashboard', async (role) => {
    openUsers(role);
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Users', level: 1 })).not.toBeInTheDocument();
  });

  it.each(['MANAGEMENT', 'STORES_MANAGER'])('lets %s open the users settings', async (role) => {
    openUsers(role);
    expect(await screen.findByRole('heading', { name: 'Users', level: 1 })).toBeInTheDocument();
  });

  const openAt = (role: string, path: string) => {
    stubApi({
      '/auth/refresh': session(role),
      '/catalog/categories': reply(200, []),
      '/catalog/items': reply(200, { items: [], nextCursor: null }),
    });
    return render(
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter>
      </AuthProvider>,
    );
  };

  it.each(['STOREKEEPER', 'ACCOUNTANT', 'MANAGEMENT'])('sends %s from the add-item form to the dashboard', async (role) => {
    openAt(role, '/items/new');
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Add item', level: 1 })).not.toBeInTheDocument();
  });

  it('lets STORES_MANAGER open the add-item form', async () => {
    openAt('STORES_MANAGER', '/items/new');
    expect(await screen.findByRole('heading', { name: 'Add item', level: 1 })).toBeInTheDocument();
  });

  it.each(['STOREKEEPER', 'ACCOUNTANT', 'MANAGEMENT', 'STORES_MANAGER'])('lets %s read the item catalog', async (role) => {
    openAt(role, '/items');
    expect(await screen.findByRole('heading', { name: 'Items', level: 1 })).toBeInTheDocument();
  });

  const openMovements = (role: string) => {
    stubApi({
      '/auth/refresh': session(role),
      '/projects': reply(200, { projects: [] }),
    });
    return render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/movements/new']}><AppRoutes /></MemoryRouter>
      </AuthProvider>,
    );
  };

  it.each(['ACCOUNTANT', 'MANAGEMENT'])('sends %s from movement entry to the dashboard', async (role) => {
    // The API refuses these roles' writes (section 4); the screen is not theirs to open.
    openMovements(role);
    expect(await screen.findByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Record movement', level: 1 })).not.toBeInTheDocument();
  });

  it.each(['STOREKEEPER', 'STORES_MANAGER'])('lets %s open movement entry', async (role) => {
    openMovements(role);
    expect(await screen.findByRole('heading', { name: 'Record movement', level: 1 })).toBeInTheDocument();
  });
});
