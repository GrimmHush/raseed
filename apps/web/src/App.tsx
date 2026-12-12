import { BrowserRouter, Navigate, Route, Routes, useRoutes, type RouteObject } from 'react-router-dom';
import { COMPANY_WIDE_ROLES, Role } from '@raseed/shared';
import { AuthProvider } from './auth/AuthProvider';
import { SubscriptionProvider } from './auth/SubscriptionProvider';
import { RequireAuth } from './auth/RequireAuth';
import { RequireRole } from './auth/RequireRole';
import { Billing } from './routes/Billing';
import { FakeCheckout } from './routes/FakeCheckout';
import { Alerts } from './routes/Alerts';
import { AssetDetail } from './routes/AssetDetail';
import { Assets } from './routes/Assets';
import { AuditLog } from './routes/AuditLog';
import { CompanySettings } from './routes/CompanySettings';
import { ChangePassword } from './routes/ChangePassword';
import { CustomFieldsSettings } from './routes/CustomFieldsSettings';
import { Catalog } from './routes/Catalog';
import { HomeGate } from './routes/HomeGate';
import { EditRequests } from './routes/EditRequests';
import { ImportGuide } from './routes/ImportGuide';
import { Imports } from './routes/Imports';
import { ItemCard } from './routes/ItemCard';
import { ItemForm } from './routes/ItemForm';
import { ForgotPassword } from './routes/ForgotPassword';
import { ResetPassword } from './routes/ResetPassword';
import { VerifyEmail } from './routes/VerifyEmail';
import { Login } from './routes/Login';
import { OfflineProvider } from './offline/OfflineProvider';
import { MovementEntry } from './routes/MovementEntry';
import { Plan } from './routes/Plan';
import { Reports } from './routes/Reports';
import { Projects } from './routes/Projects';
import { ProjectLists } from './routes/ProjectLists';
import { Signup } from './routes/Signup';
import { SyncIssues } from './routes/SyncIssues';
import { TransferDetail } from './routes/TransferDetail';
import { TransferNew } from './routes/TransferNew';
import { Transfers } from './routes/Transfers';
import { Users } from './routes/Users';
import { PlatformApp } from './platform/PlatformApp';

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
  { path: '/', element: <HomeGate /> },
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
  // Writing a movement is the storekeeper's and the stores manager's (section 4), the same pair the nav offers it to.
  {
    path: '/movements/new',
    element: <RequireAuth offlineOk><RequireRole roles={[Role.STOREKEEPER, Role.STORES_MANAGER]}><MovementEntry /></RequireRole></RequireAuth>,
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
  // D-046: queued entries and sync issues. Open offline, like the two entry screens marked offlineOk;
  // every other screen shows "needs connection" in offline mode (RequireAuth).
  { path: '/sync', element: <RequireAuth offlineOk><SyncIssues /></RequireAuth> },
  { path: '*', element: <Navigate to="/" replace /> },
];

export function AppRoutes() {
  return useRoutes(appRoutes);
}

/** Everything tenant: the session, the offline store and the subscription state. Never mounted under /platform. */
function TenantApp() {
  return (
    <AuthProvider>
      <OfflineProvider>
        <SubscriptionProvider>
          <AppRoutes />
        </SubscriptionProvider>
      </OfflineProvider>
    </AuthProvider>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* D-054: the platform console is its own realm (own login, in-memory token), so it mounts
            outside the tenant providers: no refresh call, no /me, no offline store. */}
        <Route path="/platform/*" element={<PlatformApp />} />
        <Route path="*" element={<TenantApp />} />
      </Routes>
    </BrowserRouter>
  );
}
