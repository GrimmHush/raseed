import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useApi } from '../api/queries';
import { useErrorText } from '../auth/formErrors';
import { useSubscription } from '../auth/useSubscription';
import { AppShell } from '../components/shell/AppShell';
import { Alert } from '../components/ui/Alert';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { PageHeader } from '../components/ui/PageHeader';

/**
 * D-052: the fake payment provider's checkout (PAYMENT_PROVIDER=fake, development and test only; the API
 * answers 404 anywhere else). "Pay" completes the attempt with the `ref` in the address, through the real
 * webhook path, re-reads the subscription and returns to the billing page.
 */
export function FakeCheckout() {
  const { t } = useTranslation('billing');
  const api = useApi();
  const navigate = useNavigate();
  const { forError } = useErrorText();
  const { refetch: refetchSubscription } = useSubscription();
  const [params] = useSearchParams();
  const ref = params.get('ref');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pay() {
    if (!ref) return;
    setError(null);
    setBusy(true);
    try {
      await api.billingFakeComplete(ref);
      // The banner and every `writes` control read /me through the provider (D-054), not the billing summary:
      // re-read it, or a company that just paid its way out of READ_ONLY stays read-only until a reload.
      await refetchSubscription();
      void navigate('/settings/billing');
    } catch (e) {
      setError(forError(e));
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <main id="main" className="mx-auto w-full max-w-xl space-y-4 p-4 sm:p-6">
        <PageHeader title={t('fake.title')} />
        <Card className="space-y-4">
          <p className="text-ink">{t('fake.body')}</p>
          {!ref && <Alert>{t('fake.missing')}</Alert>}
          {error && <Alert>{error}</Alert>}
          <div className="flex flex-wrap gap-2">
            <Button loading={busy} disabled={!ref} onClick={() => void pay()}>{t('fake.pay')}</Button>
            <Link to="/settings/billing" className="flex min-h-11 items-center px-3 text-sm font-semibold text-brand-700">{t('fake.back')}</Link>
          </div>
        </Card>
      </main>
    </AppShell>
  );
}
