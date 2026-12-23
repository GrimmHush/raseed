import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatMoney, formatQtyUnit, type LocaleValue } from '@raseed/shared';

const DASH = '\u2014';

interface FigureProps {
  /** The server's figure; null when there is none (or this role may not see it). */
  value: string | number | null;
  /** Shown for null. */
  empty?: ReactNode;
}

/** An amount of money on screen: two decimals, Western digits in both languages, digits of one width. No currency label. */
export function Money({ value, empty = DASH }: FigureProps) {
  const { i18n } = useTranslation();
  if (value === null) return <>{empty}</>;
  return <bdi className="tabular-nums">{formatMoney(value, i18n.language as LocaleValue)}</bdi>;
}

/** A quantity with its unit on screen, never wrapped apart. A sentence that names one takes `formatQtyUnit` instead. */
export function Quantity({ value, unit, empty = DASH }: FigureProps & { unit: string }) {
  const { i18n } = useTranslation();
  if (value === null) return <>{empty}</>;
  return <bdi className="tabular-nums">{formatQtyUnit(value, unit, i18n.language as LocaleValue)}</bdi>;
}
