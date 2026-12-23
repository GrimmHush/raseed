import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { SubscriptionStatus, formatInt, type BillingPlan, type LocaleValue } from '@raseed/shared';
import { useApi } from '../../api/queries';
import { useSubscription } from '../../auth/useSubscription';
import { isolateValues } from '../../components/isolateName';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { ExtraProjectsCard, SeatsCard } from './AddOnCards';
import { CancelCard, ExportCard, scheduledCancel } from './CancelCard';
import { ConfirmChangeCard } from './ConfirmChangeCard';
import { FocusOnShow } from './FocusOnShow';
import { InvoicesCard } from './InvoicesCard';
import { DoneNotice, PaidNotice, PaymentFailedNotice } from './PaddleNotices';
import { PaymentsCard } from './PaymentsCard';
import { SubscribeCard } from './SubscribeCard';
import { SummaryCard } from './SummaryCard';
import { useBillingAct } from './useBillingAct';
import type { BillingPageProps } from './useBillingData';
import { useCardPurchases } from './useCardPurchases';
import { usePaidReturn } from './usePaidReturn';
import { useSubscriptionActions } from './useSubscriptionActions';
import { UsdPlansCard, useAddOnPrice } from './UsdPlansCard';
import { RetryButton } from '../../components/ui/RetryButton';

