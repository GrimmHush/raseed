import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Role } from '@raseed/shared';
import { useAuth } from '../auth/AuthProvider';
import { AppShell } from '../components/shell/AppShell';
import { Card } from '../components/ui/Card';
import { PageHeader } from '../components/ui/PageHeader';

/** The roles movement entry admits (its route's RequireRole), which are also the roles that receive transfers. */
const MOVEMENT_ROLES: readonly string[] = [Role.STOREKEEPER, Role.STORES_MANAGER];

/** Shown in offline mode (D-046) in place of every screen that reads or writes live server data. */
export function NeedsConnection() {
  const { t } = useTranslation('offline');
  const { session } = useAuth();
  const canRecord = !!session && MOVEMENT_ROLES.includes(session.user.role);
  return (
    <AppShell>
      <main id="main" className="mx-auto w-full max-w-5xl space-y-4 p-4 sm:p-6">
        <PageHeader title={t('needsConnection.title')} />
        <Card className="space-y-4">
          <p className="text-ink-muted">{t('needsConnection.body')}</p>
          <div className="flex flex-wrap gap-3">
            {canRecord && (
              <Link to="/movements/new" className="rounded-lg bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-800">
                {t('needsConnection.recordMovement')}
              </Link>
            )}
            {canRecord && (
              <Link to="/transfers" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-50">
                {t('needsConnection.incomingTransfers')}
              </Link>
            )}
            <Link to="/sync" className="rounded-lg px-4 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-50">
              {t('needsConnection.sync')}
            </Link>
          </div>
        </Card>
      </main>
    </AppShell>
  );
}
