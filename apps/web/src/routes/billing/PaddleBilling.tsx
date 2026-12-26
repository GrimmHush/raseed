import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SubscriptionStatus, type PaddleChangeInput } from '@raseed/shared';
import { useApi } from '../../api/queries';
import { useSubscription } from '../../auth/useSubscription';
import { Alert } from '../../components/ui/Alert';
import { Button } from '../../components/ui/Button';
import { RetryButton } from '../../components/ui/RetryButton';
import { AddOnDialog, setsInTrial, type AddOn } from './AddOnDialog';
import { CancelDialog, CancelLink, ExportCard, offersCancel, scheduledCancel, useCancelDialog } from './CancelSubscription';
import { ChangePlanCard } from './ChangePlanCard';
import { ConfirmChangeDialog } from './ConfirmChangeDialog';
import { DowngradeBlocked } from './DowngradeBlocked';
import { FocusOnShow } from './FocusOnShow';
import { useAddOnPrice, useMoney } from './money';
import { isolateValues } from '../../components/isolateName';
import { DoneNotice, PaidNotice, PaymentFailedNotice } from './PaddleNotices';
import { HoldReason } from './HoldReason';
import { NextChanges } from './NextChanges';
import { PaymentsCard } from './PaymentsCard';
import { PlanCard } from './PlanCard';
import { SubscribeCard } from './SubscribeCard';
import { UsageCard } from './UsageCard';
import { useBillingAct } from './useBillingAct';
import type { BillingPageProps } from './useBillingData';
import { useCardPurchases, type ChangeOption } from './useCardPurchases';
import { usePaidReturn } from './usePaidReturn';
import { purchaseHold } from './purchaseHold';
import { useSubscriptionActions } from './useSubscriptionActions';

/**
 * Billing by card subscription, in USD (M31, D-203): Paddle sells and charges, this page starts it and shows it. In
 * order (D-220): the subscription, the plans when one is to be chosen, projects and seats, payments. Every change is
 * asked and confirmed in a dialog.
 */
