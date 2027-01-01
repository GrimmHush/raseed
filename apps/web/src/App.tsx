import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { createBrowserRouter, RouterProvider, useRouteError, useRoutes, type RouteObject } from 'react-router-dom';
import { COMPANY_WIDE_ROLES, Role } from '@raseed/shared';
import { AuthProvider } from './auth/AuthProvider';
import { SubscriptionProvider } from './auth/SubscriptionProvider';
import { LegalStatusProvider } from './components/shell/LegalStatus';
import { NeedsConnection, RequireAuth } from './auth/RequireAuth';
import { RequireRole } from './auth/RequireRole';
import { ChunkErrorBoundary } from './components/ChunkErrorBoundary';
import { SupportDialog } from './components/LazySupportDialog';
import { TourHost } from './tour/TourHost';
import { RouteFocus } from './components/RouteFocus';
import { HomeProjectProvider } from './components/shell/HomeProject';
import { ShellSettleProvider } from './components/shell/useShellSettled';
import { LiveAnnouncer } from './components/ui/LiveAnnouncer';
import { PageSkeleton } from './components/ui/PageSkeleton';
import { lazyRoute } from './lazyRoute';
import { OfflineProvider } from './offline/OfflineProvider';
import { withRouteMotion } from './routeMotion';
import { PublicPageUpdate } from './pwa/PublicPageUpdate';
// Static: the sign-in screen and the home gate (with its splash) are the first paint for most visits.
import { HomeGate } from './routes/HomeGate';
import { Login } from './routes/Login';
import { LandingGate } from './routes/landing/LandingGate';

// M12: every other screen is its own chunk, loaded on first visit (lazyRoute reloads once on a failed chunk).
// Workbox precaches every chunk, and preloadOfflineRoutes below fetches the offline screens up front.
const Alerts = lazyRoute(() => import('./routes/Alerts'), 'Alerts');
const AssetDetail = lazyRoute(() => import('./routes/AssetDetail'), 'AssetDetail');
const Assets = lazyRoute(() => import('./routes/Assets'), 'Assets');
const AuditLog = lazyRoute(() => import('./routes/AuditLog'), 'AuditLog');
const Billing = lazyRoute(() => import('./routes/Billing'), 'Billing');
const Catalog = lazyRoute(() => import('./routes/Catalog'), 'Catalog');
const ChangePassword = lazyRoute(() => import('./routes/ChangePassword'), 'ChangePassword');
const CompanySettings = lazyRoute(() => import('./routes/CompanySettings'), 'CompanySettings');
const CustomFieldsSettings = lazyRoute(() => import('./routes/CustomFieldsSettings'), 'CustomFieldsSettings');
const EditRequests = lazyRoute(() => import('./routes/EditRequests'), 'EditRequests');
const FakeCheckout = lazyRoute(() => import('./routes/FakeCheckout'), 'FakeCheckout');
const ForgotPassword = lazyRoute(() => import('./routes/ForgotPassword'), 'ForgotPassword');
const Help = lazyRoute(() => import('./routes/Help'), 'Help');
const ImportGuide = lazyRoute(() => import('./routes/ImportGuide'), 'ImportGuide');
const Imports = lazyRoute(() => import('./routes/Imports'), 'Imports');
const ItemCard = lazyRoute(() => import('./routes/ItemCard'), 'ItemCard');
const ItemForm = lazyRoute(() => import('./routes/ItemForm'), 'ItemForm');
const MovementEntry = lazyRoute(() => import('./routes/MovementEntry'), 'MovementEntry');
const MovementSeveral = lazyRoute(() => import('./routes/MovementSeveral'), 'MovementSeveral');
const Movements = lazyRoute(() => import('./routes/Movements'), 'Movements');
const NotFound = lazyRoute(() => import('./routes/NotFound'), 'NotFound');
const Plan = lazyRoute(() => import('./routes/Plan'), 'Plan');
const ProjectLists = lazyRoute(() => import('./routes/ProjectLists'), 'ProjectLists');
const Projects = lazyRoute(() => import('./routes/Projects'), 'Projects');
const Reports = lazyRoute(() => import('./routes/Reports'), 'Reports');
const ResetPassword = lazyRoute(() => import('./routes/ResetPassword'), 'ResetPassword');
const Signup = lazyRoute(() => import('./routes/Signup'), 'Signup');
const StockCountDetail = lazyRoute(() => import('./routes/StockCountDetail'), 'StockCountDetail');
const StockCounts = lazyRoute(() => import('./routes/StockCounts'), 'StockCounts');
const SyncIssues = lazyRoute(() => import('./routes/SyncIssues'), 'SyncIssues');
const Terms = lazyRoute(() => import('./routes/Terms'), 'Terms');
const Privacy = lazyRoute(() => import('./routes/LegalSectionPage'), 'Privacy');
const Refunds = lazyRoute(() => import('./routes/LegalSectionPage'), 'Refunds');
const TransferDetail = lazyRoute(() => import('./routes/TransferDetail'), 'TransferDetail');
const TransferNew = lazyRoute(() => import('./routes/TransferNew'), 'TransferNew');
const Transfers = lazyRoute(() => import('./routes/Transfers'), 'Transfers');
const Users = lazyRoute(() => import('./routes/Users'), 'Users');
const VerifyEmail = lazyRoute(() => import('./routes/VerifyEmail'), 'VerifyEmail');
const PlatformApp = lazyRoute(() => import('./platform/PlatformApp'), 'PlatformApp');

