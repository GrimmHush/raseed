import type { SeededScreens } from './seed-screens.ts';

// Every signed-in screen and who may open it, for the specs that visit them all (capture-screens.ts,
// keyboard-routes.spec.ts).
//
// The routes are App.tsx `appRoutes` with each RequireRole guard, minus `/billing/fake-checkout` (the fake payment
// provider's page, opened only from a checkout with its query) and the catch-all. `/` is the dashboard for MANAGEMENT
// and the stores manager only: the storekeeper and the accountant are sent on to their own home (D-100), which is
// captured under its own route.

export type Role = 'MANAGEMENT' | 'STORES_MANAGER' | 'STOREKEEPER' | 'ACCOUNTANT';
export const ALL_ROLES: Role[] = ['MANAGEMENT', 'STORES_MANAGER', 'STOREKEEPER', 'ACCOUNTANT'];
const COMPANY_WIDE: Role[] = ['STORES_MANAGER', 'MANAGEMENT'];
const ENTRY: Role[] = ['STOREKEEPER', 'STORES_MANAGER'];

/**
 * `via`: a screen that only opens from an item card's row action (it is handed the movement in the navigation state;
 * opened by its URL it says to start from the card). The card is opened and the first row offering the action is
 * followed; `path` is then the card's.
 */
interface Route {
  name: string;
  path: (s: SeededScreens) => string;
  roles: Role[];
  via?: { action: 'correct' | 'requestEdit'; lands: RegExp };
}

export const SCREEN_ROUTES: Route[] = [
  { name: 'dashboard', path: () => '/', roles: ['MANAGEMENT', 'STORES_MANAGER'] },
  { name: 'account-password', path: () => '/account/password', roles: ALL_ROLES },
  { name: 'settings-projects', path: () => '/settings/projects', roles: COMPANY_WIDE },
  { name: 'settings-project-lists', path: (s) => `/settings/projects/${s.projectA.id}/lists`, roles: ['STORES_MANAGER'] },
  { name: 'settings-users', path: () => '/settings/users', roles: COMPANY_WIDE },
  { name: 'settings-audit', path: () => '/settings/audit', roles: ['MANAGEMENT'] },
  { name: 'settings-company', path: () => '/settings/company', roles: ['MANAGEMENT'] },
  { name: 'settings-custom-fields', path: () => '/settings/custom-fields', roles: ['MANAGEMENT'] },
  { name: 'settings-billing', path: () => '/settings/billing', roles: ['MANAGEMENT'] },
  { name: 'items', path: () => '/items', roles: ALL_ROLES },
  { name: 'items-new', path: () => '/items/new', roles: ['STORES_MANAGER'] },
  { name: 'items-edit', path: (s) => `/items/${s.item.id}/edit`, roles: ['STORES_MANAGER'] },
  { name: 'items-card', path: (s) => `/items/${s.item.id}/card`, roles: ALL_ROLES },
  { name: 'movements', path: () => '/movements', roles: ALL_ROLES },
  { name: 'movements-new', path: () => '/movements/new', roles: ENTRY },
  { name: 'movements-several', path: () => '/movements/several', roles: ENTRY },
  // The storekeeper has no row he may correct directly in the seed (his issue inside the window carries a pending
  // request; the older one is past the window), so his correction screen is the request one.
  {
    name: 'movements-correct',
    path: (s) => `/items/${s.item.id}/card`,
    roles: ['STORES_MANAGER'],
    via: { action: 'correct', lands: /^\/movements\/[0-9a-f-]+\/correct$/ },
  },
  {
    name: 'movements-request-edit',
    path: (s) => `/items/${s.item.id}/card`,
    roles: ['STOREKEEPER'],
    via: { action: 'requestEdit', lands: /^\/movements\/[0-9a-f-]+\/request-edit$/ },
  },
  { name: 'edit-requests', path: () => '/edit-requests', roles: ENTRY },
  { name: 'transfers', path: () => '/transfers', roles: ALL_ROLES },
  { name: 'transfers-new', path: () => '/transfers/new', roles: ENTRY },
  { name: 'transfers-detail', path: (s) => `/transfers/${s.transferId}`, roles: ALL_ROLES },
  { name: 'stock-counts', path: () => '/stock-counts', roles: ALL_ROLES },
  // On project A, which is not the accountant's: their picture is the refusal.
  { name: 'stock-count-detail', path: (s) => `/stock-counts/${s.stockCountId}`, roles: ALL_ROLES },
  { name: 'plan', path: () => '/plan', roles: ALL_ROLES },
  { name: 'alerts', path: () => '/alerts', roles: ALL_ROLES },
  { name: 'reports', path: () => '/reports', roles: ALL_ROLES },
  { name: 'imports', path: () => '/imports', roles: ['STORES_MANAGER'] },
  { name: 'imports-guide', path: () => '/imports/guide', roles: COMPANY_WIDE },
  { name: 'assets', path: () => '/assets', roles: ALL_ROLES },
  // The accountant's picture is the refusal: the seeded asset is out at a project that is not theirs (O4, D-107).
  { name: 'assets-detail', path: (s) => `/assets/${s.asset.id}`, roles: ALL_ROLES },
  { name: 'sync', path: () => '/sync', roles: ALL_ROLES },
];
