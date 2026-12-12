import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { KeyRound, Menu } from 'lucide-react';
import { liveQuery } from 'dexie';
import { COMPANY_WIDE_ROLES, Role } from '@raseed/shared';
import { useAuth } from '../../auth/AuthProvider';
import { AlertBanner } from '../AlertBanner';
import { LanguageToggle } from '../LanguageToggle';
import { SignOutButton } from '../SignOutButton';
import { SubscriptionBanner } from '../SubscriptionBanner';
import { SyncIndicator } from '../SyncIndicator';
import { UpdateBanner } from '../UpdateBanner';
import { VerificationBanner } from '../VerificationBanner';
import { readReference } from '../../offline/reference';
import { BrandMark } from './BrandMark';
import { MobileDrawer } from './MobileDrawer';
import { Sidebar } from './Sidebar';

/** The roles movement entry admits; for them recording a movement stays one tap away on a phone. */
const MOVEMENT_ROLES: readonly string[] = [Role.STOREKEEPER, Role.STORES_MANAGER];

/**
 * The home project's name for a single-project role (checklist 01: the current project always visible), or null.
 * The session holds only `homeProjectId`; the name comes from the offline reference cache (D-045), which
 * `GET /sync/reference` fills for every role and which holds the user's ACTIVE projects. A live query, so a cache
 * written after the shell mounted (a first sign-in) still shows. A company-wide role spans projects and gets none.
 */
function useHomeProjectName(): string | null {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const scoped = !!session && !(COMPANY_WIDE_ROLES as readonly string[]).includes(session.user.role);
  const homeProjectId = scoped ? session.user.homeProjectId : null;
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    setName(null);
    if (!userId || !homeProjectId) return undefined;
    const subscription = liveQuery(() => readReference(userId)).subscribe({
      next: (reference) => setName(reference?.data.projects.find((p) => p.id === homeProjectId)?.name ?? null),
      error: () => setName(null),
    });
    return () => subscription.unsubscribe();
  }, [userId, homeProjectId]);
  return name;
}

/**
 * Every signed-in screen's frame: a sidebar at lg and up, a menu button and drawer below it, the top bar
 * controls, the banners, then the route's own <main>. (The offline screens use it too: nothing in it
 * needs the network.)
 */
export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation('common');
  const { session } = useAuth();
  const location = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const canRecord = !!session && MOVEMENT_ROLES.includes(session.user.role);
  const projectName = useHomeProjectName();

  function closeDrawer() {
    setDrawerOpen(false);
  }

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

  // The route's <main> has no id of its own: the skip link focuses it from script (tabIndex -1 makes it focusable)
  // rather than following #main, which would push a history entry through the router.
  function skipToMain(event: MouseEvent<HTMLAnchorElement>) {
    const main = contentRef.current?.querySelector('main');
    if (!main) return;
    event.preventDefault();
    main.tabIndex = -1;
    main.focus();
  }

  return (
    <div className="min-h-dvh bg-surface lg:flex">
      <a
        href="#main"
        onClick={skipToMain}
        className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-50 focus:rounded-control focus:bg-white focus:px-4 focus:py-3 focus:text-sm focus:font-semibold focus:text-brand-700 focus:shadow-raised"
      >
        {t('skipToContent')}
      </a>
      <Sidebar />
      <div ref={contentRef} className="flex min-w-0 flex-1 flex-col">
        {/* Wraps on a phone: the menu button, the sync indicator and the controls are wider than 360px
            together, and a bar that cannot wrap makes every screen scroll sideways (m1-flow.spec.ts checks it). */}
        <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-slate-200 bg-white px-3 py-2">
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
            <BrandMark />
            <span className="sr-only">{t('app.name')}</span>
          </Link>
          {canRecord && (
            <Link
              to="/movements/new"
              data-testid="topbar-record-movement"
              className="flex min-h-11 items-center rounded-control bg-brand-700 px-3 text-sm font-semibold text-white hover:bg-brand-800 lg:hidden"
            >
              {t('nav.movements')}
            </Link>
          )}
          {projectName && (
            // Truncated, so a long site name cannot push the bar past a 360px phone; the full name is its title.
            <p
              data-testid="project-chip"
              title={projectName}
              className="max-w-40 truncate rounded-full border border-slate-200 bg-surface px-3 py-1 text-sm font-semibold text-ink"
            >
              <span className="sr-only">{t('nav.project')}: </span>
              <bdi>{projectName}</bdi>
            </p>
          )}
          <div className="ms-auto flex flex-wrap items-center gap-2">
            <SyncIndicator />
            <LanguageToggle />
            {/* M8 Task 10: the user's own password. An icon alone below sm, so the bar still fits a 360px phone. */}
            <Link
              to="/account/password"
              aria-label={t('auth:changePassword.menu')}
              title={t('auth:changePassword.menu')}
              className="flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-control px-2 text-sm font-semibold text-brand-700 hover:bg-brand-50"
            >
              <KeyRound aria-hidden className="h-5 w-5" />
              <span aria-hidden className="hidden sm:inline">{t('auth:changePassword.menu')}</span>
            </Link>
            <SignOutButton />
          </div>
        </header>
        <UpdateBanner />
        <SubscriptionBanner />
        <VerificationBanner />
        <AlertBanner />
        {children}
      </div>
      <MobileDrawer open={drawerOpen} onClose={closeDrawer} />
    </div>
  );
}
