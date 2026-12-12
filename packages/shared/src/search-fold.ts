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
const ARABIC_INDIC_DIGITS = /[٠-٩]/g;
const PERSIAN_DIGITS = /[۰-۹]/g;
const ARABIC_DECIMAL_SEPARATOR = /٫/g;
const TATWEEL = /ـ/g;
/** Harakat, superscript alef and the Quranic marks: never part of how an item is told apart. */
const DIACRITICS = /[ً-ٰٟۖ-ۭ]/g;
/** آ أ إ ٱ → ا */
const ALEF_FORMS = /[آأإٱ]/g;
/** ى ئ ی → ي */
const YA_FORMS = /[ىئی]/g;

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
    .replace(ALEF_FORMS, 'ا')
    .replace(/ة/g, 'ه')
    .replace(YA_FORMS, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ک/g, 'ك')
    .replace(/ء/g, '')
    .trim();
}
