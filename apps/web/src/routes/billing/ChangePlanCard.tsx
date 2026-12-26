import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BillingInterval, type BillingIntervalValue, type BillingPlan, type PaddleChangeInput } from '@raseed/shared';
import { isolateValues } from '../../components/isolateName';
import { Button } from '../../components/ui/Button';
import { IntervalToggle } from './IntervalToggle';
import { PlanOptions } from './PlanOptions';

/**
 * Another plan, another billing period, or both (D-227). To annual starts now. To monthly starts when the paid year ends,
 * on the same plan, and can be taken back until then.
 */
export function ChangePlanCard({ plans, current, interval, nextInterval, renewsAt, day, canBuy, busy, onBuy, onDowngrade, children }: {
  plans: readonly BillingPlan[];
  current: BillingPlan;
  /** The period paid for now, and the one it renews on when that is another. */
  interval: BillingIntervalValue;
  nextInterval: BillingIntervalValue | null;
  renewsAt: string | null;
  day: (iso: string) => string;
  canBuy: boolean;
  busy: boolean;
  onBuy: (title: string, change: PaddleChangeInput) => void;
  onDowngrade: (planId: BillingPlan['id']) => void;
  /** Why nothing can be changed now. */
  children?: ReactNode;
}) {
  const { t } = useTranslation('billing');
  const renewsOn = nextInterval ?? interval;
  const [shown, setShown] = useState<BillingIntervalValue>(renewsOn);
  const switching = shown !== renewsOn;
  // A paid year is not cut short, so nothing starts before it ends and the plan stays as it is.
  const waits = switching && interval === BillingInterval.ANNUAL;

  const action = (plan: BillingPlan) => {
    const name = t(`billing:plans.${plan.id}`);
    const isCurrent = plan.id === current.id;
    if (switching) {
      if (waits && !isCurrent) return null;
      const title = t(`billing:change.${waits && shown === BillingInterval.ANNUAL ? 'keepAnnual' : `switch_${shown}`}`, { plan: name });
      return (
        <Button writes variant={isCurrent ? 'primary' : 'secondary'} loading={busy} disabled={!canBuy} aria-label={title} onClick={() => onBuy(title, { kind: 'PLAN', planId: plan.id, interval: shown })}>
          {t(isCurrent ? `billing:change.${waits && shown === BillingInterval.ANNUAL ? 'keepAnnualShort' : `switchShort_${shown}`}` : 'billing:actions.choose')}
        </Button>
      );
    }
    if (isCurrent) return null;
    return plan.monthlyPriceUsd > current.monthlyPriceUsd ? (
      <Button writes loading={busy} disabled={!canBuy} aria-label={t('billing:change.upgradeLabel', { plan: name })} onClick={() => onBuy(t('billing:quote.upgradeTitle', { plan: name }), { kind: 'PLAN', planId: plan.id })}>
        {t('billing:actions.upgrade')}
      </Button>
    ) : (
      <Button writes variant="ghost" loading={busy} disabled={!canBuy} aria-label={t('billing:change.downgradeLabel', { plan: name })} onClick={() => onDowngrade(plan.id)}>
        {t('billing:actions.downgrade')}
      </Button>
    );
  };

  return (
    <PlanOptions title={t('billing:change.plan')} plans={plans} currentId={current.id} interval={shown} action={action}>
      <IntervalToggle name="change-interval" value={shown} onChange={setShown} />
      {canBuy && switching && (
        <p data-testid="interval-note" className="text-sm text-ink">
          {waits && renewsAt
            ? isolateValues(t, `billing:change.note_${shown}_later`, { date: <bdi className="whitespace-nowrap tabular-nums">{day(renewsAt)}</bdi> })
            : t('billing:change.note_ANNUAL')}
        </p>
      )}
      {children}
    </PlanOptions>
  );
}
