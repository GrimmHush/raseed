/**
 * Item search over the cached catalogue (D-046), for the item picker in offline mode. The server's
 * search matches code, English name and Arabic name at once, ignoring case; this does the same, and
 * also forgives the spellings an Arabic keyboard varies on, so "اسمنت" finds "أسمنت".
 */

import { westernDigits } from '../components/westernDigits';

const TATWEEL = /ـ/g;
/** Harakat, superscript alef and the Quranic marks: never part of how an item is told apart. */
const DIACRITICS = /[ً-ٰٟۖ-ۭ]/g;
/** أ إ آ ٱ → ا */
const ALEF_FORMS = /[آأإٱ]/g;
/** ى ئ ی → ي */
const YA_FORMS = /[ىئی]/g;

/**
 * Lower case and Western digits, with the Arabic letter forms folded. NFKC first, so the lam-alef ligatures and the
 * other presentation forms become their letters; then alef forms to alef, ta marbuta to ha, alef maqsura, ئ and
 * Persian ya to ya, ؤ to waw, Persian kaf to kaf, and a standalone hamza dropped.
 */
export function normaliseSearch(text: string): string {
  return westernDigits(text.normalize('NFKC'))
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

export interface SearchableItem {
  code: string;
  nameEn: string | null;
  nameAr: string | null;
}

/** The first `limit` items whose code or either name contains `term`, in the cache's order; `more` when others matched too. */
export function searchItems<T extends SearchableItem>(items: readonly T[], term: string, limit = 50): { items: T[]; more: boolean } {
  const wanted = normaliseSearch(term);
  if (!wanted) return { items: [], more: false };
  const found: T[] = [];
  for (const item of items) {
    const fields = [item.code, item.nameEn ?? '', item.nameAr ?? ''];
    if (!fields.some((f) => normaliseSearch(f).includes(wanted))) continue;
    if (found.length === limit) return { items: found, more: true };
    found.push(item);
  }
  return { items: found, more: false };
}
