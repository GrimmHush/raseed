import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

/** How long RouteFocus waits for the new screen's h1 (a late chunk or a slow first fetch) before it gives up. */
export const ROUTE_FOCUS_TIMEOUT_MS = 3000;

/**
 * Focuses the screen's heading (`main h1`), making it focusable from script only (tabIndex -1). Returns whether
 * focus landed on it: a heading still hidden (a suspended screen) does not count, so the caller keeps waiting.
 */
export function focusMainHeading(): boolean {
  const heading = document.querySelector<HTMLElement>('main h1');
  if (!heading) return false;
  heading.tabIndex = -1;
  heading.focus();
  return document.activeElement === heading;
}

/**
 * After a navigation, moves focus to the new screen's h1, so a screen reader announces the screen and the next
 * Tab starts from its top. Mounted once per router (TenantApp, PlatformApp), never in AppShell, which remounts on
 * every route. The first render is the page load: focus is left to the browser. The h1 may arrive after the
 * pathname (a screen that shows it once its data loads), so a MutationObserver waits for it for up to
 * ROUTE_FOCUS_TIMEOUT_MS; if none appears, focus stays where it was.
 */
export function RouteFocus() {
  const { pathname } = useLocation();
  // A pathname ref, not a "first render" flag: StrictMode's replayed effect sees the same path and does nothing.
  const lastPath = useRef(pathname);

  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    if (focusMainHeading()) return;
    const observer = new MutationObserver(() => {
      if (focusMainHeading()) stop();
    });
    const timer = setTimeout(stop, ROUTE_FOCUS_TIMEOUT_MS);
    function stop() {
      observer.disconnect();
      clearTimeout(timer);
    }
    observer.observe(document.body, { childList: true, subtree: true });
    return stop;
  }, [pathname]);

  return null;
}
