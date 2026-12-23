import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatInt, type BillingPlan, type LocaleValue } from '@raseed/shared';
import { Badge } from '../../components/ui/Badge';
import { TABLE, TD, TD_NUM, TH, TH_NUM } from '../../components/ui/table';
import { TableWrap } from '../../components/ui/TableWrap';

type PriceCell = (kes: number, usd: number) => ReactNode;

/** The plans, side by side. The caller says how a price reads and what each row offers. */
export function PlansTable({ plans, currentId, price, addOnPrice = price, action }: {
  plans: readonly BillingPlan[];
  currentId: BillingPlan['id'];
  price: PriceCell;
  addOnPrice?: PriceCell;
  action: (plan: BillingPlan) => ReactNode;
}) {
  const { t, i18n } = useTranslation('billing');
  const locale = i18n.language as LocaleValue;
  return (
    <TableWrap label={t('billing:table.title')}>
      <table className={TABLE}>
        <caption className="sr-only">{t('billing:table.title')}</caption>
        <thead>
          <tr>
            <th scope="col" className={TH}>{t('billing:table.plan')}</th>
            <th scope="col" className={TH_NUM}>{t('billing:table.monthly')}</th>
            <th scope="col" className={TH_NUM}>{t('billing:table.annual')}</th>
            <th scope="col" className={TH_NUM}>{t('billing:table.projects')}</th>
            <th scope="col" className={TH_NUM}>{t('billing:table.seats')}</th>
            <th scope="col" className={TH_NUM}>{t('billing:table.extraSeat')}</th>
            <th scope="col" className={TH_NUM}>{t('billing:table.extraProject')}</th>
            <th scope="col" className={TH}><span className="sr-only">{t('billing:table.actions')}</span></th>
          </tr>
        </thead>
        <tbody>
          {plans.map((plan) => (
            <tr key={plan.id}>
              <th scope="row" className={`${TD} text-start font-semibold`}>
                {t(`billing:plans.${plan.id}`)}
                {plan.id === currentId && <span className="ms-2"><Badge tone="info">{t('billing:table.current')}</Badge></span>}
              </th>
              <td className={TD_NUM}>{price(plan.monthlyPriceKes, plan.monthlyPriceUsd)}</td>
              <td className={TD_NUM}>{price(plan.annualPriceKes, plan.annualPriceUsd)}</td>
              <td className={TD_NUM}>{plan.maxProjects === null ? t('billing:table.unlimited') : formatInt(plan.maxProjects, locale)}</td>
              <td className={TD_NUM}>{formatInt(plan.seatsPerProject, locale)}</td>
              <td className={TD_NUM}>{addOnPrice(plan.extraSeatPriceKes, plan.extraSeatPriceUsd)}</td>
              <td className={TD_NUM}>{addOnPrice(plan.extraProjectPriceKes, plan.extraProjectPriceUsd)}</td>
              <td className={TD}>{action(plan)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableWrap>
  );
}