/**
 * The route table as data, so a test can ask which paths are real and which fall
 * through to the catch-all (App.test.tsx). Tasks 12 to 14 add their routes here.
 */
export const appRoutes: RouteObject[] = [
  { path: '/signup', element: <Signup /> },
  { path: '/login', element: <Login /> },
  { path: '/forgot-password', element: <ForgotPassword /> },
  { path: '/reset-password', element: <ResetPassword /> },
  // M11 Task 5 (gap 9): the emailed verification link. Public, like reset-password, and a SPA route (the PWA
  // navigate fallback serves it; only /.well-known is denied).
  { path: '/verify-email', element: <VerifyEmail /> },
  // M17c Task 3 (T2): the published Terms, public: the emailed link and the shell's banner land here, signed in or not.
  { path: '/terms', element: <Terms /> },
  { path: '/terms/:version', element: <Terms /> },
  // M31 Task 1: two parts of the published Terms on their own pages, public (Paddle's website review asks for both).
  { path: '/privacy', element: <Privacy /> },
  { path: '/refunds', element: <Refunds /> },
  // M26 Task 2: the help centre, public and not indexed (D-177): static articles in the bundle, no API.
  { path: '/help', element: <Help /> },
  { path: '/help/:slug', element: <Help /> },
  { path: '/', element: <HomeGate /> },
  // M19 T2 (D-178): the Arabic landing URL, indexable with hreflang; a signed-in user is sent on to /.
  { path: '/ar', element: <LandingGate locale="ar" /> },
  // M8 Task 10: every role's own password. While a temporary password must change, every other screen
  // redirects here (RequireAuth); open offline too, where it says it needs a connection.
  { path: '/account/password', element: <RequireAuth offlineOk passwordChange><ChangePassword /></RequireAuth> },
  {
    path: '/settings/projects',
    element: <RequireAuth><RequireRole roles={COMPANY_WIDE_ROLES}><Projects /></RequireRole></RequireAuth>,
  },
  // Block, floor and element lists are kept by the stores manager alone (D-025).
  {
    path: '/settings/projects/:projectId/lists',
    element: <RequireAuth><RequireRole roles={[Role.STORES_MANAGER]}><ProjectLists /></RequireRole></RequireAuth>,
  },
  {
    path: '/settings/users',
    element: <RequireAuth><RequireRole roles={COMPANY_WIDE_ROLES}><Users /></RequireRole></RequireAuth>,
  },
  // The trail exposes users, settings and billing, so it is management's alone (D-023).
  {
    path: '/settings/audit',
    element: <RequireAuth><RequireRole roles={[Role.MANAGEMENT]}><AuditLog /></RequireRole></RequireAuth>,
  },
  // Company settings are management's alone (section 4).
  {
    path: '/settings/company',
    element: <RequireAuth><RequireRole roles={[Role.MANAGEMENT]}><CompanySettings /></RequireRole></RequireAuth>,
  },
  // Custom field definitions are management's alone (D-035).
  {
    path: '/settings/custom-fields',
    element: <RequireAuth><RequireRole roles={[Role.MANAGEMENT]}><CustomFieldsSettings /></RequireRole></RequireAuth>,
  },
  // Billing is management's alone (D-054). It stays reachable while the company is read-only: paying is exempt on the server.
  {
    path: '/settings/billing',
    element: <RequireAuth><RequireRole roles={[Role.MANAGEMENT]}><Billing /></RequireRole></RequireAuth>,
  },
  // The fake payment provider's checkout (dev and test only; the API refuses it elsewhere, D-052).
  { path: '/billing/fake-checkout', element: <RequireAuth><FakeCheckout /></RequireAuth> },
  // Every role reads the catalog; only the stores manager writes it (section 4), so the write screens are guarded.
  { path: '/items', element: <RequireAuth><Catalog /></RequireAuth> },
  { path: '/items/new', element: <RequireAuth><RequireRole roles={[Role.STORES_MANAGER]}><ItemForm /></RequireRole></RequireAuth> },
  {
    path: '/items/:id/edit',
    element: <RequireAuth><RequireRole roles={[Role.STORES_MANAGER]}><ItemForm /></RequireRole></RequireAuth>,
  },
  // Every role may open a card; the scope it may ask for is decided by the role (the API refuses the rest).
  { path: '/items/:id/card', element: <RequireAuth><ItemCard /></RequireAuth> },
  // Every role reads the movements (M38, D-241; the API scopes the list); a row's actions stay on its item's card.
  { path: '/movements', element: <RequireAuth><Movements /></RequireAuth> },
  // Writing a movement is the storekeeper's and the stores manager's (section 4), the same pair the nav offers it to.
  {
    path: '/movements/new',
    element: <RequireAuth offlineOk><RequireRole roles={[Role.STOREKEEPER, Role.STORES_MANAGER]}><MovementEntry /></RequireRole></RequireAuth>,
  },
  // D-240: several items on one receipt or issue, for the same roles, offline too.
  {
    path: '/movements/several',
    element: <RequireAuth offlineOk><RequireRole roles={[Role.STOREKEEPER, Role.STORES_MANAGER]}><MovementSeveral /></RequireRole></RequireAuth>,
  },
  // Correct is the entry roles' (MANAGEMENT does not correct, ruling R3); a request is the storekeeper's, who lacks the direct right.
  {
    path: '/movements/:id/correct',
    element: <RequireAuth><RequireRole roles={[Role.STOREKEEPER, Role.STORES_MANAGER]}><MovementEntry mode="correct" /></RequireRole></RequireAuth>,
  },
  {
    path: '/movements/:id/request-edit',
    element: <RequireAuth><RequireRole roles={[Role.STOREKEEPER]}><MovementEntry mode="request" /></RequireRole></RequireAuth>,
  },
  // The manager decides, the storekeeper follows their own (section 7.4); the API scopes the list by role.
  {
    path: '/edit-requests',
    element: <RequireAuth><RequireRole roles={[Role.STOREKEEPER, Role.STORES_MANAGER]}><EditRequests /></RequireRole></RequireAuth>,
  },
  // Every role reads transfers (the API scopes the list); dispatching is the storekeeper's and the stores manager's.
  // D-046 (Task 5 fix round 1): offline it lists the cached incoming transfers, the way to a receipt.
  { path: '/transfers', element: <RequireAuth offlineOk><Transfers /></RequireAuth> },
  {
    path: '/transfers/new',
    element: <RequireAuth><RequireRole roles={[Role.STOREKEEPER, Role.STORES_MANAGER]}><TransferNew /></RequireRole></RequireAuth>,
  },
  // Every role reads the plan (the API scopes it by project); only the stores manager edits it (section 4).
  { path: '/plan', element: <RequireAuth><Plan /></RequireAuth> },
  // Every role reads assets (company-wide, D-028); the write actions inside are the stores manager's.
  // Every role sees the alerts the API derives for it (D-027).
  { path: '/alerts', element: <RequireAuth><Alerts /></RequireAuth> },
  // Every role runs at least one report (D-031); the API scopes and refuses the rest.
  { path: '/reports', element: <RequireAuth><Reports /></RequireAuth> },
  // Every import is the stores manager's (D-039): the API refuses every other role on every /imports route.
  {
    path: '/imports',
    element: <RequireAuth><RequireRole roles={[Role.STORES_MANAGER]}><Imports /></RequireRole></RequireAuth>,
  },
  // The guide is read-only and calls no import route, so management may read it too (no nav entry for them).
  {
    path: '/imports/guide',
    element: <RequireAuth><RequireRole roles={COMPANY_WIDE_ROLES}><ImportGuide /></RequireRole></RequireAuth>,
  },
  { path: '/assets', element: <RequireAuth><Assets /></RequireAuth> },
  { path: '/assets/:id', element: <RequireAuth><AssetDetail /></RequireAuth> },
  { path: '/transfers/:id', element: <RequireAuth offlineOk><TransferDetail /></RequireAuth> },
  // Every role reads stock counts in its scope; the API decides who counts and who posts (D-243).
  { path: '/stock-counts', element: <RequireAuth><StockCounts /></RequireAuth> },
  // Open offline only so that a lost signal leaves the sheet, and what is typed on it, where they are. It saves online alone.
  { path: '/stock-counts/:id', element: <RequireAuth offlineOk><StockCountDetail /></RequireAuth> },
  // D-046: queued entries and sync issues. Open offline, like the two entry screens marked offlineOk;
  // every other screen shows "needs connection" in offline mode (RequireAuth).
  { path: '/sync', element: <RequireAuth offlineOk><SyncIssues /></RequireAuth> },
  { path: '*', element: <NotFound /> },
];

