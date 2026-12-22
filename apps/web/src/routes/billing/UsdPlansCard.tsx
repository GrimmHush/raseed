import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BillingInterval, type BillingIntervalValue, type BillingPlan, type BillingSummary } from '@raseed/shared';
import { ReadOnlyReason } from '../../components/ReadOnlyReason';
import { isolateValues } from '../../components/isolateName';
import { Card } from '../../components/ui/Card';
import { DowngradeBlocked, type DowngradeBlock } from './DowngradeBlocked';
import { useMoney } from './money';
import { PlansTable } from './PlansTable';

const MONTHS_PER_YEAR = 12;

/** An add-on's price as a sentence: per month, and on an annual plan the 12 months billed together. */
export function useAddOnPrice(interval: BillingIntervalValue) {
  const { t } = useTranslation('billing');
  const { usd } = useMoney();
  return (kind: 'seat' | 'project', dollars: number): ReactNode =>
    isolateValues(t, `billing:addOnPrice.${kind}_${interval}`, { price: usd(dollars), year: usd(dollars * MONTHS_PER_YEAR) });
}

/** The plans in USD, with `children` (a choice, a note) above the table. */
export function UsdPlansCard({ title, plans, summary, interval, blocked, action, children }: {
  title: string;
  plans: readonly BillingPlan[];
  summary: BillingSummary;
  interval: BillingIntervalValue;
  blocked: DowngradeBlock | null;
  action: (plan: BillingPlan) => ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation('billing');
  const { usd } = useMoney();
  const annual = interval === BillingInterval.ANNUAL;
  const addOnPrice = (dollars: number) => (
    <>
      {isolateValues(t, 'billing:addOnPrice.month', { price: usd(dollars) })}
      {annual && <span className="block text-xs text-ink-subtle">{isolateValues(t, 'billing:addOnPrice.year', { price: usd(dollars * MONTHS_PER_YEAR) })}</span>}
    </>
  );
  return (
    <Card title={title} className="space-y-3">
      {children}
      <ReadOnlyReason />
      {blocked && <DowngradeBlocked block={blocked} summary={summary} />}
      <PlansTable plans={plans} currentId={summary.subscription.planId} price={(_kes, dollars) => usd(dollars)} addOnPrice={(_kes, dollars) => addOnPrice(dollars)} action={action} />
      {annual && <p className="text-sm text-ink-muted">{t('billing:addOnPrice.annualNote')}</p>}
      <p className="text-sm text-ink-muted">{t('billing:vatNote')}</p>
    </Card>
  );
}
