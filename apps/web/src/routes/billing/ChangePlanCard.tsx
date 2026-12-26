import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { BillingIntervalValue, BillingPlan, PaddleBilling, PaddleChangeInput } from '@raseed/shared';
import { isolateValues } from '../../components/isolateName';
import { Button } from '../../components/ui/Button';
import { IntervalToggle } from './IntervalToggle';
import { PlanOptions } from './PlanOptions';
import type { PlanStep } from './useCardPurchases';

export type NextPurchase = NonNullable<NonNullable<PaddleBilling['subscription']>['next']>;

/**
 * How many extra projects go with `plan` (D-231): as many as it takes to have the projects ordered for the next payment,
 * on whichever is larger of today's plan and the one that comes then. Never more than there are, today or then.
 */
function neededOn(plan: BillingPlan, current: BillingPlan, comes: BillingPlan, extras: { today: number; waiting: number }): number {
  if (plan.id === comes.id) return extras.waiting;
  if (plan.maxProjects === null) return 0;
  const ordered = Math.max(current.maxProjects ?? Infinity, comes.maxProjects ?? Infinity) + extras.waiting;
  return Math.min(Math.max(extras.today, extras.waiting), Math.max(0, ordered - plan.maxProjects));
}

/**
 * Another plan, another billing period, or both (D-227, D-229). A larger plan starts now or with the next payment, as the user
 * chooses in the next step; a smaller one, and another period, start with the next payment.
 */
export function ChangePlanCard({ plans, current, interval, extras, next, renewsAt, day, canBuy, busy, onChange, children }: {
  plans: readonly BillingPlan[];
  current: BillingPlan;
  /** The period paid for now. */
  interval: BillingIntervalValue;
  /** What the company has on top of its plan. */
  extras: { extraSeats: number; extraProjects: number };
  /** What the next payment changes, if anything. */
  next: NextPurchase | null;
  renewsAt: string | null;
  day: (iso: string) => string;
  canBuy: boolean;
  busy: boolean;
  /** More than one change: the ways to make it, for the user to choose from. */
  onChange: (title: string, changes: PaddleChangeInput[], step: PlanStep) => void;
  /** Why nothing can be changed now. */
  children?: ReactNode;
}) {
  const { t } = useTranslation('billing');
  const renewsOn = { planId: next?.planId ?? current.id, interval: next?.interval ?? interval };
  const [shown, setShown] = useState<BillingIntervalValue>(renewsOn.interval);
  const waiting = next?.extraProjects ?? extras.extraProjects;
  const comes = plans.find((p) => p.id === renewsOn.planId) ?? current;
  const most = Math.max(extras.extraProjects, waiting);
  const date = renewsAt && <bdi className="whitespace-nowrap tabular-nums">{day(renewsAt)}</bdi>;

  const action = (plan: BillingPlan) => {
    const name = t(`billing:plans.${plan.id}`);
    const larger = plan.monthlyPriceUsd > current.monthlyPriceUsd;
    const chosen = plan.id === renewsOn.planId && shown === renewsOn.interval;
    const needed = neededOn(plan, current, comes, { today: extras.extraProjects, waiting });
    // What can be kept is asked once, for a larger plan: a larger one that waits may already have let some go.
    const asks = larger && plan.id !== comes.id;
    const kept = comes.monthlyPriceUsd > current.monthlyPriceUsd ? most : waiting;
    const extraProjects = asks ? Math.max(needed, kept) : needed;
    const step: PlanStep = { plan, interval: shown, extraSeats: next?.extraSeats ?? extras.extraSeats, extraProjects, needed };
    const change = { kind: 'PLAN' as const, planId: plan.id, interval: shown, ...(needed === waiting ? {} : { extraProjects: needed }) };
    const button = (label: string, title: string, variant: 'primary' | 'secondary' | 'ghost', changes: PaddleChangeInput[]) => (
      <Button writes variant={variant} loading={busy} disabled={!canBuy} aria-label={title} onClick={() => onChange(title, changes, step)}>{label}</Button>
    );
    if (chosen) {
      if (plan.id === current.id && shown === interval) return null;
      return (
        <div className="space-y-2">
          {date && <p data-testid="plan-starts" className="text-sm font-semibold text-ink">{isolateValues(t, 'billing:change.starts', { date })}</p>}
          {larger && button(t('billing:change.startNow'), t('billing:change.startNowLabel', { plan: name }), 'secondary', [{ ...change, when: 'NOW' }])}
        </div>
      );
    }
    const switching = shown !== interval;
    if (plan.id === current.id) {
      return switching
        ? button(t(`billing:change.switchShort_${shown}`), t(`billing:change.switch_${shown}`, { plan: name }), 'primary', [change])
        : button(t('billing:change.keep'), t('billing:change.keepLabel', { plan: name }), 'primary', [change]);
    }
    const title = t(switching ? `billing:change.switch_${shown}` : larger ? 'billing:change.upgradeLabel' : 'billing:change.downgradeLabel', { plan: name });
    if (larger) return button(t('billing:actions.upgrade'), title, 'primary', [{ ...change, when: 'NOW' }, { ...change, when: 'RENEWAL' }]);
    return button(t('billing:actions.downgrade'), title, 'ghost', [change]);
  };

  return (
    <PlanOptions title={t('billing:change.plan')} plans={plans} currentId={shown === interval ? current.id : null} interval={shown} action={action}>
      <IntervalToggle name="change-interval" value={shown} onChange={setShown} />
      {canBuy && date && shown !== interval && <p data-testid="interval-note" className="text-sm text-ink">{isolateValues(t, `billing:change.note_${shown}`, { date })}</p>}
      {children}
    </PlanOptions>
  );
}
