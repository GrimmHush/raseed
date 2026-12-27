/* Explicit ARIA roles on purpose: display:grid on table parts drops their semantics in Safari/VoiceOver. */
/* eslint-disable jsx-a11y/no-redundant-roles, jsx-a11y/no-interactive-element-to-noninteractive-role */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DEFAULT_TIMEZONE, InvoiceStatus, dayInZone, formatInt, platformResolvePaymentSchema, type Invoice, type LocaleValue, type PlatformPayment,
} from '@raseed/shared';
import { useErrorText } from '../auth/formErrors';
import { Alert } from '../components/ui/Alert';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Dialog } from '../components/ui/Dialog';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import {
  STACK_FULL, STACK_HIDE, STACK_LABEL, STACK_TABLE, STACK_TBODY, STACK_TD, STACK_TD_NUM, STACK_THEAD, STACK_TR, TABLE, TH, TH_NUM, cellLabel,
} from '../components/ui/table';
import { TableWrap } from '../components/ui/TableWrap';
import { platformPost } from './platformClient';

const day = (iso: string) => dayInZone(iso, DEFAULT_TIMEZONE);
const INVOICE_TONE = { [InvoiceStatus.OPEN]: 'warning', [InvoiceStatus.PAID]: 'success', [InvoiceStatus.VOID]: 'neutral' } as const;

function useKes() {
  const { t, i18n } = useTranslation('platform');
  return (amount: number) => t('kes', { amount: formatInt(amount, i18n.language as LocaleValue) });
}

