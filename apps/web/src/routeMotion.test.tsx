import { act, render, screen, waitFor } from '@testing-library/react';
import { createMemoryRouter, Navigate, RouterProvider, type RouteObject } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appRoutes } from './App';
import { lazyRoute } from './lazyRoute';
import { preloadOf, withRouteMotion } from './routeMotion';

type Router = Parameters<typeof withRouteMotion>[0];

/** jsdom has no view transitions. This one runs its update at once, as a browser does after it took the old picture. */
const startViewTransition = vi.fn((update: () => unknown) => {
  const done = Promise.resolve(update()).then(() => undefined);
  return { finished: done, ready: done, updateCallbackDone: done, skipTransition: () => undefined };
});
const navigating = () => 'navigating' in document.documentElement.dataset;

describe('withRouteMotion', () => {
  let release: (() => void) | undefined;
  const slowRoute = () => {
    const Slow = lazyRoute(() => new Promise<{ Slow: () => JSX.Element }>((resolve) => { release = () => resolve({ Slow: () => <h1>Slow</h1> }); }), 'Slow');
    return <section><Slow /></section>;
  };
  const table = (): RouteObject[] => [
    { path: '/', element: <h1>Home</h1> },
    { path: '/login', element: <h1>Login</h1> },
    { path: '/redirects-on', element: <Navigate to="/next" replace /> },
    { path: '/redirects', element: <Navigate to="/login" replace /> },
    { path: '/next', element: <h1>Next</h1> },
    { path: '/slow', element: slowRoute() },
  ];
  const start = (at: string) => {
    const routes = table(); // a fresh chunk, not loaded yet, for each test
    const router = createMemoryRouter(routes, { initialEntries: [at] }) as Router;
    const moving = withRouteMotion(router, routes);
    render(<RouterProvider router={moving} />);
    return moving;
  };

  beforeEach(() => {
    startViewTransition.mockClear();
    Object.defineProperty(document, 'startViewTransition', { value: startViewTransition, configurable: true });
  });
  afterEach(() => {
    Reflect.deleteProperty(document, 'startViewTransition');
    vi.unstubAllGlobals();
  });

  it('moves to another screen in a view transition', async () => {
    const router = start('/');
    await act(() => router.navigate('/next'));
    expect(await screen.findByRole('heading', { name: 'Next' })).toBeInTheDocument();
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(navigating()).toBe(false);
  });

  it('keeps the old screen live, and says so, until the code of the new one is here', async () => {
    const router = start('/');
    let going: Promise<void> | undefined;
    act(() => { going = router.navigate('/slow') as Promise<void>; });
    expect(navigating()).toBe(true);
    expect(startViewTransition).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Home' })).toBeInTheDocument();
    await act(async () => { release!(); await going; });
    expect(await screen.findByRole('heading', { name: 'Slow' })).toBeInTheDocument();
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(navigating()).toBe(false);
  });

  describe('while the code of the next screen is on its way', () => {
    let router: Router;
    const settle = async () => { await act(async () => { release!(); await Promise.resolve(); }); await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
    beforeEach(async () => {
      router = start('/');
      await act(() => router.navigate('/next'));
      startViewTransition.mockClear();
      act(() => { void router.navigate('/slow'); });
      expect(navigating()).toBe(true);
    });

    it('Back wins: nobody is pulled on to the screen they left', async () => {
      await act(() => router.navigate(-1));
      await waitFor(() => expect(router.state.location.pathname).toBe('/'));
      expect(navigating()).toBe(false);
      await settle();
      expect(router.state.location.pathname).toBe('/');
    });

    it('another link wins', async () => {
      await act(() => router.navigate('/login'));
      await settle();
      expect(router.state.location.pathname).toBe('/login');
      expect(navigating()).toBe(false);
    });

    it('the link of the screen one is on means: stay', async () => {
      await act(() => router.navigate('/next'));
      expect(navigating()).toBe(false);
      await settle();
      expect(router.state.location.pathname).toBe('/next');
    });

    it('a filter written to the address does not drop it', async () => {
      await act(() => router.navigate('/next?from=x', { replace: true }));
      expect(navigating()).toBe(true);
      await settle();
      await waitFor(() => expect(router.state.location.pathname).toBe('/slow'));
      expect(navigating()).toBe(false);
    });
  });

  it.each([
    ['a filter in the address', '/next', '/next?from=2026-12-01', undefined],
    ['a redirect', '/next', '/', { replace: true }],
  ])('%s does not move', async (_, at, to, options) => {
    const router = start(at);
    await act(() => router.navigate(to, options));
    await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe(to));
    expect(startViewTransition).not.toHaveBeenCalled();
  });

  it('signing in moves, though it replaces the login page', async () => {
    const router = start('/login');
    await act(() => router.navigate('/', { replace: true }));
    expect(startViewTransition).toHaveBeenCalledTimes(1);
  });

  it('a screen that redirects at once does not hold the picture', async () => {
    const router = start('/next');
    await act(() => router.navigate('/redirects'));
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    // The browser holds the page still until the update settles: it did, though /redirects itself was never drawn.
    await startViewTransition.mock.results[0]!.value.updateCallbackDone;
    expect(await screen.findByRole('heading', { name: 'Login' })).toBeInTheDocument();
  });

  it('signing in asks for the app twice, and the second does not call off the redirect the first began', async () => {
    // As a browser does: the update runs a frame after it was asked for.
    startViewTransition.mockImplementation((update: () => unknown) => {
      const done = new Promise((r) => setTimeout(r, 10)).then(() => update()).then(() => undefined);
      return { finished: done, ready: done, updateCallbackDone: done, skipTransition: () => undefined };
    });
    const router = start('/login');
    await act(() => Promise.all([router.navigate('/redirects-on', { replace: true }), router.navigate('/redirects-on', { replace: true })]));
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('heading', { name: 'Next' })).toBeInTheDocument();
  });

  it('a person who asked for less motion gets the plain navigation', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const router = start('/');
    await act(() => router.navigate('/next'));
    expect(await screen.findByRole('heading', { name: 'Next' })).toBeInTheDocument();
    expect(startViewTransition).not.toHaveBeenCalled();
  });

  it('a browser without view transitions keeps its router as it is', () => {
    Reflect.deleteProperty(document, 'startViewTransition');
    const routes = table();
    const router = createMemoryRouter(routes) as Router;
    const own = router.navigate;
    expect(withRouteMotion(router, routes).navigate).toBe(own);
  });

  it('finds the chunk of every lazy screen in the route table, inside its guards', () => {
    const without = appRoutes.filter((route) => !preloadOf(route.element)).map((route) => route.path);
    // Login is in the first download, /ar is reached by its own address, and * is a redirect.
    expect(without).toEqual(['/login', '/ar', '*']);
  });
});