/** A chunk that failed after its one reload shows errors:chunkLoad; a first load shows the skeleton. */
function RouteChunks({ children }: { children: ReactNode }) {
  return (
    <ChunkErrorBoundary>
      <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
    </ChunkErrorBoundary>
  );
}

export function AppRoutes() {
  return <RouteChunks>{useRoutes(appRoutes)}</RouteChunks>;
}

/**
 * The screens marked `offlineOk` above. App.test.tsx checks this list against the route table, so a new
 * offline screen cannot be left out.
 */
export const OFFLINE_SCREENS = [ChangePassword, MovementEntry, MovementSeveral, StockCountDetail, Transfers, TransferDetail, SyncIssues];

let offlinePreloaded = false;

/**
 * Fetches the offline screens' chunks once, when the browser is idle, so opening one offline never
 * depends on the service worker's precache alone (before it controls the page, there is none). A failed
 * preload is ignored: it must not count as lazyRoute's one reload.
 */
export function preloadOfflineRoutes(): void {
  if (offlinePreloaded) return;
  offlinePreloaded = true;
  const run = () => {
    // NeedsConnection too: every other screen shows it offline (M22 T15 fix 1 made it a chunk of its own).
    for (const screen of [...OFFLINE_SCREENS, NeedsConnection, SupportDialog]) void screen.preload().catch(() => {});
  };
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(run);
  else setTimeout(run, 1);
}

