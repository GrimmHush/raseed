import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { AppShell } from '../components/shell/AppShell';
import { buttonLinkClass } from '../components/ui/Button';
import { Page } from '../components/ui/Page';
import { PageHeader } from '../components/ui/PageHeader';
import { Splash } from './HomeGate';

/** An address that is no screen (M34). A visitor who is signed out is sent to the front page, as before. */
export function NotFound() {
  const { t } = useTranslation('common');
  const { session, restoring } = useAuth();
  if (restoring) return <Splash />;
  if (!session) return <Navigate to="/" replace />;
  return (
    <AppShell>
      <Page width="reading">
        <PageHeader title={t('notFound.title')} subtitle={t('notFound.body')} />
        <Link to="/" className={buttonLinkClass('primary')}>{t('notFound.home')}</Link>
      </Page>
    </AppShell>
  );
}
