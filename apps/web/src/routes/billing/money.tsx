import { useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BillingInterval, formatInt, type BillingIntervalValue, type BillingPlan, type LocaleValue } from '@raseed/shared';
import { isolateValues } from '../../components/isolateName';

/** An add-on is priced per month; an annual plan bills 12 of them at once. */
export const MONTHS_PER_YEAR = 12;
/** What a plan and its extras cost for one billing period, in whole dollars before tax. */
export function periodPrice(plan: BillingPlan, held: { interval: BillingIntervalValue; extraSeats: number; extraProjects: number }): number {
  const annual = held.interval === BillingInterval.ANNUAL;
  const extras = held.extraSeats * plan.extraSeatPriceUsd + held.extraProjects * plan.extraProjectPriceUsd;
  return (annual ? plan.annualPriceUsd : plan.monthlyPriceUsd) + extras * (annual ? MONTHS_PER_YEAR : 1);
}

/** A plan and its extras, each with its price for one billing period. */
export function PriceParts({ plan, held }: { plan: BillingPlan; held: { interval: BillingIntervalValue; extraSeats: number; extraProjects: number } }) {
  const { t, i18n } = useTranslation('billing');
  const { usd } = useMoney();
  const annual = held.interval === BillingInterval.ANNUAL;
  const months = annual ? MONTHS_PER_YEAR : 1;
  const extras = [
    { label: t('billing:seats.title'), count: held.extraSeats, each: plan.extraSeatPriceUsd * months },
    { label: t('billing:extraProjects.title'), count: held.extraProjects, each: plan.extraProjectPriceUsd * months },
  ].filter((extra) => extra.count > 0);
  return (
    <ul className="text-sm text-ink-muted">
      <li>{t(`billing:plans.${plan.id}`)}: {usd(annual ? plan.annualPriceUsd : plan.monthlyPriceUsd)}</li>
      {extras.map(({ label, count, each }) => (
        <li key={label}>{label}: <bdi className="tabular-nums">{formatInt(count, i18n.language as LocaleValue)}</bdi> × {usd(each)}</li>
      ))}
    </ul>
  );
}

/** Currencies with no smaller unit: Paddle sends their amounts whole. */
const NO_MINOR_UNIT = new Set(['JPY', 'KRW', 'VND', 'CLP']);
/** Keeps a minus sign on the number's left inside Arabic text. */
const LRM = '\u200e';

/** An amount in the smallest unit as digits: whole-number arithmetic only, so no cent is lost to a float. */
export function minorAmount(minor: number, currency: string, locale: LocaleValue): string {
  const sign = minor < 0 ? `${LRM}-` : '';
  const units = Math.abs(minor);
  if (NO_MINOR_UNIT.has(currency)) return `${sign}${formatInt(units, locale)}`;
  return `${sign}${formatInt(Math.trunc(units / 100), locale)}.${String(units % 100).padStart(2, '0')}`;
}

/** Amounts as isolated nodes: `usd` for a whole-dollar price, `minor` for what Paddle charged. */
export function useMoney() {
  const { t, i18n } = useTranslation('billing');
  const locale = i18n.language as LocaleValue;

  const usd = useCallback(
    (dollars: number): ReactNode => <bdi className="tabular-nums">{t('billing:usd', { amount: formatInt(dollars, locale) })}</bdi>,
    [t, locale],
  );
  const minor = useCallback((amount: number, currency: string): ReactNode => {
    const digits = minorAmount(amount, currency, locale);
    return <bdi className="tabular-nums">{currency === 'USD' ? t('billing:usd', { amount: digits }) : `${digits} ${currency}`}</bdi>;
  }, [t, locale]);

  return { usd, minor };
}

/** An add-on's price as a sentence: per month, and on an annual plan the 12 months billed together. */
export function useAddOnPrice(interval: BillingIntervalValue): (kind: 'seat' | 'project', dollars: number) => ReactNode {
  const { t } = useTranslation('billing');
  const { usd } = useMoney();
  return (kind, dollars) => isolateValues(t, `billing:addOnPrice.${kind}_${interval}`, { price: usd(dollars), year: usd(dollars * MONTHS_PER_YEAR) });
}
