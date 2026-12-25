import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { formatInt, type BillingPlan, type LocaleValue } from '@raseed/shared';
import { annualIsTenMonths } from '../../api/publicPlans';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { SegmentedControl } from '../../components/ui/SegmentedControl';
import { useCountTo } from '../../components/ui/useCountTo';
import { TRIAL_LINK } from './LandingTopBar';

type Interval = 'monthly' | 'annual';
const PLAN_IDS: BillingPlan['id'][] = ['BASIC', 'PROFESSIONAL', 'ENTERPRISE'];

/** The plans come from the Landing, which also builds the page's JSON-LD from them (M19 T2). */
export function LandingPricing({ plans, failed }: { plans: BillingPlan[] | null; failed: boolean }) {
  const { t, i18n } = useTranslation('landing');
  const locale = i18n.language as LocaleValue;
  const [interval, setInterval] = useState<Interval>('monthly');

  const rows: { id: BillingPlan['id']; plan: BillingPlan | null }[] = plans
    ? plans.map((plan) => ({ id: plan.id, plan }))
    : PLAN_IDS.map((id) => ({ id, plan: null }));
  const sameAcross = (pick: (p: BillingPlan) => number): number | null =>
    plans && plans.length > 0 && plans.every((p) => pick(p) === pick(plans[0]!)) ? pick(plans[0]!) : null;
  const extra = sameAcross((p) => p.extraSeatPriceUsd);
  const extraProject = sameAcross((p) => p.extraProjectPriceUsd);

  return (
    <section id="pricing" aria-labelledby="pricing-title" className="bg-surface">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <h2 id="pricing-title" className="text-center text-3xl font-semibold tracking-tight text-ink sm:text-5xl rtl:tracking-normal">{t('pricing.title')}</h2>
        {plans && annualIsTenMonths(plans) && (
          <p className="mt-4 text-center text-lg text-ink-muted">{t('pricing.twoMonthsFree')}</p>
        )}
        <div className="mt-5 flex justify-center">
          <SegmentedControl
            name="pricing-interval"
            variant="toggle"
            labelHidden
            label={t('pricing.intervalLabel')}
            value={interval}
            onChange={(value) => setInterval(value as Interval)}
            options={(['monthly', 'annual'] as const).map((value) => ({ value, label: t(`pricing.${value}`) }))}
          />
        </div>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {rows.map(({ id, plan }) => {
            const popular = id === 'PROFESSIONAL';
            const soft = popular ? 'text-brand-100' : 'text-ink-muted';
            return (
              // A group per plan (display: contents, so the grid is unchanged): the browser spec finds a card by its label.
              <div key={id} role="group" aria-labelledby={`plan-${id}`} className="contents">
              <Card className={`flex flex-col gap-4 ${popular ? '!bg-brand-700' : ''}`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 id={`plan-${id}`} className={`text-xl font-semibold ${popular ? 'text-white' : 'text-ink'}`}>{t(`plans.${id}`)}</h3>
                  {popular && <Badge tone="info">{t('pricing.popular')}</Badge>}
                </div>
                {plan && (
                  <p>
                    <span className={`text-5xl font-semibold tracking-tight rtl:tracking-normal ${popular ? 'text-white' : 'text-ink'}`}>
                      <Price amount={interval === 'monthly' ? plan.monthlyPriceUsd : plan.annualPriceUsd} />
                    </span>{' '}
                    <span className={`text-md ${soft}`}>{t(interval === 'monthly' ? 'pricing.perMonth' : 'pricing.perYear')}</span>
                    <span className={`mt-2 block text-sm ${soft}`}>{t('pricing.localCurrency')}</span>
                  </p>
                )}
                {plan && (
                  <ul className={`flex-1 space-y-1.5 text-lg ${soft}`}>
                    <li>
                      {plan.maxProjects === null
                        ? t('pricing.unlimitedProjects')
                        : plan.maxProjects === 1
                          ? t('pricing.oneProject')
                          : t('pricing.upToProjects', { count: plan.maxProjects, n: formatInt(plan.maxProjects, locale) })}
                    </li>
                    <li>{t('pricing.seats', { n: formatInt(plan.seatsPerProject, locale) })}</li>
                  </ul>
                )}
                <Link to="/signup" className={`${TRIAL_LINK} ${popular ? '!bg-white !text-brand-700 hover:!bg-brand-50' : ''}`}>{t('nav.trial')}</Link>
              </Card>
              </div>
            );
          })}
        </div>
        {extra !== null && (
          <p className="mt-8 text-center text-md text-ink-muted">{t('pricing.extraSeat', { price: formatInt(extra, locale) })}</p>
        )}
        {extraProject !== null && (
          <p className="mt-1.5 text-center text-md text-ink-muted">{t('pricing.extraProject', { price: formatInt(extraProject, locale) })}</p>
        )}
        <p className="mt-1.5 text-center text-md text-ink-muted">{t('pricing.vatNote')}</p>
        {failed && <p className="mt-8 text-center text-md text-ink-muted">{t('pricing.unavailable')}</p>}
      </div>
    </section>
  );
}

/** Counts to the other price when the billing period is switched. */
function Price({ amount }: { amount: number }) {
  const { t, i18n } = useTranslation('landing');
  const shown = useCountTo(amount);
  return <>{t('pricing.price', { amount: formatInt(shown, i18n.language as LocaleValue) })}</>;
}
