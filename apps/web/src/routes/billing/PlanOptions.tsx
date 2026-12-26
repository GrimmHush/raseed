import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BillingInterval, formatInt, type BillingIntervalValue, type BillingPlan, type LocaleValue } from '@raseed/shared';
import { ReadOnlyReason } from '../../components/ReadOnlyReason';
import { isolateValues } from '../../components/isolateName';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { MONTHS_PER_YEAR, useMoney } from './money';

/** The plans side by side, in USD for one billing period, with `children` (a choice, a note) above them. */
export function PlanOptions({ title, plans, currentId, interval, action, children, footer }: {
  title: string;
  plans: readonly BillingPlan[];
  /** The plan they have, on the billing period shown; null when they have none on it. */
  currentId: BillingPlan['id'] | null;
  interval: BillingIntervalValue;
  action: (plan: BillingPlan) => ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  const { t } = useTranslation('billing');
  return (
    <Card title={title} className="space-y-4">
      {children}
      <ReadOnlyReason />
      <ul aria-label={t('billing:table.title')} className="grid gap-3 md:grid-cols-3">
        {plans.map((plan) => (
          <li
            key={plan.id}
            data-testid={`plan-${plan.id}`}
            className={`flex flex-col gap-4 rounded-card border p-5 ${plan.id === currentId ? 'border-brand-600 bg-brand-50' : 'border-slate-200'}`}
          >
            <PlanFacts plan={plan} current={plan.id === currentId} annual={interval === BillingInterval.ANNUAL} />
            <div className="mt-auto">{action(plan)}</div>
          </li>
        ))}
      </ul>
      <p className="text-sm text-ink-muted">{t('billing:vatNote')}</p>
      {footer}
    </Card>
  );
}

function PlanFacts({ plan, current, annual }: { plan: BillingPlan; current: boolean; annual: boolean }) {
  const { t, i18n } = useTranslation('billing');
  const { usd } = useMoney();
  const locale = i18n.language as LocaleValue;
  const saving = plan.monthlyPriceUsd * MONTHS_PER_YEAR - plan.annualPriceUsd;
  // An add-on is priced per month; an annual plan bills 12 of them at once.
  const addOn = (dollars: number) =>
    annual ? isolateValues(t, 'billing:addOnPrice.year', { price: usd(dollars * MONTHS_PER_YEAR) }) : isolateValues(t, 'billing:addOnPrice.month', { price: usd(dollars) });
  return (
    <>
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold text-ink">{t(`billing:plans.${plan.id}`)}</h3>
          {current && <Badge tone="info">{t('billing:table.current')}</Badge>}
        </div>
        <p className="mt-1 text-ink">
          {isolateValues(t, annual ? 'billing:addOnPrice.year' : 'billing:addOnPrice.month', {
            price: <span className="text-2xl font-semibold tracking-tight">{usd(annual ? plan.annualPriceUsd : plan.monthlyPriceUsd)}</span>,
          })}
        </p>
        {annual && saving > 0 && <p className="text-sm text-success-700">{isolateValues(t, 'billing:state.saving', { price: usd(saving) })}</p>}
      </div>
      <dl className="space-y-1 text-sm">
        <Fact label={t('billing:table.projects')}>{plan.maxProjects === null ? t('billing:table.unlimited') : formatInt(plan.maxProjects, locale)}</Fact>
        <Fact label={t('billing:table.seats')}>{formatInt(plan.seatsPerProject, locale)}</Fact>
        <Fact label={t('billing:table.extraSeat')}>{addOn(plan.extraSeatPriceUsd)}</Fact>
        <Fact label={t('billing:table.extraProject')}>{addOn(plan.extraProjectPriceUsd)}</Fact>
      </dl>
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="text-end text-ink">{children}</dd>
    </div>
  );
}
