import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Role } from '@raseed/shared';
import { useAuth } from '../auth/AuthProvider';
import { AppShell } from '../components/shell/AppShell';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { PageHeader } from '../components/ui/PageHeader';
import { Page } from '../components/ui/Page';

/** The roles movement entry admits (its route's RequireRole), which are also the roles that receive transfers. */
const MOVEMENT_ROLES: readonly string[] = [Role.STOREKEEPER, Role.STORES_MANAGER];

/**
 * Shown in offline mode (D-046) in place of every screen that reads or writes live server data. "Try again"
 * (fix round 1, I1) asks the server at once, through the same single-flight check the app uses on its own.
 */
export function NeedsConnection() {
  const { t } = useTranslation('offline');
  const { session, checkConnection } = useAuth();
  const canRecord = !!session && MOVEMENT_ROLES.includes(session.user.role);
  const [checking, setChecking] = useState(false);
  const [stillOffline, setStillOffline] = useState(false);
  const tryAgain = async () => {
    setChecking(true);
    setStillOffline(false);
    try {
      // Reachable: reconnect() clears offline mode and the screen asked for comes back in place of this one.
      const reachable = await checkConnection();
      setStillOffline(!reachable);
    } finally {
      setChecking(false);
    }
  };
  return (
    <AppShell>
      <Page width="reading">
        <PageHeader title={t('needsConnection.title')} />
        <Card className="space-y-4">
          <p className="text-ink-muted">{t('needsConnection.body')}</p>
          {stillOffline && <p role="status" className="text-sm text-warning-700">{t('needsConnection.stillOffline')}</p>}
          <div className="flex flex-wrap gap-3">
            <Button variant="secondary" loading={checking} onClick={() => void tryAgain()}>{t('needsConnection.tryAgain')}</Button>
            {canRecord && (
              <Link to="/movements/new" className="rounded-control bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-800">
                {t('needsConnection.recordMovement')}
              </Link>
            )}
            {canRecord && (
              <Link to="/transfers" className="rounded-control px-4 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-50">
                {t('needsConnection.incomingTransfers')}
              </Link>
            )}
            <Link to="/sync" className="rounded-control px-4 py-2.5 text-sm font-semibold text-brand-700 hover:bg-brand-50">
              {t('needsConnection.sync')}
            </Link>
          </div>
        </Card>
      </Page>
    </AppShell>
  );
}
