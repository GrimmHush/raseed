import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SubscriptionStatus, type BillingIntervalValue, type BillingPlan, type BillingSummary } from '@raseed/shared';
import { Button } from '../../components/ui/Button';
import type { DowngradeBlock } from './DowngradeBlocked';
import { IntervalSelect } from './IntervalSelect';
import { UsdPlansCard } from './UsdPlansCard';

/** For a company with no card subscription and no paid time left: pick a plan and go to Paddle's checkout. */
export function SubscribeCard({ plans, summary, blocked, busy, onSubscribe, onChoose }: {
  plans: readonly BillingPlan[];
  summary: BillingSummary;
  blocked: DowngradeBlock | null;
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
        <Button loading={busy} aria-label={t('billing:subscribe.buttonLabel', { plan: name })} onClick={() => onSubscribe(plan.id, interval)}>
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
    <UsdPlansCard title={t('billing:subscribe.title')} plans={plans} summary={summary} interval={interval} blocked={blocked} action={action}>
      <ul className="list-disc space-y-1 ps-5 text-sm text-ink">
        {trialing && <li>{t('billing:subscribe.trialKept')}</li>}
        <li>{t('billing:subscribe.renews')}</li>
        <li>{t('billing:subscribe.seller')}</li>
        {hasAddOns && <li>{t('billing:subscribe.addOns')}</li>}
      </ul>
      <IntervalSelect value={interval} onChange={setInterval} label={t('billing:renew.interval')} />
    </UsdPlansCard>
  );
}
