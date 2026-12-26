import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { Menu, Search } from 'lucide-react';
import { COMPANY_WIDE_ROLES, type RoleValue } from '@raseed/shared';
import { useAuth } from '../../auth/AuthProvider';
import { AlertWatch } from '../AlertWatch';
import { DecisionNotice } from '../DecisionNotice';
import { InstallNotice } from '../InstallNotice';
import { MfaNudgeBanner } from '../MfaNudgeBanner';
import { NewsNotice } from '../NewsNotice';
import { SubscriptionBanner } from '../SubscriptionBanner';
import { SupportDialog } from '../LazySupportDialog';
import { SyncIndicator } from '../SyncIndicator';
import { MaintenanceBanner } from '../MaintenanceBanner';
import { UpdateBanner } from '../UpdateBanner';
import { UrgentNotice } from '../UrgentNotice';
import { VerificationBanner } from '../VerificationBanner';
import { TermsNotice } from '../TermsNotice';
import { LoadingStatus } from '../ui/LoadingStatus';
import { adoptDeviceTheme } from '../../theme/themeStore';
import { setScreenReady } from '../../tour/tourStore';
import { AccountMenu } from './AccountMenu';
import { BottomNav } from './BottomNav';
import { BrandMark } from './BrandMark';
import { GlobalSearchDialog } from './GlobalSearchDialog';
import { useHomeProjectName } from './HomeProject';
import { MobileDrawer } from './MobileDrawer';
import { Sidebar } from './Sidebar';
import { useShellSettled } from './useShellSettled';

