import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { RequireAuth } from '../auth/RequireAuth';
import { useAuth } from '../auth/AuthProvider';
import { lazyRoute } from '../lazyRoute';

// M12: the gate and its splash are static (the first paint at /); what it opens is a chunk of its own.
const Dashboard = lazyRoute(() => import('./Dashboard'), 'Dashboard');
const Landing = lazyRoute(() => import('./landing/Landing'), 'Landing');

/** The logo on the page background while the boot-time refresh settles, so a visitor never sees a flash of the wrong page. */
export function Splash() {
  const { t } = useTranslation('common');
  return (
    <div role="status" aria-label={t('app.loading')} className="flex min-h-screen items-center justify-center bg-surface">
      <img src="/icons/icon-192.png" alt="" aria-hidden className="h-16 w-16 rounded-card" />
    </div>
  );
}

/**
 * D-065: `/` is the dashboard for a signed-in user (offline snapshot sessions included, through the
 * same RequireAuth as before) and the public landing page for everyone else.
 */
export function HomeGate() {
  const { session, restoring } = useAuth();
  if (restoring) return <Splash />;
  // The splash again while the chunk loads, so the first paint does not change shape twice.
  return (
    <Suspense fallback={<Splash />}>
      {session ? <RequireAuth><Dashboard /></RequireAuth> : <Landing />}
    </Suspense>
  );
}
