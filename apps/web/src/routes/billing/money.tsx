import { useCallback, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatInt, type LocaleValue } from '@raseed/shared';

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
