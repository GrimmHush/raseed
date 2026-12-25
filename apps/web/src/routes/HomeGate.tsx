import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate } from 'react-router-dom';
import { Role } from '@raseed/shared';
import { RequireAuth } from '../auth/RequireAuth';
import { useAuth } from '../auth/AuthProvider';
import { lazyRoute } from '../lazyRoute';

// M12: the gate and its splash are static (the first paint at /); what it opens is a chunk of its own.
const Dashboard = lazyRoute(() => import('./Dashboard'), 'Dashboard');
/** One lazy wrapper for the landing, shared with LandingGate (/ar), so a toggle between / and /ar does not flash the Splash. */
export const LazyLanding = lazyRoute(() => import('./landing/Landing'), 'Landing');

/** The logo on the page background while the boot-time refresh settles, so a visitor never sees a flash of the wrong page. */
export function Splash() {
  const { t } = useTranslation('common');
  return (
    <div role="status" aria-label={t('app.loading')} className="flex min-h-dvh items-center justify-center bg-surface">
      <img src="/icons/icon-192.png" alt="" aria-hidden className="h-16 w-16 rounded-card" />
    </div>
  );
}

/**
 * D-100: the screen each role works in. A storekeeper records movements; an accountant reads reports. Management and
 * the stores manager keep the dashboard. `/movements/new` opens offline; `/reports` then says it needs a connection.
 */
const ROLE_HOME: Partial<Record<string, string>> = {
  [Role.STOREKEEPER]: '/movements/new',
  [Role.ACCOUNTANT]: '/reports',
};

/**
 * D-065: `/` is the home of a signed-in user (offline snapshot sessions included, through the same RequireAuth as
 * before) and the public landing page for everyone else. D-100: the home is the role's own screen (ROLE_HOME), the
 * dashboard otherwise. The redirect is a `replace`, and RouteFocus leaves focus alone for it at page load (R22).
 */
function HomeGateScreen() {
  const { session, restoring } = useAuth();
  if (restoring) return <Splash />;
  const roleHome = session ? ROLE_HOME[session.user.role] : undefined;
  if (roleHome) return <Navigate to={roleHome} replace />;
  // The splash again while the chunk loads, so the first paint does not change shape twice.
  return (
    <Suspense fallback={<Splash />}>
      {session ? <RequireAuth><Dashboard /></RequireAuth> : <LazyLanding />}
    </Suspense>
  );
}

/** `preload` is the dashboard's: a navigation to `/` from inside the app is a signed-in one (routeMotion.ts). */
export const HomeGate = Object.assign(HomeGateScreen, { preload: Dashboard.preload });
