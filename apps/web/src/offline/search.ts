/**
 * Item search over the cached catalogue (D-046), for the item picker in offline mode. The server's
 * search matches code, English name and Arabic name at once, ignoring case; this does the same, and
 * also forgives the spellings an Arabic keyboard varies on, so "اسمنت" finds "أسمنت". The folding
 * rule is the shared `searchFold`, which the server's search applies too (M12).
 */

import { searchFold } from '@raseed/shared';

/**
 * Joins an item's three fields into one key, folded once. A typed term never holds U+0000, so a
 * match cannot run across two fields; and the term is trimmed, so the fields' own trimming changes
 * nothing about what it matches.
 */
const FIELD_SEPARATOR = '\u0000';

/**
 * The folded key of each item in the last snapshot searched, by its unfolded key. The cache is read
 * afresh from IndexedDB for every term, so the same snapshot arrives as new objects each time: keying
 * on the content, not on object identity, is what lets one snapshot's keys be folded only once. Each
 * search keeps only the current snapshot's entries, so this never holds more than one catalogue.
 */
let foldedKeys = new Map<string, string>();

/** Forgets the folded keys: sign-out (`clearSessionData`) calls this, so no catalogue outlives its user's session. */
export function clearSearchMemo(): void {
  foldedKeys = new Map();
}

export interface SearchableItem {
  code: string;
  nameEn: string | null;
  nameAr: string | null;
}

function keysOf(items: readonly SearchableItem[]): string[] {
  const next = new Map<string, string>();
  const keys = items.map((item) => {
    const raw = [item.code, item.nameEn ?? '', item.nameAr ?? ''].join(FIELD_SEPARATOR);
    let key = next.get(raw) ?? foldedKeys.get(raw);
    if (key === undefined) key = searchFold(raw);
    next.set(raw, key);
    return key;
  });
  foldedKeys = next;
  return keys;
}

/** The first `limit` items whose code or either name contains `term`, in the cache's order; `more` when others matched too. */
export function searchItems<T extends SearchableItem>(items: readonly T[], term: string, limit = 50): { items: T[]; more: boolean } {
  const wanted = searchFold(term);
  if (!wanted) return { items: [], more: false };
  const keys = keysOf(items);
  const found: T[] = [];
  for (const [index, item] of items.entries()) {
    if (!keys[index]!.includes(wanted)) continue;
    if (found.length === limit) return { items: found, more: true };
    found.push(item);
  }
  return { items: found, more: false };
}