/** Billing by card subscription, in USD (M31, D-203): Paddle sells and charges, this page starts it and shows it. */
export function PaddleBilling({ plans, summary, data, companyName, day }: BillingPageProps) {
  const { t, i18n } = useTranslation(['billing', 'common']);
  const api = useApi();
  const { refetch } = useSubscription();
  const { load, setSummary, invoices, loadError } = data;
  const { busy, error, setError, blocked, act } = useBillingAct();
  const { choosePlan, setExtraProjects, cancel, undoCancel, requestExport } = useSubscriptionActions(act, data);
  const refresh = useCallback(async () => {
    await load();
    await refetch();
  }, [load, refetch]);
  const { pending, done, preview, askDowngrade, dismiss, confirm } = useCardPurchases(act, { choosePlan, refresh });
  const paidPhase = usePaidReturn(summary, setSummary, refetch);

  const sub = summary.subscription;
  const addOnPrice = useAddOnPrice(sub.interval);
  const card = summary.paddle?.subscription ?? null;
  const payments = summary.paddle?.payments ?? [];
  const current = plans.find((p) => p.id === sub.planId) ?? summary.plan;
  const active = sub.status === SubscriptionStatus.ACTIVE;
  const trialing = sub.status === SubscriptionStatus.TRIALING;
  // A payment may be on its way: offering to pay again could charge twice.
  const awaitingPayment = paidPhase === 'confirming' || paidPhase === 'timeout';
  const overdue = card !== null && (card.status === 'past_due' || sub.status === SubscriptionStatus.GRACE);
  const cancelling = scheduledCancel(sub) !== null || (card?.cancelsAt ?? null) !== null;
  const subscribed = active && card !== null;
  const canBuy = subscribed && !cancelling;

  // The same tab: a popup would be blocked after the wait for the address, and an installed app has no tabs.
  const goTo = (ask: () => Promise<{ url: string }>) =>
    void act(async () => { window.location.assign((await ask()).url); }, 'paddle');
  const updateCard = () => goTo(() => api.paddleCardPage());

  const changeAction = (plan: BillingPlan) => {
    if (plan.id === sub.planId || !canBuy) return null;
    const name = t(`billing:plans.${plan.id}`);
    return plan.monthlyPriceUsd > current.monthlyPriceUsd ? (
      <Button writes loading={busy} aria-label={t('billing:change.upgradeLabel', { plan: name })} onClick={() => void preview(t('billing:quote.upgradeTitle', { plan: name }), { kind: 'PLAN', planId: plan.id })}>
        {t('billing:actions.upgrade')}
      </Button>
    ) : (
      <Button writes variant="ghost" loading={busy} aria-label={t('billing:change.downgradeLabel', { plan: name })} onClick={() => askDowngrade(plan.id)}>
        {t('billing:actions.downgrade')}
      </Button>
    );
  };

  return (
    <>
      {error && <FocusOnShow key={error}><Alert>{error}</Alert></FocusOnShow>}
      {loadError && (
        <>
          <Alert>{loadError}</Alert>
          <RetryButton onRetry={() => load()} />
        </>
      )}
      <PaidNotice phase={paidPhase} />
      {done && <DoneNotice done={done} />}
      {overdue && !awaitingPayment && <PaymentFailedNotice busy={busy} onUpdateCard={updateCard} />}
      {pending && <ConfirmChangeCard pending={pending} day={day} busy={busy} onConfirm={() => void confirm()} onDismiss={dismiss} />}

      <SummaryCard summary={summary} day={day} nextPayment={overdue || cancelling ? null : card?.nextBilledAt}>
        {card && !overdue && !awaitingPayment && <Button variant="secondary" loading={busy} onClick={updateCard}>{t('billing:card.update')}</Button>}
      </SummaryCard>

      {!card && !active && !awaitingPayment && (
        <SubscribeCard
          plans={plans}
          summary={summary}
          blocked={blocked}
          busy={busy}
          onSubscribe={(planId, interval) => goTo(() => api.paddleCheckout({ planId, interval }))}
          onChoose={(planId) => void choosePlan(planId)}
        />
      )}
      {!card && active && sub.periodEndsAt && (
        <Card title={t('billing:subscribe.title')}>
          <p className="text-sm text-ink">
            {isolateValues(t, 'billing:subscribe.later', { date: <bdi className="tabular-nums">{day(sub.periodEndsAt)}</bdi> })}
          </p>
        </Card>
      )}
      {subscribed && (
        <UsdPlansCard title={t('billing:table.title')} plans={plans} summary={summary} interval={sub.interval} blocked={blocked} action={changeAction}>
          {cancelling && <p className="text-sm text-ink">{t('billing:change.cancelling')}</p>}
        </UsdPlansCard>
      )}

      {(trialing || canBuy) && (
        <SeatsCard
          seats={summary.usage.seats}
          trialing={trialing}
          price={addOnPrice('seat', current.extraSeatPriceUsd)}
          busy={busy}
          onBuy={({ projectId, name }, count) => void preview(t('billing:quote.seatsTitle', { count, name }), { kind: 'EXTRA_SEATS', projectId, qty: count })}
        />
      )}
      {(trialing || canBuy || (sub.extraProjects > 0 && !cancelling)) && (
        <ExtraProjectsCard
          owned={sub.extraProjects}
          trialing={trialing}
          canBuy={canBuy}
          price={addOnPrice('project', current.extraProjectPriceUsd)}
          busy={busy}
          lowerNote={card ? t('billing:change.lowerNote') : undefined}
          onBuy={(count) => void preview(t('billing:quote.projectsTitle', { count }), { kind: 'EXTRA_PROJECTS', qty: count })}
          onSet={(count) => { dismiss(); return setExtraProjects(count); }}
        />
      )}

      <PaymentsCard payments={payments} day={day} busy={busy} onInvoice={(id) => goTo(() => api.paddleInvoice(id))} />
      {invoices.length > 0 && (
        <InvoicesCard
          title={t('billing:payments.earlierInvoices')}
          invoices={invoices}
          kes={(amount) => t('billing:kes', { amount: formatInt(amount, i18n.language as LocaleValue) })}
          day={day}
          hasMore={data.hasMoreInvoices}
          loadingMore={data.loadingMore}
          onLoadMore={() => void data.loadMoreInvoices(setError)}
        />
      )}

      <CancelCard sub={sub} companyName={companyName} day={day} busy={busy} ended={summary.paddle?.ended ?? false} onCancel={(why) => { dismiss(); void cancel(why); }} onUndo={() => { dismiss(); void undoCancel(); }} />
      <ExportCard sub={sub} busy={busy} onRequest={() => void requestExport()} />
    </>
  );
}
