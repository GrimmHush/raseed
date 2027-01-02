import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Component, isValidElement, type ReactNode } from 'react';
import { MemoryRouter, RouterProvider, createMemoryRouter, matchRoutes, type RouteObject } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { App, AppRoutes, OFFLINE_SCREENS, RethrowRouteError, appRoutes, preloadOfflineRoutes, rootRoutes } from './App';
import { RequireAuth } from './auth/RequireAuth';
import { AuthProvider, useAuth } from './auth/AuthProvider';
import { NAV_ENTRIES } from './components/AppNav';
import { initI18n, setLocale } from './i18n';
import { db } from './offline/db';
import { COUNT, countSession, countView } from './test/stockCountFixtures';
import { reply, stubApi } from './test/stubApi';
import { HOME_H1 } from './test/roleHome';
import { seedReference, seedSnapshot } from './test/offlineFixtures';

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
    expect(isRealRoute('/movements')).toBe(true); // M38: beside /movements/new
    expect(isRealRoute('/imports')).toBe(true);
    expect(isRealRoute('/imports/guide')).toBe(true);
    expect(isRealRoute('/assets/a1')).toBe(true);
    expect(isRealRoute('/account/password')).toBe(true);
    expect(isRealRoute('/terms')).toBe(true); // M17c Task 3: public
    expect(isRealRoute('/terms/2027-01-01')).toBe(true);
    expect(isRealRoute('/privacy')).toBe(true); // M31 Task 1: public
    expect(isRealRoute('/refunds')).toBe(true);
    expect(isRealRoute('/ar')).toBe(true); // M19 T2: the Arabic landing
    expect(isRealRoute('/no/such/page')).toBe(false);
  });
});

/** The innermost element under a route's guards: the screen it opens. */
function screenOf(node: ReactNode): unknown {
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
  return node.props.children === undefined ? node.type : screenOf(node.props.children);
}

