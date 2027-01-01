/**
 * The one search folding rule (M12), used by the offline item picker and, through the SQL function
 * `raseed_search_fold` (migration m12_search_fold), by the online catalog search. The two must agree on every
 * pair in `search-fold.fixtures.ts`; a test drives that table through each. Change one, change both.
 *
 * It forgives what an Arabic keyboard varies on, so "اسمنت" finds "أسمنت", and ignores case, so "cem" finds
 * "CEM-01". NFKC first, so the lam-alef ligatures, full-width Latin and the other presentation forms become their
 * letters.
 */

/** Arabic-Indic (U+0660-0669) and Eastern Arabic-Indic (U+06F0-06F9) digits; the Arabic decimal separator U+066B. */
const ARABIC_INDIC_DIGITS = /[\u0660-\u0669]/g;
const PERSIAN_DIGITS = /[\u06F0-\u06F9]/g;
const ARABIC_DECIMAL_SEPARATOR = /\u066B/g;
const TATWEEL = /\u0640/g;
/** Harakat, superscript alef and the Quranic marks: never part of how an item is told apart. */
const DIACRITICS = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
/** آ أ إ ٱ → ا */
const ALEF_FORMS = /[\u0622\u0623\u0625\u0671]/g;
/** ى ئ ی → ي */
const YA_FORMS = /[\u0649\u0626\u06CC]/g;

/**
 * NFKC, Western digits, lower case; tatweel and diacritics removed; alef forms to alef, ta marbuta to ha, alef
 * maqsura, ئ and Persian ya to ya, ؤ to waw, Persian kaf to kaf; a standalone hamza dropped; trimmed.
 */
export function searchFold(text: string): string {
  return text
    .normalize('NFKC')
    .replace(ARABIC_INDIC_DIGITS, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(PERSIAN_DIGITS, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(ARABIC_DECIMAL_SEPARATOR, '.')
    .toLowerCase()
    .replace(TATWEEL, '')
    .replace(DIACRITICS, '')
    .replace(ALEF_FORMS, '\u0627')
    .replace(/\u0629/g, '\u0647')
    .replace(YA_FORMS, '\u064A')
    .replace(/\u0624/g, '\u0648')
    .replace(/\u06A9/g, '\u0643')
    .replace(/\u0621/g, '')
    .trim();
}

/** What two item names must share to count as the same name (M37, D-235): the fold, with the spaces left out. */
export function itemNameKey(name: string): string {
  return searchFold(name).replace(/\s+/g, '');
}
