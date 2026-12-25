import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import {
  InvoiceKind,
  InvoiceStatus,
  SubscriptionStatus,
  formatInt,
  type BillingIntervalValue,
  type BillingPlan,
  type Invoice,
  type LocaleValue,
  type PayMethod,
} from '@raseed/shared';
import { useApi } from '../../api/queries';
import { useSubscription } from '../../auth/useSubscription';
import { ReadOnlyReason } from '../../components/ReadOnlyReason';
import { isolateValues } from '../../components/isolateName';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { ExtraProjectsCard, SeatsCard } from './AddOnCards';
import { CancelDialog, CancelLink, ExportCard, offersCancel, scheduledCancel, useCancelDialog } from './CancelSubscription';
import { DowngradeBlocked } from './DowngradeBlocked';
import { InvoicesCard } from './InvoicesCard';
import { PayPanel } from './PayPanel';
import { PlansTable } from './PlansTable';
import { RenewCard } from './RenewCard';
import { SummaryCard } from './SummaryCard';
import { useBillingAct } from './useBillingAct';
import type { BillingPageProps } from './useBillingData';
import { useSubscriptionActions } from './useSubscriptionActions';
import { RetryButton } from '../../components/ui/RetryButton';

/** What the pay form offers when the summary does not say (an API from before M15): both, as before. */
const ALL_METHODS: readonly PayMethod[] = ['MPESA', 'CARD'];

/** A quote the user has seen and not yet confirmed: confirming creates the invoice. */
interface PendingQuote {
  title: string;
  amountText: string;
  confirm: () => Promise<Invoice>;
}

/**
 * D-052: a provider reference is `rsd_<invoice uuid without dashes>_<attempt>`. A card payment returns to
 * `/settings/billing?ref=<reference>` (a provider may append `trxref` and `reference`, the same value), so the
 * invoice is found from it without another lookup. Anything else names no invoice.
 */
