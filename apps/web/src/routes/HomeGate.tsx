import { useTranslation } from 'react-i18next';
import { RequireAuth } from '../auth/RequireAuth';
import { useAuth } from '../auth/AuthProvider';
import { Dashboard } from './Dashboard';
import { Landing } from './landing/Landing';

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
  if (session) return <RequireAuth><Dashboard /></RequireAuth>;
  return <Landing />;
}
