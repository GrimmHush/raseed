import type { Decimal } from 'decimal.js';
import type { LocaleValue } from './enums';
import { MONEY_DP, QTY_DP, roundMoney, roundQty } from './money';

// HANDOVER section 12: Western digits in both languages. `Intl` gives Arabic
// Eastern digits for 'ar' by default; the `-u-nu-latn` subtag selects Latin digits
// at the source, which a post-hoc replacement table could not do without missing a
// digit range (Arabic-Indic and Persian are separate blocks).
const INTL_LOCALE: Record<LocaleValue, string> = {
  en: 'en-u-nu-latn',
  ar: 'ar-u-nu-latn',
};

// Rounding is done by decimal.js (half-up, like the client's spreadsheets) BEFORE
// Intl sees the value, so Intl's own half-even rounding never has anything to round.
// The Decimal is handed over as a numeric string (Intl accepts one exactly), so no float conversion happens.
function format(rounded: Decimal, minDp: number, maxDp: number, locale: LocaleValue): string {
  return new Intl.NumberFormat(INTL_LOCALE[locale], {
    minimumFractionDigits: minDp,
    maximumFractionDigits: maxDp,
    useGrouping: true,
  }).format(rounded.toFixed(maxDp) as `${number}`);
}

export function formatMoney(value: Decimal.Value, locale: LocaleValue): string {
  return format(roundMoney(value), MONEY_DP, MONEY_DP, locale);
}

/** Up to QTY_DP places, trailing zeros dropped. */
export function formatQty(value: Decimal.Value, locale: LocaleValue): string {
  return format(roundQty(value), 0, QTY_DP, locale);
}

/**
 * A quantity with its unit, as one string: the figure from `formatQty`, a narrow no-break space
 * (U+202F, so the two never wrap apart) and the unit inside FSI ... PDI (U+2068 / U+2069). The unit
 * is user text of either direction, so it is isolated: a Latin "m3" cannot reorder an Arabic
 * sentence, and an Arabic unit cannot pull the figure to its other side in English. A translation
 * that names a quantity takes this as ONE placeholder, so word order and isolation live here only.
 */
export function formatQtyUnit(qty: Decimal.Value, unit: string, locale: LocaleValue = 'en'): string {
  return `${formatQty(qty, locale)}\u202F\u2068${unit}\u2069`;
}

/**
 * A percentage as the server sends it (already times 100), to up to QTY_DP places: the Latin sign
 * in English and the Arabic percent sign (U+066A) in Arabic, as the plan screen has always shown it.
 */
export function formatPercent(value: Decimal.Value, locale: LocaleValue): string {
  return `${formatQty(value, locale)}${locale === 'ar' ? '\u066A' : '%'}`;
}

export function formatInt(value: number, locale: LocaleValue): string {
  return new Intl.NumberFormat(INTL_LOCALE[locale], {
    maximumFractionDigits: 0,
    useGrouping: true,
  }).format(value);
}