function invoiceIdFromReference(reference: string | null): string | null {
  const hex = /^rsd_([0-9a-f]{32})_[0-9]+$/i.exec(reference ?? '')?.[1]?.toLowerCase();
  if (!hex) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Billing by invoice, in KES: each purchase is quoted, invoiced, then paid by M-Pesa or card (D-050 to D-052). */
export function KesBilling({ plans, summary, data, day }: BillingPageProps) {
  const { t, i18n } = useTranslation(['billing', 'common']);
  const locale = i18n.language as LocaleValue;
  const api = useApi();
  const { refetch: refetchSubscription } = useSubscription();
  const { invoices, load, loadError } = data;
  const { busy, error, setError, blocked, act, clear } = useBillingAct();
  const { choosePlan, setExtraProjects, cancel, undoCancel, requestExport } = useSubscriptionActions(act, data);

  const cancelDialog = useCancelDialog(summary.subscription);

  const [pending, setPending] = useState<PendingQuote | null>(null);
  const [payTarget, setPayTarget] = useState<Invoice | null>(null);
  // I1: opened from a provider's return, the panel starts in the polling phase (the payment is in flight).
  const [returning, setReturning] = useState(false);
  const [params, setParams] = useSearchParams();
  const returnRef = params.get('ref') ?? params.get('reference');
  const [renewInterval, setRenewInterval] = useState<BillingIntervalValue | null>(null);

  // I1: back from the card page. Once the invoices are read, open the one the reference names, polling until
  // it is PAID (then `onPaid` re-reads the summary and /me). The query is dropped so a reload does not reopen it.
  // M15 Task 13 fix round 1 (M3): the list holds one page, so an invoice older than it is looked up among the
  // summary's open invoices, then read on its own.
  useEffect(() => {
    if (!returnRef) return;
    const id = invoiceIdFromReference(returnRef);
    const target = id ? (invoices.find((inv) => inv.id === id) ?? summary.openInvoices.find((inv) => inv.id === id)) : undefined;
    if (target) {
      setPayTarget(target);
      setReturning(true);
    } else if (id) {
      // An unknown or foreign id answers 404: nothing opens, as before.
      api.billingInvoice(id).then(
        (found) => { setPayTarget(found); setReturning(true); },
        () => undefined,
      );
    }
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const key of ['ref', 'reference', 'trxref']) next.delete(key);
      return next;
    }, { replace: true });
  }, [api, returnRef, summary, invoices, setParams]);

  const reloadAfterPayment = useCallback(async () => {
    await load();
    await refetchSubscription();
  }, [load, refetchSubscription]);

  if (loadError) {
    return (
      <>
        <Alert>{loadError}</Alert>
        <RetryButton onRetry={() => load()} />
      </>
    );
  }

  const kes = (amount: number) => t('billing:kes', { amount: formatInt(amount, locale) });
  const priceCell = (amountKes: number, amountUsd: number) => (
    <>
      {kes(amountKes)}
      <span className="block text-xs text-ink-subtle"><bdi>{t('billing:usdApprox', { amount: formatInt(amountUsd, locale) })}</bdi></span>
    </>
  );

  const offerInvoice = (invoice: Invoice) => {
    setPending(null);
    setReturning(false);
    setPayTarget(invoice);
    void load();
  };

  const quoteUpgrade = (planId: BillingPlan['id']) =>
    act(async () => {
      const quote = await api.billingQuote({ kind: InvoiceKind.UPGRADE, planId });
      setPending({
        title: t('billing:quote.upgradeTitle', { plan: t(`billing:plans.${planId}`) }),
        amountText: t('billing:quote.upgradeAmount', { amount: kes(quote.amountKes) }),
        confirm: () => api.billingUpgrade({ planId }),
      });
    });

  const checkout = (planId: BillingPlan['id'], interval: BillingIntervalValue) =>
    act(async () => {
      offerInvoice(await api.billingCheckout({ planId, interval }));
    });

  const quoteSeats = (projectId: string, name: string, count: number) =>
    act(async () => {
      const quote = await api.billingQuote({ kind: InvoiceKind.EXTRA_SEAT, projectId, qty: count });
      setPending({
        title: t('billing:quote.seatsTitle', { count, name }),
        amountText: t('billing:quote.seatsAmount', { amount: kes(quote.amountKes) }),
        confirm: () => api.billingBuyExtraSeats({ projectId, qty: count }),
      });
    });

  const quoteProjects = (count: number) =>
    act(async () => {
      const quote = await api.billingQuote({ kind: InvoiceKind.EXTRA_PROJECT, qty: count });
      setPending({
        title: t('billing:quote.projectsTitle', { count }),
        amountText: t('billing:quote.projectsAmount', { amount: kes(quote.amountKes) }),
        confirm: () => api.billingBuyExtraProjects(count),
      });
    });

  const confirmPending = () =>
    act(async () => {
      if (pending) offerInvoice(await pending.confirm());
    });

  const sub = summary.subscription;
  const status = sub.status;
  const cancelsAt = scheduledCancel(sub);
  const interval = renewInterval ?? sub.interval;
  const current = plans.find((p) => p.id === sub.planId) ?? summary.plan;
  const trialing = status === SubscriptionStatus.TRIALING;
  const active = status === SubscriptionStatus.ACTIVE;
  const openPay = (invoice: Invoice) => { setReturning(false); setPayTarget(invoice); };

  const planAction = (plan: BillingPlan) => {
    // D-051: checkout is allowed in every status; from CANCELLED it restores ACTIVE.
    if (!trialing && !active) return <Button loading={busy} onClick={() => void checkout(plan.id, interval)}>{t('billing:actions.renewPlan')}</Button>;
    if (plan.id === sub.planId) return null;
    if (trialing) return <Button writes loading={busy} onClick={() => void choosePlan(plan.id)}>{t('billing:actions.choose')}</Button>;
    if (plan.monthlyPriceKes > current.monthlyPriceKes) {
      return <Button writes loading={busy} onClick={() => void quoteUpgrade(plan.id)}>{t('billing:actions.upgrade')}</Button>;
    }
    return <Button writes variant="ghost" loading={busy} onClick={() => void choosePlan(plan.id)}>{t('billing:actions.downgrade')}</Button>;
  };

  return (
    <>
      {error && !cancelDialog.open && <Alert>{error}</Alert>}

      {payTarget && (
        <PayPanel
          key={`${payTarget.id}:${returning ? 'return' : 'pay'}`}
          invoice={payTarget}
          kes={kes}
          methods={summary.paymentMethods ?? ALL_METHODS}
          returning={returning}
          onClose={() => { setPayTarget(null); setReturning(false); }}
          onPaid={reloadAfterPayment}
        />
      )}

      <SummaryCard summary={summary} day={day} />

      <RenewCard
        // I3 (D-050): an open renewal invoice is paid, not replaced -- its M-Pesa prompt may already be on a phone.
        openRenewal={summary.openInvoices.find((inv) => inv.kind === InvoiceKind.SUBSCRIPTION && inv.status === InvoiceStatus.OPEN) ?? null}
        kes={kes}
        interval={interval}
        busy={busy}
        onInterval={setRenewInterval}
        onPay={openPay}
        onRenew={() => void checkout(sub.planId, interval)}
      />

      {pending && (
        <Card title={pending.title} className="space-y-3 !border-brand-300">
          <p className="text-ink">{pending.amountText}</p>
          <p className="text-sm text-ink-muted">{t('billing:vatNote')}</p>
          <p className="text-sm text-ink-muted">{t('billing:refundRule')}</p>
          <div className="flex flex-wrap gap-2">
            <Button writes loading={busy} onClick={() => void confirmPending()}>{t('billing:quote.confirm')}</Button>
            <Button variant="ghost" onClick={() => setPending(null)}>{t('billing:quote.dismiss')}</Button>
          </div>
        </Card>
      )}

      <Card title={t('billing:table.title')} className="space-y-3">
        <ReadOnlyReason />
        {blocked && <DowngradeBlocked block={blocked} summary={summary} />}
        <PlansTable plans={plans} currentId={sub.planId} price={priceCell} action={planAction} />
        <p className="text-sm text-ink-muted">{t('billing:vatNote')}</p>
      </Card>

      {(trialing || active) && (
        <SeatsCard
          seats={summary.usage.seats}
          trialing={trialing}
          price={t('billing:seats.price', { price: kes(current.extraSeatPriceKes) })}
          busy={busy}
          onBuy={(seat, count) => void quoteSeats(seat.projectId, seat.name, count)}
        />
      )}

      <ExtraProjectsCard
        owned={sub.extraProjects}
        trialing={trialing}
        canBuy={active}
        price={t('billing:extraProjects.price', { price: kes(current.extraProjectPriceKes) })}
        busy={busy}
        onBuy={(count) => void quoteProjects(count)}
        onSet={setExtraProjects}
      />

      <InvoicesCard
        title={t('billing:invoices.title')}
        invoices={invoices}
        kes={kes}
        day={day}
        hasMore={data.hasMoreInvoices}
        loadingMore={data.loadingMore}
        onLoadMore={() => void data.loadMoreInvoices(setError)}
        onPay={openPay}
      />

      {cancelsAt && (
        <Card title={t('billing:cancel.title')} className="space-y-3">
          <p data-testid="cancel-scheduled" className="text-sm text-ink">
            {isolateValues(t, 'billing:cancel.scheduled', { date: <bdi className="tabular-nums">{day(cancelsAt)}</bdi> })}
          </p>
          <Button loading={busy} onClick={() => void undoCancel()}>{t('billing:cancel.undo')}</Button>
        </Card>
      )}
      {offersCancel(sub, false) && <CancelLink onOpen={() => { clear(); cancelDialog.setOpen(true); }} />}
      {cancelDialog.open && (
        <CancelDialog
          sub={sub}
          day={day}
          busy={busy}
          error={error}
          onCancel={(why) => void cancel(why).then((cancelled) => { if (cancelled) cancelDialog.setOpen(false); })}
          onClose={() => { clear(); cancelDialog.setOpen(false); }}
        />
      )}
      <ExportCard sub={sub} busy={busy} onRequest={() => void requestExport()} />
    </>
  );
}
