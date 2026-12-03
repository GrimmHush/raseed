/**
 * Item search over the cached catalogue (D-046), for the item picker in offline mode. The server's
 * search matches code, English name and Arabic name at once, ignoring case; this does the same, and
 * also forgives the spellings an Arabic keyboard varies on, so "اسمنت" finds "أسمنت".
 */

const TATWEEL = /\u0640/g;
/** Harakat, superscript alef and the Quranic marks: never part of how an item is told apart. */
const DIACRITICS = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
/** أ إ آ ٱ → ا */
const ALEF_FORMS = /[\u0622\u0623\u0625\u0671]/g;

/** Lower case, with the Arabic letter forms folded: alef forms to alef, ta marbuta to ha, alef maqsura to ya. */
export function normaliseSearch(text: string): string {
  return text
    .toLowerCase()
    .replace(TATWEEL, '')
    .replace(DIACRITICS, '')
    .replace(ALEF_FORMS, '\u0627')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0649/g, '\u064A')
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
