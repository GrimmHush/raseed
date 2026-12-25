import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BillingInterval, SubscriptionStatus, type BillingIntervalValue, type BillingPlan, type BillingSummary } from '@raseed/shared';
import { Button } from '../../components/ui/Button';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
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
  const hasAddOns = sub.extraProjects > 0 || summary.usage.seats.some((seat) => seat.extraSeats > 0);

  const action = (plan: BillingPlan) => {
    const name = t(`billing:plans.${plan.id}`);
    return (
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
    );
  };

  return (
    <PlanOptions
      title={t('billing:subscribe.title')}
      plans={plans}
      currentId={sub.planId}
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
      <SegmentedControl
        name="subscribe-interval"
        variant="toggle"
        label={t('billing:renew.interval')}
        labelHidden
        value={interval}
        onChange={(value) => setInterval(value as BillingIntervalValue)}
        options={Object.values(BillingInterval).map((value) => ({ value, label: t(`billing:interval.${value}`) }))}
      />
    </PlanOptions>
  );
}