export function InvoicesCard({ invoices }: { invoices: Invoice[] }) {
  const { t } = useTranslation('platform');
  const kes = useKes();
  return (
    <Card title={t('detail.invoices')}>
      <TableWrap label={t('detail.invoices')} className="-mx-4 sm:mx-0">
        <table role="table" className={`${TABLE} ${STACK_TABLE}`}>
          <caption className="sr-only">{t('detail.invoices')}</caption>
          <thead role="rowgroup" className={STACK_THEAD}>
            <tr role="row">
              <th role="columnheader" scope="col" className={TH}>{t('detail.col.number')}</th>
              <th role="columnheader" scope="col" className={TH}>{t('detail.col.kind')}</th>
              <th role="columnheader" scope="col" className={TH}>{t('detail.col.status')}</th>
              <th role="columnheader" scope="col" className={TH}>{t('detail.col.date')}</th>
              <th role="columnheader" scope="col" className={TH_NUM}>{t('detail.col.amount')}</th>
            </tr>
          </thead>
          <tbody role="rowgroup" className={STACK_TBODY}>
            {invoices.map((i) => (
              <tr key={i.id} role="row" className={STACK_TR}>
                <td role="cell" className={`${STACK_TD} font-semibold`}><bdi>{i.displayNumber}</bdi></td>
                <td role="cell" className={`${STACK_TD} text-ink-muted`}><bdi>{i.description}</bdi></td>
                <td role="cell" className={STACK_TD}><Badge tone={INVOICE_TONE[i.status]}>{t(`invoiceStatus.${i.status}`)}</Badge></td>
                <td role="cell" className={`${STACK_TD} tabular-nums`}><bdi>{day(i.createdAt)}</bdi></td>
                <td role="cell" className={`${STACK_TD_NUM} font-semibold sm:font-normal`}>{kes(i.amountKes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </Card>
  );
}

export function PaymentsCard({ payments, onDone }: { payments: PlatformPayment[]; onDone: () => void }) {
  const { t } = useTranslation('platform');
  const kes = useKes();
  return (
    <Card title={t('detail.payments')}>
      <TableWrap label={t('detail.payments')} className="-mx-4 sm:mx-0">
        <table role="table" className={`${TABLE} ${STACK_TABLE}`}>
          <caption className="sr-only">{t('detail.payments')}</caption>
          <thead role="rowgroup" className={STACK_THEAD}>
            <tr role="row">
              <th role="columnheader" scope="col" className={TH}>{t('detail.col.date')}</th>
              <th role="columnheader" scope="col" className={TH}>{t('detail.col.method')}</th>
              <th role="columnheader" scope="col" className={TH}>{t('detail.col.reference')}</th>
              <th role="columnheader" scope="col" className={TH}>{t('detail.col.applied')}</th>
              <th role="columnheader" scope="col" className={TH_NUM}>{t('detail.col.amount')}</th>
              <th role="columnheader" scope="col" className={TH_NUM}>{t('detail.col.refunded')}</th>
            </tr>
          </thead>
          <tbody role="rowgroup" className={STACK_TBODY}>
            {payments.map((p) => (
              <tr key={p.id} role="row" className={STACK_TR}>
                <td role="cell" className={`${STACK_TD} align-top tabular-nums`}><bdi>{day(p.paidAt)}</bdi></td>
                <td role="cell" className={`${STACK_TD} align-top`}>{t(`method.${p.method}`)}</td>
                <td role="cell" className={`${STACK_TD} align-top break-words ${STACK_LABEL}`} {...cellLabel(t('detail.col.reference'))}><bdi>{p.providerRef ?? t('none')}</bdi></td>
                <td role="cell" className={`${STACK_TD} align-top ${p.applied ? STACK_HIDE : `${STACK_FULL} order-last sm:order-none`}`}>{p.applied ? t('detail.applied') : <UnappliedCell payment={p} onDone={onDone} />}</td>
                <td role="cell" className={`${STACK_TD_NUM} align-top font-semibold sm:font-normal ${STACK_LABEL}`} {...cellLabel(t('detail.col.amount'))}>{kes(p.amountKes)}</td>
                <td role="cell" className={`${STACK_TD_NUM} align-top ${p.refundedKes > 0 ? STACK_LABEL : STACK_HIDE}`} {...cellLabel(t('detail.col.refunded'))}>{p.refundedKes > 0 ? kes(p.refundedKes) : t('none')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </Card>
  );
}

/**
 * M16 (M15 ruling 36): an unapplied payment's state in the payments table. Unresolved: a Resolve button opening a
 * dialog that asks what was done (the note, required); resolved: the day and the note.
 */
function UnappliedCell({ payment, onDone }: { payment: PlatformPayment; onDone: () => void }) {
  const { t } = useTranslation(['platform', 'common']);
  const { forError, forIssues } = useErrorText();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const noteId = `resolve-note-${payment.id}`;

  function close() {
    setOpen(false);
    setNote('');
    setFieldError(undefined);
    setFormError(null);
  }

  async function submit() {
    setFormError(null);
    const parsed = platformResolvePaymentSchema.safeParse({ note });
    if (!parsed.success) {
      setFieldError(forIssues(parsed.error.issues)['note']);
      return;
    }
    setFieldError(undefined);
    setBusy(true);
    try {
      await platformPost(`/platform/payments/${payment.id}/resolve`, parsed.data);
      close();
      setDone(true);
      onDone();
    } catch (error) {
      setFormError(forError(error));
    } finally {
      setBusy(false);
    }
  }

  const reason = t('platform:detail.unapplied', { reason: payment.unappliedReason ?? '' });
  if (payment.resolvedAt) {
    return (
      <>
        <span className="block">{reason}</span>
        <span className="block text-ink-muted tabular-nums">{t('platform:detail.resolvedOn', { day: dayInZone(payment.resolvedAt, DEFAULT_TIMEZONE) })}</span>
        {payment.resolvedNote && <span className="block text-ink-muted"><bdi>{payment.resolvedNote}</bdi></span>}
      </>
    );
  }
  return (
    <>
      <span className="block">{reason}</span>
      {done && <span role="status" className="block text-success-700">{t('platform:detail.resolve.done')}</span>}
      <Button variant="secondary" size="sm" className="mt-1" onClick={() => setOpen(true)}>{t('platform:detail.resolve.button')}</Button>
      {open && (
        <Dialog
          open
          onClose={close}
          title={t('platform:detail.resolve.title')}
          footer={
            <>
              <Button variant="ghost" className="min-h-11" disabled={busy} onClick={close}>{t('common:actions.cancel')}</Button>
              <Button className="min-h-11" loading={busy} onClick={() => void submit()}>{t('platform:detail.resolve.confirm')}</Button>
            </>
          }
        >
          <form className="space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <p className="text-sm text-ink-muted">{t('platform:detail.resolve.body')}</p>
            <Field id={noteId} label={t('platform:detail.resolve.note')} error={fieldError} required>
              <Input name="note" autoComplete="off" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            {formError && <Alert>{formError}</Alert>}
          </form>
        </Dialog>
      )}
    </>
  );
}