/**
 * Every signed-in screen's frame: a sidebar at lg and up, a menu button, a drawer and the bottom bar below it, the top
 * bar controls, the banners, then the route's own <main>. (The offline screens use it too: nothing in it
 * needs the network.)
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation('common');
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  // M18 Task 10: held here, not in the drawer, whose content unmounts as it closes.
  const [supportOpen, setSupportOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const role = useAuth().session?.user.role;
  const companyWide = role !== undefined && COMPANY_WIDE_ROLES.includes(role as RoleValue);
  const menuRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  // From TenantApp's HomeProjectProvider: read once per session, so the chip is there on the first paint of every route.
  const projectName = useHomeProjectName();
  // M22 T15: on the first signed-in load the content area waits for the reads that raise the banners (capped), so the
  // banners and the page appear in one frame instead of the banners pushing the page down.
  const settled = useShellSettled();
  useEffect(() => {
    setScreenReady(settled);
    return () => setScreenReady(false);
  }, [settled]);

  useLayoutEffect(adoptDeviceTheme, []);

  function closeDrawer() {
    setDrawerOpen(false);
  }

  /** Where Help & support was opened from: from the drawer, focus goes back to the menu button when it closes. */
  const supportFromDrawer = useRef(false);
  function openSupport() {
    supportFromDrawer.current = false;
    setSupportOpen(true);
  }
  /** The drawer closes and the dialog opens over the page. */
  function openSupportFromDrawer() {
    supportFromDrawer.current = true;
    setDrawerOpen(false);
    setSupportOpen(true);
  }

  // T10 review M3: the drawer button that opened the dialog is gone with the drawer, so the dialog alone would send
  // focus to the h1. Opened from the drawer, it goes back to the menu button, as the drawer's own close does. A parent's
  // effect, so it runs after the dialog's unmount cleanup.
  const supportWasOpen = useRef(false);
  useEffect(() => {
    if (supportWasOpen.current && !supportOpen && supportFromDrawer.current) {
      supportFromDrawer.current = false;
      menuRef.current?.focus();
    }
    supportWasOpen.current = supportOpen;
  }, [supportOpen]);

  // Focus goes back to the menu button only once the modal <dialog> has really closed: while it is modal
  // everything outside it is inert and a focus() is ignored. MobileDrawer's effect (a child's, so it runs
  // first) calls close() on this same render, so by the time this effect runs the page is live again.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !drawerOpen) menuRef.current?.focus();
    wasOpen.current = drawerOpen;
  }, [drawerOpen]);

  // Rotating a tablet (or resizing) past lg while the drawer is open would leave a modal <dialog> that
  // lg:hidden makes invisible, locking the page; close it as soon as the sidebar takes over.
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(min-width: 1024px)');
    const onChange = (event: { matches: boolean }) => {
      if (event.matches) setDrawerOpen(false);
    };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  // A route change closes the drawer (a link inside it, or the browser's back button).
  const lastPath = useRef(location.pathname);
  useEffect(() => {
    if (lastPath.current === location.pathname) return;
    lastPath.current = location.pathname;
    setDrawerOpen(false);
  }, [location.pathname]);

  // Every route's <main> carries id="main" (skipLinkTarget.test.ts), so the href names it for Lighthouse, axe and any
  // activation that does not fire click. A click still focuses it from script (tabIndex -1 makes it focusable)
  // rather than following #main, which would push a history entry through the router.
  function skipToMain(event: MouseEvent<HTMLAnchorElement>) {
    const main = contentRef.current?.querySelector('main');
    if (!main) return;
    event.preventDefault();
    // Held on the first load (at most SHELL_SETTLE_CAP_MS): a hidden element cannot take focus.
    if (main.closest('[hidden]')) return;
    main.tabIndex = -1;
    main.focus();
  }

  return (
    <div className="min-h-dvh bg-surface lg:flex">
      <a
        href="#main"
        onClick={skipToMain}
        className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-50 focus:rounded-control focus:bg-card focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-brand-700 focus:shadow-raised"
      >
        {t('skipToContent')}
      </a>
      <Sidebar onSupport={openSupport} />
      {/* bottom-nav-space: below lg the page ends above the bottom bar, so its last line can be scrolled clear of it. */}
      <div ref={contentRef} className="bottom-nav-space flex min-w-0 flex-1 flex-col">
        {/* One row on a phone: the project name takes what the other controls leave. It still may wrap, when the sync
            status is long (offline, entries waiting), so no screen scrolls sideways (m1-flow.spec.ts checks it). */}
        <header className="app-topbar sticky top-0 z-40 flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-slate-200 bg-card px-3 py-2 lg:px-8 pt-[calc(0.5rem+env(safe-area-inset-top))]">
          <button
            ref={menuRef}
            type="button"
            aria-label={t('nav.open')}
            aria-haspopup="dialog"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen(true)}
            className="flex h-11 w-11 items-center justify-center rounded-control text-ink hover:bg-surface lg:hidden"
          >
            <Menu aria-hidden className="h-6 w-6" />
          </button>
          <Link to="/" className="flex items-center lg:hidden">
            <BrandMark className="h-9" />
            <span className="sr-only">{t('app.name')}</span>
          </Link>
          {projectName && (
            // Truncated, so a long site name cannot push the bar past a 360px phone; the full name is its title.
            <div className="flex min-w-20 flex-1 lg:flex-none">
              <p
                data-testid="project-chip"
                title={projectName}
                className="min-w-0 max-w-40 truncate rounded-full bg-surface px-3 py-1 text-sm font-semibold text-ink"
              >
                <span className="sr-only">{t('nav.project')}: </span>
                <bdi>{projectName}</bdi>
              </p>
            </div>
          )}
          {/* M23-b: global search, for the company-wide roles; the server decides too. */}
          {companyWide && (
            <button
              type="button"
              data-testid="topbar-search"
              aria-label={t('search.label')}
              title={t('search.label')}
              aria-haspopup="dialog"
              onClick={() => setSearchOpen(true)}
              className="ms-auto flex min-h-11 min-w-11 items-center justify-center gap-2.5 rounded-full text-ink-muted transition duration-150 hover:bg-surface lg:ms-0 lg:min-w-96 lg:justify-start lg:bg-slate-100 lg:px-4 lg:hover:bg-slate-200"
            >
              <Search aria-hidden className="h-5 w-5" />
              {/* From lg up it looks like the field it opens; its name is the same words, so what is seen is what is said. */}
              <span aria-hidden="true" className="hidden text-md lg:inline">{t('search.label')}</span>
            </button>
          )}
          <div className={`flex flex-wrap items-center gap-2 lg:ms-auto ${companyWide ? '' : 'ms-auto'}`}>
            <SyncIndicator />
            <AccountMenu onSupport={openSupport} />
          </div>
        </header>
        {!settled && (
          <div className="px-4 py-6">
            <LoadingStatus />
          </div>
        )}
        {/* M22 T15: always this one element, so nothing below it remounts when the hold ends (a form keeps its state);
            the route mounts while held, so its own reads start at once. `hidden` takes it out of focus order and the
            accessibility tree. `contents` only once shown: a display class would beat [hidden] (Tailwind's preflight
            rule is not !important), and when shown the banners and <main> stay items of the flex column. */}
        <div data-testid="shell-content" hidden={!settled} className={settled ? 'contents' : undefined}>
          <UpdateBanner />
          <MaintenanceBanner />
          <SubscriptionBanner />
          <VerificationBanner />
          <TermsNotice />
          <MfaNudgeBanner />
          <UrgentNotice />
          <DecisionNotice />
          <NewsNotice />
          <InstallNotice />
          <AlertWatch />
          {/* The part that moves when the screen changes (index.css, `page`): full width, so it is one shape on every screen. */}
          <div className="page-view min-w-0">{children}</div>
        </div>
      </div>
      {/* M23: after the content column, so the sidebar's links come first in the DOM; recording a movement is here on a
          phone (the top bar's own link went with it, so a phone shows one). */}
      <BottomNav hidden={drawerOpen} />
      <MobileDrawer open={drawerOpen} onClose={closeDrawer} onSupport={openSupportFromDrawer} />
      {/* After the drawer: its effect closes the drawer first, so the dialog takes the menu button as its opener. */}
      {supportOpen && <SupportDialog open onClose={() => setSupportOpen(false)} />}
      {searchOpen && <GlobalSearchDialog open onClose={() => setSearchOpen(false)} />}
    </div>
  );
}
