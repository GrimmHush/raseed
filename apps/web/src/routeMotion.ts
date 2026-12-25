import { isValidElement, type ReactNode } from 'react';
import { matchRoutes, type createBrowserRouter, type RouteObject, type To } from 'react-router-dom';

type Router = ReturnType<typeof createBrowserRouter>;
type Preload = () => Promise<unknown>;

/** Screens a person leaves by finishing them: their `replace` to the app is a step the person took, so it moves too. */
const LEFT_BY_FINISHING = ['/login', '/signup'];

/** The chunk of the screen a route element shows: the first component with a `preload`, inside its guards. */
export function preloadOf(node: ReactNode): Preload | undefined {
  if (!isValidElement<{ children?: ReactNode }>(node)) return undefined;
  const { preload } = node.type as { preload?: Preload };
  return preload ?? preloadOf(node.props.children);
}

const still = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * M33 (D-216): going to another screen is a move, not a cut. The browser's own view transition does it (index.css has
 * the motion): the old page leaves, the new one arrives, and the sidebar's highlight slides to the new entry.
 *
 * The page is a still picture while a view transition waits for its new content, so the new screen's code is fetched
 * first, with the old screen still live; a line at the top of the page (`data-navigating`) says that it is on its way.
 * Meanwhile the last thing the person asked for wins: another link, or the browser's Back, drops the waiting move; a
 * filter written to the address does not.
 *
 * Only a change of screen moves: a filter in the address, a redirect nobody asked for and the browser's Back do not.
 * A browser without view transitions, and a person who asked for less motion, get the plain navigation.
 */
export function withRouteMotion(router: Router, routes: RouteObject[]): Router {
  if (typeof document.startViewTransition !== 'function') return router;
  const go = router.navigate.bind(router) as (to: number | To | null, options?: object) => Promise<void>;
  const { dataset } = document.documentElement;
  /** The move that waits for its code, and the screen it waits on. */
  let waiting: { from: string } | null = null;
  /** The move the browser is making now. */
  let moving: { path: string; done: Promise<void> } | null = null;
  const drop = () => {
    waiting = null;
    delete dataset.navigating;
  };
  // Back and Forward do not come through navigate().
  router.subscribe((state) => {
    if (waiting && state.location.pathname !== waiting.from) drop();
  });

  async function navigate(to: number | To | null, options: { replace?: boolean } = {}): Promise<void> {
    if (typeof to === 'number') {
      drop();
      return go(to);
    }
    const from = router.state.location.pathname;
    const path = typeof to === 'string' ? to.split(/[?#]/)[0] : to?.pathname;
    const elsewhere = path !== undefined && path.startsWith('/') && path !== from;
    if (!elsewhere && options.replace) return go(to, options);
    // Signing in asks for `/` twice (the form, and the login page once there is a session). Made again after the first had
    // begun to redirect an accountant to Reports, the second would call that off and leave the page empty.
    if (options.replace && moving && moving.path === path) return moving.done;
    drop();
    const finishing = options.replace && LEFT_BY_FINISHING.includes(from);
    if (!elsewhere || (options.replace && !finishing) || still()) return go(to, options);
    // Signed in: the form is already gone, so there is no live screen to wait on. The app shows its splash if it must.
    if (finishing) return move(path, to, options);

    const preload = preloadOf(matchRoutes(routes, path)?.at(-1)?.route.element);
    if (preload) {
      const mine = { from };
      waiting = mine;
      dataset.navigating = '';
      // A chunk that fails here is asked for again by the route itself, which knows what to do about it (lazyRoute).
      await preload().catch(() => undefined);
      if (waiting !== mine) return undefined;
      drop();
    }
    return move(path, to, options);
  }
  /**
   * Not the router's own `viewTransition` option: that one holds the still picture until the very address it went to has
   * been drawn, and an address that redirects at once (`/` for a storekeeper or an accountant) never is, so the page froze
   * until the browser gave up, four seconds later. Here the picture is taken as soon as the router has drawn what it has
   * (`flushSync`); a redirect after that changes the live page as it arrives.
   */
  function move(path: string, to: To | null, options: object): Promise<void> {
    const transition = document.startViewTransition(() => go(to, { ...options, flushSync: true }));
    // Rejects when the browser skips the motion (a hidden tab, a newer move): the change of screen itself went through.
    transition.ready.catch(() => undefined);
    const mine = { path, done: transition.updateCallbackDone };
    moving = mine;
    const over = () => { if (moving === mine) moving = null; };
    transition.updateCallbackDone.then(over, over);
    return mine.done;
  }

  router.navigate = navigate as Router['navigate'];
  return router;
}