/** Everything tenant: the session, the offline store and the subscription state. Never mounted under /platform. */
function TenantApp() {
  useEffect(preloadOfflineRoutes, []);
  return (
    <AuthProvider>
      {/* M21 Task 8: a signed-out page applies a waiting update itself; signed-in screens keep UpdateBanner. */}
      <PublicPageUpdate />
      {/* Here, not in AppShell: the shell remounts on every route, and RouteFocus must see the change. */}
      <RouteFocus />
      {/* The one polite live region (useAnnounce), here for the same reason: a message said just before a
          navigation must outlive the shell it was said from. */}
      <LiveAnnouncer>
        <OfflineProvider>
          <SubscriptionProvider>
            {/* The shell's project chip, read once per session here for the same reason (no pop-in per route). */}
            <LegalStatusProvider>
              <HomeProjectProvider>
                {/* M22 T15: the shell's first-load hold, here for the same reason (it must outlive the shell). */}
                <ShellSettleProvider>
                  <AppRoutes />
                  {/* The walkthrough goes from screen to screen, so it outlives the shell too. */}
                  <TourHost />
                </ShellSettleProvider>
              </HomeProjectProvider>
            </LegalStatusProvider>
          </SubscriptionProvider>
        </OfflineProvider>
      </LiveAnnouncer>
    </AuthProvider>
  );
}

/**
 * A data router's root route catches a render error and shows React Router's own stack-trace screen, where
 * BrowserRouter let it through. Rethrown, it reaches React's root as before M22: the page unmounts and the global
 * error handler (Sentry's GlobalHandlers, observability/sentry.ts) reports it. ChunkErrorBoundary, inside each root
 * route, still handles a chunk that failed to load.
 */
export function RethrowRouteError(): never {
  throw useRouteError();
}

/**
 * The two realms as data-router roots (M22 Task 5: the unsaved-changes blocker needs a data router). The tenant route
 * table stays `appRoutes` under `useRoutes` inside TenantApp, so every screen behaves as it did under BrowserRouter.
 */
export const rootRoutes: RouteObject[] = [
  // D-054: the platform console is its own realm (own login, in-memory token), so it mounts outside the tenant
  // providers: no refresh call, no /me, no offline store.
  { path: '/platform/*', element: <RouteChunks><PlatformApp /></RouteChunks>, errorElement: <RethrowRouteError /> },
  { path: '*', element: <TenantApp />, errorElement: <RethrowRouteError /> },
];

export function App() {
  // Created on first render, not at import: the router reads the address bar when it is made (a test sets it first).
  const [router] = useState(() => withRouteMotion(createBrowserRouter(rootRoutes), appRoutes));
  return <RouterProvider router={router} />;
}
