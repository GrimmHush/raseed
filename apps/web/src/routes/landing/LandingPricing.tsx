import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { formatInt, type BillingPlan, type LocaleValue } from '@raseed/shared';
import { annualIsTenMonths } from '../../api/publicPlans';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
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
      <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <h2 id="pricing-title" className="text-center text-2xl font-bold text-ink">{t('pricing.title')}</h2>
        {plans && annualIsTenMonths(plans) && (
          <p className="mt-2 text-center text-sm text-ink-muted">{t('pricing.twoMonthsFree')}</p>
        )}
        <div role="radiogroup" aria-label={t('pricing.intervalLabel')} className="mx-auto mt-5 flex w-fit rounded-control border border-slate-200 bg-white p-1">
          {(['monthly', 'annual'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={interval === value}
              onClick={() => setInterval(value)}
              className={`min-h-11 rounded-control px-4 py-1.5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${interval === value ? 'bg-brand-700 text-white' : 'text-ink-muted hover:bg-slate-100'}`}
            >
              {t(`pricing.${value}`)}
            </button>
          ))}
        </div>
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {rows.map(({ id, plan }) => {
            const popular = id === 'PROFESSIONAL';
            return (
              // A group per plan (display: contents, so the grid is unchanged): the browser spec finds a card by its label.
              <div key={id} role="group" aria-labelledby={`plan-${id}`} className="contents">
              <Card className={`flex flex-col gap-3 ${popular ? '!border-2 !border-brand-700' : ''}`}>
                <div className="flex items-center justify-between gap-2">
                  <h3 id={`plan-${id}`} className="text-lg font-semibold text-ink">{t(`plans.${id}`)}</h3>
                  {popular && <Badge tone="info">{t('pricing.popular')}</Badge>}
                </div>
                {plan && (
                  <p>
                    <span className="text-2xl font-bold text-ink">
                      {t('pricing.price', { amount: formatInt(interval === 'monthly' ? plan.monthlyPriceUsd : plan.annualPriceUsd, locale) })}
                    </span>{' '}
                    <span className="text-sm text-ink-muted">{t(interval === 'monthly' ? 'pricing.perMonth' : 'pricing.perYear')}</span>
                    <span className="mt-1 block text-xs text-ink-muted">{t('pricing.localCurrency')}</span>
                  </p>
                )}
                {plan && (
                  <ul className="flex-1 space-y-1 text-sm text-ink-muted">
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
                <Link to="/signup" className={`${TRIAL_LINK} text-center`}>{t('nav.trial')}</Link>
              </Card>
              </div>
            );
          })}
        </div>
        {extra !== null && (
          <p className="mt-4 text-center text-sm text-ink-muted">{t('pricing.extraSeat', { price: formatInt(extra, locale) })}</p>
        )}
        {extraProject !== null && (
          <p className="mt-1 text-center text-sm text-ink-muted">{t('pricing.extraProject', { price: formatInt(extraProject, locale) })}</p>
        )}
        <p className="mt-1 text-center text-sm text-ink-muted">{t('pricing.vatNote')}</p>
        {failed && <p className="mt-4 text-center text-sm text-ink-muted">{t('pricing.unavailable')}</p>}
      </div>
    </section>
  );
}
