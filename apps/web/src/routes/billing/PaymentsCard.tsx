import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { InvoiceStatus, formatInt, type Invoice, type LocaleValue, type PaddlePayment } from '@raseed/shared';
import { isolateValues } from '../../components/isolateName';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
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
      <ul aria-label={title} className="divide-y divide-slate-200">
        {payments.map((payment) => <PaymentRow key={payment.id} payment={payment} date={day(payment.paidAt)} busy={busy} onInvoice={onInvoice} />)}
        {invoices.map((invoice) => <InvoiceRow key={invoice.id} invoice={invoice} date={day(invoice.createdAt)} pdf={pdfButton(invoice)} />)}
      </ul>
      {error && <Alert>{error}</Alert>}
      {more && <Button variant="secondary" loading={more.loading} onClick={more.load}>{t('billing:invoices.more')}</Button>}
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
    <Row
      name={t(`billing:payments.purpose.${PURPOSES[payment.origin] ?? 'other'}`)}
      date={date}
      amount={minor(payment.totalMinor, payment.currency)}
      states={states.map(({ key, amount }, i) => (
        <Badge key={`${key}-${i}`} tone={key.startsWith('chargeback') ? 'warning' : 'neutral'}>
          {isolateValues(t, `billing:payments.${key}`, { amount: minor(Math.abs(amount), payment.currency) })}
        </Badge>
      ))}
    >
      <Button
        variant="ghost"
        size="sm"
        loading={busy}
        aria-label={payment.invoiceNumber ? t('billing:payments.invoiceLabel', { number: payment.invoiceNumber }) : t('billing:payments.invoiceDateLabel', { date })}
        onClick={() => onInvoice(payment.id)}
      >
        {t('billing:payments.invoice')}
      </Button>
    </Row>
  );
}

/** An invoice of ours from before the card subscriptions. It can be read, not paid. */
function InvoiceRow({ invoice, date, pdf }: { invoice: Invoice; date: string; pdf: ReactNode }) {
  const { t, i18n } = useTranslation('billing');
  return (
    <Row
      name={<bdi>{invoice.description}</bdi>}
      date={date}
      amount={t('billing:kes', { amount: formatInt(invoice.amountKes, i18n.language as LocaleValue) })}
      states={invoice.status !== InvoiceStatus.PAID && <Badge tone="neutral">{t(`billing:invoices.status_${invoice.status}`)}</Badge>}
    >
      {pdf}
    </Row>
  );
}

function Row({ name, date, amount, states, children }: { name: ReactNode; date: string; amount: ReactNode; states: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-3 py-3">
      <div className="space-y-1">
        <p className="font-semibold text-ink">{name}</p>
        <p className="text-sm text-ink-muted"><bdi className="tabular-nums">{date}</bdi></p>
        {states}
      </div>
      <div className="flex items-center gap-1">
        <span data-testid="payment-amount" className="whitespace-nowrap text-ink">{amount}</span>
        {children}
      </div>
    </li>
  );
}