export function PaddleBilling({ plans, summary, data, day }: BillingPageProps) {
  const { t } = useTranslation(['billing', 'common']);
  const api = useApi();
  const { refetch } = useSubscription();
  const { load, setSummary, invoices, loadError } = data;
  const { busy, error, setError, blocked, act, clear } = useBillingAct();
  const { choosePlan, setExtraProjects, setExtraSeats, cancel, undoCancel, requestExport } = useSubscriptionActions(act, data);
  const refresh = useCallback(async () => {
    await load();
    await refetch();
  }, [load, refetch]);
  const { pending, done, preview, dismiss, confirm, undo } = useCardPurchases(act, { refresh });
  const paidPhase = usePaidReturn(summary, setSummary, refetch);
  const [choosingPlan, setChoosingPlan] = useState(false);
  const [addOn, setAddOn] = useState<AddOn | null>(null);
  const cancelDialog = useCancelDialog(summary.subscription);

  const sub = summary.subscription;
  const addOnPrice = useAddOnPrice(sub.interval);
  const { usd } = useMoney();
  const card = summary.paddle?.subscription ?? null;
  const next = card?.next ?? null;
  const payments = summary.paddle?.payments ?? [];
  const current = plans.find((p) => p.id === sub.planId) ?? summary.plan;
  const active = sub.status === SubscriptionStatus.ACTIVE;
  const trialing = sub.status === SubscriptionStatus.TRIALING;
  // A payment may be on its way: offering to pay again could charge twice.
  const awaitingPayment = paidPhase === 'confirming' || paidPhase === 'timeout';
  const overdue = card !== null && (card.status === 'past_due' || sub.status === SubscriptionStatus.GRACE);
  const cancelling = scheduledCancel(sub) !== null || (card?.cancelsAt ?? null) !== null;
  // Once Paddle has ended the subscription nothing would renew, so there is nothing to undo.
  const undoable = scheduledCancel(sub) !== null && !summary.paddle?.ended;
  const subscribed = active && card !== null;
  // Not while a payment is failing: Paddle would go on asking for the old amount.
  const canBuy = subscribed && !cancelling && !overdue;
  // Paying customers always see what they could change; while they cannot, the page says why and what to do (D-223).
  const hold = canBuy ? null : purchaseHold({ trialing, active, hasCard: card !== null, cancelling, overdue });
  const showsPlans = !awaitingPayment && (card !== null || active);
  // An error belongs in the dialog that asked; the page shows it once none is open.
  const inDialog = pending !== null || addOn !== null || cancelDialog.open;

  // The same tab: a popup would be blocked after the wait for the address, and an installed app has no tabs.
  const goTo = (ask: () => Promise<{ url: string }>) =>
    void act(async () => { window.location.assign((await ask()).url); }, 'paddle');
  const updateCard = () => goTo(() => api.paddleCardPage());

  const askAddOn = (wanted: AddOn | null) => {
    dismiss();
    clear();
    setAddOn(wanted);
  };
  /** More starts now or later, as chosen in the next step; fewer waits for the next payment. */
  const asked = (wanted: AddOn, count: number): Promise<boolean> => {
    const buy = (title: string, change: PaddleChangeInput & { when?: unknown }) => preview(title, [{ ...change, when: 'NOW' }, { ...change, when: 'RENEWAL' }] as PaddleChangeInput[]);
    switch (wanted.kind) {
      case 'seats': return buy(t('billing:quote.seatsTitle', { count, name: wanted.project.name }), { kind: 'EXTRA_SEATS', projectId: wanted.project.id, qty: count });
      case 'projects': return buy(t('billing:quote.projectsTitle', { count }), { kind: 'EXTRA_PROJECTS', qty: count });
      case 'fewerSeats': return canBuy
        ? preview(t('billing:usage.fewerSeatsLabel', { name: wanted.project.name }), [{ kind: 'FEWER_SEATS', projectId: wanted.project.id, qty: (wanted.held?.owned ?? 0) - count }])
        : setExtraSeats(wanted.project.id, count);
      case 'lower': return canBuy ? preview(t('billing:usage.fewerProjects'), [{ kind: 'FEWER_PROJECTS', qty: (wanted.held?.owned ?? 0) - count }]) : setExtraProjects(count);
      case 'set': return setExtraProjects(count);
      case 'setSeats': return setExtraSeats(wanted.project.id, count);
    }
  };
  const submitAddOn = async (count: number) => {
    if (!addOn) return;
    const accepted = await asked(addOn, count);
    if (accepted) setAddOn(null);
  };
  const priceOf = (wanted: AddOn) => {
    const [kind, dollars] = 'project' in wanted ? ['seat', current.extraSeatPriceUsd] as const : ['project', current.extraProjectPriceUsd] as const;
    return setsInTrial(wanted) ? isolateValues(t, `billing:usage.trialPrice_${kind}`, { price: usd(dollars) }) : addOnPrice(kind, dollars);
  };
  const confirmChange = async (option: ChangeOption) => {
    await confirm(option);
    setChoosingPlan(false);
  };

  return (
    <>
      {!inDialog && (blocked || error) && (
        <FocusOnShow key={error}>{blocked ? <DowngradeBlocked block={blocked} summary={summary} /> : <Alert>{error}</Alert>}</FocusOnShow>
      )}
      {loadError && (
        <>
          <Alert>{loadError}</Alert>
          <RetryButton onRetry={() => load()} />
        </>
      )}
      <PaidNotice phase={paidPhase} />
      {done && <DoneNotice done={done} />}
      {overdue && !awaitingPayment && <PaymentFailedNotice busy={busy} onUpdateCard={updateCard} />}

      <PlanCard
        summary={summary}
        plan={current}
        day={day}
        nextPayment={overdue || cancelling ? null : (card?.nextBilledAt ?? null)}
        renews={card !== null}
        actions={(showsPlans || (undoable && !awaitingPayment)) && (
          <>
            {showsPlans && (
              <Button variant="secondary" aria-expanded={choosingPlan} onClick={() => setChoosingPlan((shown) => !shown)}>{t('billing:change.plan')}</Button>
            )}
            {undoable && !overdue && <Button loading={busy} onClick={() => { dismiss(); void undoCancel(); }}>{t('billing:cancel.undo')}</Button>}
            {card && !overdue && <Button variant="secondary" loading={busy} onClick={updateCard}>{t('billing:card.update')}</Button>}
          </>
        )}
        footer={!cancelling && offersCancel(sub, card !== null) && (
          <CancelLink onOpen={() => { dismiss(); clear(); cancelDialog.setOpen(true); }} />
        )}
      >
        {next && card?.nextBilledAt && (
          <NextChanges
            summary={summary}
            next={next}
            plan={plans.find((p) => p.id === next.planId) ?? current}
            date={<bdi className="whitespace-nowrap tabular-nums">{day(card.nextBilledAt)}</bdi>}
            busy={busy}
            onUndo={canBuy ? () => { clear(); void undo(); } : undefined}
          />
        )}
      </PlanCard>

      {!card && !active && !awaitingPayment && (
        <SubscribeCard
          plans={plans}
          summary={summary}
          busy={busy}
          onSubscribe={(planId, interval) => goTo(() => api.paddleCheckout({ planId, interval }))}
          onChoose={(planId) => void choosePlan(planId)}
        />
      )}
      {showsPlans && choosingPlan && (
        <ChangePlanCard
          plans={plans}
          current={current}
          interval={sub.interval}
          extras={{ extraProjects: sub.extraProjects, extraSeats: summary.usage.seats.reduce((sum, seat) => sum + seat.extraSeats, 0) }}
          key={`${sub.interval}-${next?.interval ?? ''}`}
          next={next}
          renewsAt={card?.nextBilledAt ?? null}
          day={day}
          canBuy={canBuy}
          busy={busy}
          onChange={(title, changes, step) => void preview(title, changes, step)}
        >
          {hold && <HoldReason hold={hold} periodEndsAt={sub.periodEndsAt} day={day} />}
        </ChangePlanCard>
      )}

      <UsageCard
        summary={summary}
        plan={(canBuy && plans.find((p) => p.id === next?.planId)) || current}
        trialing={trialing}
        canBuy={canBuy}
        cancelling={cancelling}
        // Only a live card changes what the next payment is for; otherwise today's number is what changes.
        next={canBuy ? next : null}
        busy={busy}
        reason={!awaitingPayment && hold && <HoldReason hold={hold} periodEndsAt={sub.periodEndsAt} day={day} />}
        onAsk={askAddOn}
      />

      {(!trialing || payments.length > 0 || invoices.length > 0) && (
        <PaymentsCard
          payments={payments}
          invoices={invoices}
          day={day}
          busy={busy}
          onInvoice={(id) => goTo(() => api.paddleInvoice(id))}
          more={data.hasMoreInvoices ? { loading: data.loadingMore, load: () => void data.loadMoreInvoices(setError) } : null}
        />
      )}
      <ExportCard sub={sub} busy={busy} onRequest={() => void requestExport()} />

      {pending ? (
        <ConfirmChangeDialog pending={pending} day={day} busy={busy} onConfirm={(option) => void confirmChange(option)} onDismiss={dismiss} />
      ) : addOn ? (
        <AddOnDialog
          addOn={addOn}
          price={priceOf(addOn)}
          // With a card subscription fewer waits for the next payment; without one it applies at once.
          lowerNote={canBuy ? 'billing:usage.fewerNote' : overdue ? 'billing:usage.overdueNote' : card || active ? 'billing:change.lowerNote' : 'billing:usage.beforePayingNote'}
          busy={busy}
          error={error}
          onSubmit={(count) => void submitAddOn(count)}
          onClose={() => askAddOn(null)}
        />
      ) : cancelDialog.open && (
        <CancelDialog
          sub={sub}
          day={day}
          busy={busy}
          error={error}
          onCancel={(why) => void cancel(why).then((cancelled) => { if (cancelled) cancelDialog.setOpen(false); })}
          onClose={() => { clear(); cancelDialog.setOpen(false); }}
        />
      )}
    </>
  );
}