describe('offline screens (M12 Task 2)', () => {
  it('preloads exactly the screens whose route is marked offlineOk', () => {
    const offlineOk = appRoutes
      .map((route) => route.element)
      .filter((element) => isValidElement<{ offlineOk?: boolean }>(element) && element.type === RequireAuth && element.props.offlineOk === true)
      .map(screenOf);
    // Control: the walk finds the six screens D-046, M8 and D-240 mark, not an empty list.
    expect(offlineOk).toHaveLength(7);
    expect(new Set(offlineOk)).toEqual(new Set(OFFLINE_SCREENS));
  });

  it('fetches each offline chunk once, when the browser is idle', () => {
    const idle = vi.fn((run: () => void) => { run(); return 1; });
    vi.stubGlobal('requestIdleCallback', idle);
    const preloads = OFFLINE_SCREENS.map((screen) => vi.spyOn(screen, 'preload').mockResolvedValue({}));
    preloadOfflineRoutes();
    preloadOfflineRoutes();
    expect(idle).toHaveBeenCalledTimes(1);
    for (const preload of preloads) expect(preload).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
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

  it('shows the landing page, not the login screen, at / when signed out', async () => {
    stubApi({ '/auth/refresh': reply(401, { code: 'UNAUTHENTICATED' }) });
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/']}><AppRoutes /></MemoryRouter>
      </AuthProvider>,
    );
    expect(await screen.findByRole('heading', { name: "Know what's in every site store, right now.", level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Log in', level: 1 })).not.toBeInTheDocument();
  });

  it('shows the landing page at an unknown path when signed out (the catch-all goes to /)', async () => {
    stubApi({ '/auth/refresh': reply(401, { code: 'UNAUTHENTICATED' }) });
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/no-such-page']}><AppRoutes /></MemoryRouter>
      </AuthProvider>,
    );
    expect(await screen.findByRole('heading', { name: "Know what's in every site store, right now.", level: 1 })).toBeInTheDocument();
  });

  it('says the page was not found at an unknown path when signed in, with a way home (M34)', async () => {
    stubApi({ '/auth/refresh': reply(200, {
      accessToken: 't',
      user: { id: 'u', name: 'Saif', role: 'MANAGEMENT', locale: 'en', homeProjectId: null },
      company: { id: 'c', name: 'Co', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
    }) });
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/no-such-page']}><AppRoutes /></MemoryRouter>
      </AuthProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'Page not found', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to the home page' })).toHaveAttribute('href', '/');
  });

  it('still sends a signed-out visitor from a protected route to the login screen', async () => {
    stubApi({ '/auth/refresh': reply(401, { code: 'UNAUTHENTICATED' }) });
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/items']}><AppRoutes /></MemoryRouter>
      </AuthProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'Log in', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: "Know what's in every site store, right now." })).not.toBeInTheDocument();
  });

  it.each(['STOREKEEPER', 'ACCOUNTANT'])('sends %s from the projects settings home (D-100)', async (role) => {
    open(role);
    expect(await screen.findByRole('heading', { name: HOME_H1[role]!, level: 1 })).toBeInTheDocument();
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

  it.each(['STOREKEEPER', 'ACCOUNTANT', 'MANAGEMENT'])('storekeeper sees no list management: %s is sent home (D-100)', async (role) => {
    openLists(role);
    expect(await screen.findByRole('heading', { name: HOME_H1[role]!, level: 1 })).toBeInTheDocument();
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

  it.each(['STOREKEEPER', 'ACCOUNTANT'])('sends %s from the users settings home (D-100)', async (role) => {
    openUsers(role);
    expect(await screen.findByRole('heading', { name: HOME_H1[role]!, level: 1 })).toBeInTheDocument();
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

  it.each(['STOREKEEPER', 'ACCOUNTANT', 'MANAGEMENT'])('sends %s from the add-item form home (D-100)', async (role) => {
    openAt(role, '/items/new');
    expect(await screen.findByRole('heading', { name: HOME_H1[role]!, level: 1 })).toBeInTheDocument();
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

  it.each(['ACCOUNTANT', 'MANAGEMENT'])('sends %s from movement entry home (D-100)', async (role) => {
    // The API refuses these roles' writes (section 4); the screen is not theirs to open.
    openMovements(role);
    expect(await screen.findByRole('heading', { name: HOME_H1[role]!, level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Record movement', level: 1 })).not.toBeInTheDocument();
  });

  it.each(['STOREKEEPER', 'STORES_MANAGER'])('lets %s open movement entry', async (role) => {
    openMovements(role);
    expect(await screen.findByRole('heading', { name: 'Record movement', level: 1 })).toBeInTheDocument();
  });
});

describe('forced change of a temporary password (M8 Task 10)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('ar');
  });
  afterEach(() => vi.unstubAllGlobals());

  const flagged = (role = 'STOREKEEPER') => reply(200, {
    accessToken: 't',
    user: { id: 'u', name: 'Amina', role, locale: 'ar', homeProjectId: null, mustChangePassword: true },
    company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'ar', timezone: 'Africa/Nairobi' },
  });

  const session = (role: string) =>
    reply(200, {
      accessToken: 't',
      user: { id: 'u', name: 'Saif', role, locale: 'ar', homeProjectId: null },
      company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'ar' },
    });

  it.each(['/items', '/', '/settings/users', '/movements/new', '/sync'])('sends a user who must change the password from %s to the change screen, with no navigation', async (path) => {
    stubApi({ '/auth/refresh': flagged('MANAGEMENT') });
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter>
      </AuthProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'تغيير كلمة المرور المؤقتة', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  });

  it('flags the session when any query answers 403 PASSWORD_CHANGE_REQUIRED, and sends the user to the change screen', async () => {
    stubApi({
      '/auth/refresh': session('MANAGEMENT'),
      '/projects': reply(403, { code: 'PASSWORD_CHANGE_REQUIRED' }),
    });
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/settings/projects']}><AppRoutes /></MemoryRouter>
      </AuthProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'تغيير كلمة المرور المؤقتة', level: 1 })).toBeInTheDocument();
  });

  it('a 403 FORBIDDEN is not the password gate: the session is not flagged', async () => {
    stubApi({
      '/auth/refresh': session('MANAGEMENT'),
      '/projects': reply(403, { code: 'FORBIDDEN' }),
    });
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/settings/projects']}><AppRoutes /></MemoryRouter>
      </AuthProvider>,
    );
    expect(await screen.findByRole('heading', { name: 'المشاريع', level: 1 })).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole('heading', { name: 'تغيير كلمة المرور المؤقتة', level: 1 })).not.toBeInTheDocument();
  });

});

describe('offline mode routes (D-046)', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
    localStorage.setItem('raseed.deviceId', 'device-1');
    await db.session.bulkPut([
      { key: 'deviceId', value: 'device-1' },
      {
        key: 'snapshot',
        value: {
          user: { id: 'u', name: 'Saif', role: 'STOREKEEPER', locale: 'en', homeProjectId: 'p1' },
          company: { id: 'c', name: 'Nairobi Contractors Ltd', defaultLocale: 'en', timezone: 'Africa/Nairobi' },
          deviceId: 'device-1',
          savedAt: '2026-12-04T08:00:00.000Z',
        },
      },
    ]);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
  });
  afterEach(() => vi.unstubAllGlobals());

  const openOffline = (path: string) => render(
    <AuthProvider>
      <MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter>
    </AuthProvider>,
  );

  // D-100: the snapshot is a storekeeper's, whose `/` is the entry screen, which opens offline.
  it('opens the entry screen at / for an offline storekeeper (D-100)', async () => {
    openOffline('/');
    expect(await screen.findByRole('heading', { name: 'Record movement', level: 1 })).toBeInTheDocument();
  });

  it('shows "needs connection" at / for offline management (the dashboard)', async () => {
    const row = await db.session.get('snapshot');
    const snapshot = row!.value as { user: Record<string, unknown> };
    await db.session.put({ key: 'snapshot', value: { ...snapshot, user: { ...snapshot.user, role: 'MANAGEMENT' } } });
    openOffline('/');
    expect(await screen.findByRole('heading', { name: 'Needs a connection', level: 1 })).toBeInTheDocument();
  });

  it.each(['/reports', '/transfers/new', '/movements/m1/correct', '/items'])('shows "needs connection" at %s', async (path) => {
    openOffline(path);
    expect(await screen.findByRole('heading', { name: 'Needs a connection', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Record a movement' })).toHaveAttribute('href', '/movements/new');
    expect(screen.getByRole('link', { name: 'Incoming transfers' })).toHaveAttribute('href', '/transfers');
  });

  it.each(['ACCOUNTANT', 'MANAGEMENT'])('offers %s no movement link, which their role could not open (T3-e)', async (role) => {
    const row = await db.session.get('snapshot');
    const snapshot = row!.value as { user: Record<string, unknown> };
    await db.session.put({ key: 'snapshot', value: { ...snapshot, user: { ...snapshot.user, role } } });
    openOffline('/reports');
    expect(await screen.findByRole('heading', { name: 'Needs a connection', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Record a movement' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Incoming transfers' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Waiting to sync' })).toHaveAttribute('href', '/sync');
  });

  it('shows "needs connection" in Arabic too', async () => {
    await setLocale('ar');
    openOffline('/reports');
    expect(await screen.findByRole('heading', { name: 'يتطلب اتصالًا بالإنترنت', level: 1 })).toBeInTheDocument();
  });

  it('sends a snapshot user who must change the password to the change screen, even offline', async () => {
    const row = await db.session.get('snapshot');
    const snapshot = row!.value as { user: Record<string, unknown> };
    await db.session.put({ key: 'snapshot', value: { ...snapshot, user: { ...snapshot.user, mustChangePassword: true } } });
    openOffline('/movements/new');
    expect(await screen.findByRole('heading', { name: 'Change your temporary password', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Connect to the internet to change your password.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Record movement', level: 1 })).not.toBeInTheDocument();
  });

  it('lets movement entry open', async () => {
    openOffline('/movements/new');
    expect(await screen.findByRole('heading', { name: 'Record movement', level: 1 })).toBeInTheDocument();
  });

  it('lets the sync page open', async () => {
    openOffline('/sync');
    expect(await screen.findByRole('heading', { name: 'Sync', level: 1 })).toBeInTheDocument();
  });

  it('lets the transfers list open, as the cached incoming transfers (fix round 1)', async () => {
    openOffline('/transfers');
    expect(await screen.findByRole('heading', { name: 'Incoming transfers', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Needs a connection', level: 1 })).not.toBeInTheDocument();
  });

  it('keeps one live region above the routes: the same node across a navigation (R14)', async () => {
    window.history.pushState({}, '', '/reports');
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Needs a connection', level: 1 })).toBeInTheDocument();
    const [region] = screen.getAllByTestId('live-announcer');
    expect(screen.getAllByTestId('live-announcer')).toHaveLength(1);
    // The shell remounts on this navigation; the region, mounted in TenantApp, must not.
    await userEvent.click(screen.getByRole('link', { name: 'Record a movement' }));
    expect(await screen.findByRole('heading', { name: 'Record movement', level: 1 })).toBeInTheDocument();
    expect(screen.getAllByTestId('live-announcer')).toHaveLength(1);
    expect(screen.getByTestId('live-announcer')).toBe(region);
    window.history.pushState({}, '', '/');
  });

  it('asks before a nav link leaves a typed movement, through the real App and its data router (M22 Task 5)', async () => {
    await seedReference();
    await seedSnapshot('STOREKEEPER');
    window.history.pushState({}, '', '/movements/new');
    render(<App />);
    fireEvent.change(await screen.findByLabelText(/^Quantity/), { target: { value: '4' } });
    await userEvent.click(screen.getAllByRole('link', { name: 'Transfers' })[0]!);
    expect(await screen.findByRole('dialog', { name: 'Leave this page?' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Leave without saving' }));
    expect(await screen.findByRole('heading', { name: 'Incoming transfers', level: 1 })).toBeInTheDocument();
    window.history.pushState({}, '', '/');
  });

  it('lets a transfer open', async () => {
    openOffline('/transfers/t1');
    // The header shows the snapshot's company once the session settled; the page itself is Task 5's.
    expect(await screen.findByText('Nairobi Contractors Ltd')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Needs a connection', level: 1 })).not.toBeInTheDocument();
  });
});

/** Stands in for React's root: whatever reaches it is what the page's global error handler (Sentry) sees today. */
class Outer extends Component<{ children: ReactNode }, { error: unknown }> {
  override state: { error: unknown } = { error: null };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  override render() {
    return this.state.error ? <p>reached the root: {String((this.state.error as Error).message)}</p> : this.props.children;
  }
}

function Crash(): never {
  throw new Error('render crash');
}

describe('a render crash under the data router (M22 Task 5)', () => {
  const crashUnder = (route: RouteObject) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const router = createMemoryRouter([route], { initialEntries: ['/x'] });
    render(<Outer><RouterProvider router={router} /></Outer>);
  };
  afterEach(() => vi.restoreAllMocks());

  it('reaches the root as it did under BrowserRouter, not the router\'s own error screen', () => {
    crashUnder({ path: '*', element: <Crash />, errorElement: <RethrowRouteError /> });
    expect(screen.getByText('reached the root: render crash')).toBeInTheDocument();
    expect(screen.queryByText('Unexpected Application Error!')).not.toBeInTheDocument();
  });

  it('is the error element of both root routes', () => {
    expect(rootRoutes.map((r) => r.path)).toEqual(['/platform/*', '*']);
    for (const route of rootRoutes) expect(isValidElement(route.errorElement) && route.errorElement.type).toBe(RethrowRouteError);
  });

  it('control: without the rethrow the router keeps the error to itself', () => {
    crashUnder({ path: '*', element: <Crash /> });
    expect(screen.getByText('Unexpected Application Error!')).toBeInTheDocument();
    expect(screen.queryByText(/reached the root/)).not.toBeInTheDocument();
  });
});

describe('a lost signal on an open screen', () => {
  beforeEach(async () => {
    localStorage.clear();
    await initI18n();
    await setLocale('en');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the count sheet, and what is typed on it, when the server goes out of reach (D-243)', async () => {
    const gone = () => Promise.reject(new TypeError('offline'));
    stubApi({
      '/auth/refresh': countSession('STOREKEEPER'),
      [`/stock-counts/${COUNT}`]: reply(200, countView()),
      [`/stock-counts/${COUNT}/lines`]: gone,
      '/health/live': gone,
    });
    const Mode = () => <output data-testid="mode">{useAuth().offline ? 'offline' : 'online'}</output>;
    render(<AuthProvider><Mode /><MemoryRouter initialEntries={[`/stock-counts/${COUNT}`]}><AppRoutes /></MemoryRouter></AuthProvider>);
    fireEvent.change(await screen.findByRole('textbox', { name: /CEM-01/ }), { target: { value: '97' } });
    fireEvent.blur(screen.getByRole('textbox', { name: /CEM-01/ }));
    // Two failed pings, about 3 s apart, make it offline mode.
    await waitFor(() => expect(screen.getByTestId('mode')).toHaveTextContent('offline'), { timeout: 8000 });
    expect(screen.getByRole('textbox', { name: /CEM-01/ })).toHaveValue('97');
    expect(screen.getByRole('button', { name: 'Save 1 count' })).toBeInTheDocument();
  }, 15000);
});
