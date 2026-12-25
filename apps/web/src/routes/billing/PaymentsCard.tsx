import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { InvoiceStatus, formatInt, type Invoice, type LocaleValue, type PaddlePayment } from '@raseed/shared';
import { isolateValues } from '../../components/isolateName';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { TABLE, TD, TD_NUM, TH, TH_NUM } from '../../components/ui/table';
import { TableWrap } from '../../components/ui/TableWrap';
import { useMoney } from './money';
import { useInvoicePdf } from './useInvoicePdf';

const PURPOSES: Partial<Record<string, string>> = { api: 'subscription', subscription_recurring: 'renewal', subscription_update: 'change', subscription_charge: 'change' };

type Adjustment = PaddlePayment['adjustments'][number];

/** The `billing:payments.*` key for a refund or a dispute, or null for one that says nothing to the payer. */
function adjustmentKey({ action, status }: Adjustment): string | null {
  if (action === 'refund') {
    if (status === 'pending_approval') return 'refundPending';
    return status === 'rejected' ? 'refundRejected' : 'refunded';
  }
  if (status === 'rejected' || status === 'pending_approval') return null;
  if (action === 'chargeback') return status === 'reversed' ? 'chargebackReversed' : 'chargeback';
  if (action === 'chargeback_reverse') return 'chargebackReversed';
  return action === 'credit' ? 'credited' : null;
}

/** One history, newest first (D-220): what Paddle charged, then Raseed's own invoices from before, a page at a time. */
export function PaymentsCard({ payments, invoices, day, busy, onInvoice, more }: {
  payments: readonly PaddlePayment[];
  invoices: readonly Invoice[];
  day: (iso: string) => string;
  busy: boolean;
  onInvoice: (paymentId: string) => void;
  /** The next page of invoices; null when all are shown. */
  more: { loading: boolean; load: () => void } | null;
}) {
  const { t } = useTranslation('billing');
  const { error, pdfButton } = useInvoicePdf();
  const title = t('billing:payments.title');
  if (payments.length === 0 && invoices.length === 0) {
    return <Card title={title}><p className="text-sm text-ink-muted">{t('billing:payments.none')}</p></Card>;
  }
  return (
    <Card title={title} className="space-y-3">
      <TableWrap label={title}>
        <table className={TABLE}>
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr>
              <th scope="col" className={TH}>{t('billing:invoices.date')}</th>
              <th scope="col" className={TH}>{t('billing:invoices.description')}</th>
              <th scope="col" className={TH_NUM}>{t('billing:payments.total')}</th>
              <th scope="col" className={TH}><span className="sr-only">{t('billing:table.actions')}</span></th>
            </tr>
          </thead>
          <tbody>
            {payments.map((payment) => <PaymentRow key={payment.id} payment={payment} date={day(payment.paidAt)} busy={busy} onInvoice={onInvoice} />)}
            {invoices.map((invoice) => <InvoiceRow key={invoice.id} invoice={invoice} date={day(invoice.createdAt)} pdf={pdfButton(invoice)} />)}
          </tbody>
        </table>
      </TableWrap>
      {error && <Alert>{error}</Alert>}
      {more && <Button variant="ghost" loading={more.loading} onClick={more.load}>{t('billing:invoices.more')}</Button>}
    </Card>
  );
}

function PaymentRow({ payment, date, busy, onInvoice }: { payment: PaddlePayment; date: string; busy: boolean; onInvoice: (paymentId: string) => void }) {
  const { t } = useTranslation('billing');
  const { minor } = useMoney();
  const states = payment.adjustments.flatMap((adjustment) => {
    const key = adjustmentKey(adjustment);
    return key ? [{ key, amount: adjustment.totalMinor }] : [];
  });
  return (
    <tr>
      <th scope="row" className={`${TD} text-start font-semibold`}><bdi className="tabular-nums">{date}</bdi></th>
      <td className={TD}>
        {t(`billing:payments.purpose.${PURPOSES[payment.origin] ?? 'other'}`)}
        {states.map(({ key, amount }, i) => (
          <span key={`${key}-${i}`} className="mt-1 block">
            <Badge tone={key.startsWith('chargeback') ? 'warning' : 'neutral'}>
              {isolateValues(t, `billing:payments.${key}`, { amount: minor(Math.abs(amount), payment.currency) })}
            </Badge>
          </span>
        ))}
      </td>
      <td className={TD_NUM}>{minor(payment.totalMinor, payment.currency)}</td>
      <td className={TD}>
        <Button
          variant="ghost"
          loading={busy}
          aria-label={payment.invoiceNumber ? t('billing:payments.invoiceLabel', { number: payment.invoiceNumber }) : t('billing:payments.invoiceDateLabel', { date })}
          onClick={() => onInvoice(payment.id)}
        >
          {t('billing:payments.invoice')}
        </Button>
      </td>
    </tr>
  );
}

/** An invoice of ours from before the card subscriptions. It can be read, not paid. */
function InvoiceRow({ invoice, date, pdf }: { invoice: Invoice; date: string; pdf: ReactNode }) {
  const { t, i18n } = useTranslation('billing');
  return (
    <tr>
      <th scope="row" className={`${TD} text-start font-semibold`}><bdi className="tabular-nums">{date}</bdi></th>
      <td className={TD}>
        <bdi>{invoice.description}</bdi>
        {invoice.status !== InvoiceStatus.PAID && <span className="mt-1 block"><Badge tone="neutral">{t(`billing:invoices.status_${invoice.status}`)}</Badge></span>}
      </td>
      <td className={TD_NUM}>{t('billing:kes', { amount: formatInt(invoice.amountKes, i18n.language as LocaleValue) })}</td>
      <td className={TD}>{pdf}</td>
    </tr>
  );
}
