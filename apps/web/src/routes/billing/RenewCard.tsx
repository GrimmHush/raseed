import { useTranslation } from 'react-i18next';
import type { BillingIntervalValue, Invoice } from '@raseed/shared';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { IntervalSelect } from './IntervalSelect';

/** Starts a new paid period by invoice, or pays the renewal invoice that is already open. */
export function RenewCard({ openRenewal, kes, interval, busy, onInterval, onPay, onRenew }: {
  openRenewal: Invoice | null;
  kes: (amount: number) => string;
  interval: BillingIntervalValue;
  busy: boolean;
  onInterval: (interval: BillingIntervalValue) => void;
  onPay: (invoice: Invoice) => void;
  onRenew: () => void;
}) {
  const { t } = useTranslation('billing');
  return (
    <Card title={t('billing:renew.title')} className="space-y-3">
      <p className="text-sm text-ink-muted">{t('billing:renew.body')}</p>
      {openRenewal && (
        <div className="space-y-2 rounded-control border border-brand-200 bg-brand-50 p-3">
          <p className="text-sm text-ink">
            {t('billing:renew.openInvoice', { number: openRenewal.displayNumber, amount: kes(openRenewal.amountKes) })}
          </p>
          <Button aria-label={t('billing:renew.payOpenLabel', { number: openRenewal.displayNumber })} onClick={() => onPay(openRenewal)}>
            {t('billing:invoices.pay')}
          </Button>
        </div>
      )}
      <IntervalSelect value={interval} onChange={onInterval} label={t('billing:renew.interval')} />
      <Button variant={openRenewal ? 'ghost' : undefined} loading={busy} onClick={onRenew}>{t('billing:actions.renewNow')}</Button>
    </Card>
  );
}
