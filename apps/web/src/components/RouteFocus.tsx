import { useEffect, useRef } from 'react';
import { NavigationType, useLocation, useNavigationType } from 'react-router-dom';

/** How long RouteFocus waits for the new screen's h1 (a late chunk or a slow first fetch) before it gives up. */
export const ROUTE_FOCUS_TIMEOUT_MS = 3000;

/**
 * Focuses the screen's heading (`main h1`), making it focusable from script only (tabIndex -1). Returns whether
 * focus landed on it: a heading still hidden (a suspended screen) does not count, so the caller keeps waiting.
 */
export function focusMainHeading(): boolean {
  const heading = document.querySelector<HTMLElement>('main h1');
  // M22 T15: the shell holds its content hidden on the first load; the wait goes on until it shows.
  if (!heading || heading.closest('[hidden]')) return false;
  heading.tabIndex = -1;
  heading.focus();
  return document.activeElement === heading;
}

/**
 * After a navigation, moves focus to the new screen's h1, so a screen reader announces the screen and the next
 * Tab starts from its top. Mounted once per router (TenantApp, PlatformApp), never in AppShell, which remounts on
 * every route. The h1 may arrive after the pathname (a screen that shows it once its data loads), so a
 * MutationObserver waits for it for up to ROUTE_FOCUS_TIMEOUT_MS; if none appears, focus stays where it was.
 *
 * The page load is left to the browser: the first location, and every `replace` redirect chained from it before
 * the user has done anything (R22: HomeGate's role landing once the session restores, RequireAuth to /login, the
 * catch-all to /, a token stripped from the address bar). Moving focus then would draw a focus ring nobody asked
 * for. The user has acted once they press a key or a pointer, or once a push or a history step happens; from then
 * on a `replace` counts too (sign-in's `navigate('/', { replace: true })` and the landing it chains to).
 *
 * While it waits for a late h1, a user who has moved focus to a control of their own keeps it.
 */
export function RouteFocus() {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  // A pathname ref, not a "first render" flag: StrictMode's replayed effect sees the same path and does nothing.
  const lastPath = useRef(pathname);
  const userActed = useRef(false);
  // Read through a ref, so the type alone changing (a same-path search-param replace) does not cancel a wait.
  const lastType = useRef(navigationType);
  useEffect(() => { lastType.current = navigationType; }, [navigationType]);

  useEffect(() => {
    const acted = () => { userActed.current = true; };
    document.addEventListener('keydown', acted, true);
    document.addEventListener('pointerdown', acted, true);
    return () => {
      document.removeEventListener('keydown', acted, true);
      document.removeEventListener('pointerdown', acted, true);
    };
  }, []);

  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    if (lastType.current !== NavigationType.Replace) userActed.current = true;
    else if (!userActed.current) return;
    // A new screen starts at its top (M33): without this it opened as far down as the last one was scrolled. The browser's
    // Back keeps its own place, and an address with a fragment goes to it.
    if (lastType.current !== NavigationType.Pop && !window.location.hash) document.documentElement.scrollTop = 0;
    if (focusMainHeading()) return;
    const before = document.activeElement;
    const observer = new MutationObserver(() => {
      // The user went somewhere meanwhile (the control they left may have unmounted, which drops focus to body).
      const now = document.activeElement;
      if (now !== before && now !== document.body) stop();
      else if (focusMainHeading()) stop();
    });
    const timer = setTimeout(stop, ROUTE_FOCUS_TIMEOUT_MS);
    function stop() {
      observer.disconnect();
      clearTimeout(timer);
    }
    // `hidden` too: the shell's first-load hold ends by removing it (M22 T15).
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    return stop;
  }, [pathname]);

  return null;
}
