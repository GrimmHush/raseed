import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SubscriptionStatus, type BillingIntervalValue, type BillingPlan, type BillingSummary } from '@raseed/shared';
import { Button } from '../../components/ui/Button';
import { IntervalToggle } from './IntervalToggle';
import { isolateValues } from '../../components/isolateName';
import { periodPrice, PriceParts, useMoney } from './money';
import { PlanOptions } from './PlanOptions';

/** For a company with no card subscription and no paid time left: pick a plan and go to Paddle's checkout. */
export function SubscribeCard({ plans, summary, busy, onSubscribe, onChoose }: {
  plans: readonly BillingPlan[];
  summary: BillingSummary;
  busy: boolean;
  onSubscribe: (planId: BillingPlan['id'], interval: BillingIntervalValue) => void;
  /** Tries another plan in the trial, free. */
  onChoose: (planId: BillingPlan['id']) => void;
}) {
  const { t } = useTranslation('billing');
  const sub = summary.subscription;
  const trialing = sub.status === SubscriptionStatus.TRIALING;
  const [interval, setInterval] = useState<BillingIntervalValue>(sub.interval);
  const { usd } = useMoney();
  const held = { interval, extraProjects: sub.extraProjects, extraSeats: summary.usage.seats.reduce((sum, seat) => sum + seat.extraSeats, 0) };
  const hasAddOns = held.extraProjects > 0 || held.extraSeats > 0;

  const action = (plan: BillingPlan) => {
    const name = t(`billing:plans.${plan.id}`);
    return (
      <div className="space-y-4">
        {hasAddOns && (
          <div data-testid={`subscribe-total-${plan.id}`}>
            <p className="text-sm font-semibold text-ink">{isolateValues(t, `billing:subscribe.total_${interval}`, { price: usd(periodPrice(plan, held)) })}</p>
            <PriceParts plan={plan} held={held} />
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant={plan.id === sub.planId ? 'primary' : 'secondary'}
            loading={busy}
            aria-label={t('billing:subscribe.buttonLabel', { plan: name })}
            onClick={() => onSubscribe(plan.id, interval)}
          >
            {t('billing:subscribe.button')}
          </Button>
          {trialing && plan.id !== sub.planId && (
            <Button writes variant="ghost" loading={busy} aria-label={t('billing:subscribe.tryLabel', { plan: name })} onClick={() => onChoose(plan.id)}>
              {t('billing:subscribe.try')}
            </Button>
          )}
        </div>
      </div>
    );
  };

  return (
    <PlanOptions
      title={t('billing:subscribe.title')}
      plans={plans}
      // A trial is on a plan, not on a billing period.
      currentId={trialing || interval === sub.interval ? sub.planId : null}
      interval={interval}
      action={action}
      footer={(
        <ul className="list-disc space-y-1 ps-5 text-sm text-ink-muted">
          {trialing && <li>{t('billing:subscribe.trialKept')}</li>}
          <li>{t('billing:subscribe.renews')}</li>
          <li>{t('billing:subscribe.seller')}</li>
          {hasAddOns && <li>{t('billing:subscribe.addOns')}</li>}
        </ul>
      )}
    >
      <IntervalToggle name="subscribe-interval" value={interval} onChange={setInterval} />
    </PlanOptions>
  );
}
