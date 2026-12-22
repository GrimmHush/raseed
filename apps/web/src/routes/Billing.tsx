import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_TIMEZONE, dayInZone } from '@raseed/shared';
import { useAuth } from '../auth/AuthProvider';
import { useSubscription } from '../auth/useSubscription';
import { AppShell } from '../components/shell/AppShell';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Page } from '../components/ui/Page';
import { PageHeader } from '../components/ui/PageHeader';
import { KesBilling } from './billing/KesBilling';
import { PaddleBilling } from './billing/PaddleBilling';
import { useBillingData } from './billing/useBillingData';

/**
 * Management's billing page (D-054). It shows and starts; every rule is the server's. The summary says who takes the
 * payments: Paddle, by card in USD (M31, D-203), or else Raseed's own KES invoices.
 */
export function Billing() {
  const { t } = useTranslation(['billing', 'common']);
  const { session } = useAuth();
  const { timeZone } = useSubscription();
  const data = useBillingData(session !== null);
  if (!session) return null;

  const { plans, summary, loadError, load } = data;
  if (!summary || !plans) {
    return (
      <Shell title={t('billing:page.title')}>
        {loadError ? (
          <>
            <Alert>{loadError}</Alert>
            <Button variant="ghost" onClick={() => void load()}>{t('common:actions.retry')}</Button>
          </>
        ) : (
          <p className="text-ink-muted">{t('billing:page.loading')}</p>
        )}
      </Shell>
    );
  }

  const day = (iso: string) => dayInZone(iso, timeZone ?? session.company.timezone ?? DEFAULT_TIMEZONE);
  // Absent on an API from before M31, which the type does not say.
  const Version = summary.paddle ? PaddleBilling : KesBilling;
  return (
    <Shell title={t('billing:page.title')}>
      <Version plans={plans} summary={summary} data={data} companyName={session.company.name} day={day} />
    </Shell>
  );
}

function Shell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <AppShell>
      <Page width="reading">
        <PageHeader title={title} />
        {children}
      </Page>
    </AppShell>
  );
}
