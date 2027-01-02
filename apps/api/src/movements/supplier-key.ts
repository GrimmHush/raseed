import { searchFold } from '@raseed/shared';

/**
 * What two spellings of a supplier must share to count as one supplier (M38, D-242): the search fold (case, Arabic
 * letter forms, harakat), without spaces, punctuation and invisible marks. Nothing cleverer: two rows for one firm can
 * be seen and read together, two firms in one row cannot. A name of punctuation only ("-") is its own key.
 */
export function supplierKey(name: string): string {
  return searchFold(name).replace(/[\s\p{P}\p{Cf}]+/gu, '') || name.trim();
}

/** One spelling as it is stored, how many movements use it, and the latest of them. */
export interface SupplierSpelling {
  text: string;
  uses: number;
  last: Date;
}

export interface JoinedSupplier {
  /** The spelling to show: the most used, then the latest. */
  name: string;
  /** The other spellings of the same key, in the same order. */
  others: string[];
  /** The latest use of any of its spellings. */
  last: Date;
}

const code = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Joins spellings by `supplierKey`. The same text may come in several times (once per item); its uses add up. */
export function joinSuppliers(spellings: readonly SupplierSpelling[]): Map<string, JoinedSupplier> {
  const byKey = new Map<string, Map<string, SupplierSpelling>>();
  for (const s of spellings) {
    const key = supplierKey(s.text);
    const texts = byKey.get(key) ?? new Map<string, SupplierSpelling>();
    byKey.set(key, texts);
    const before = texts.get(s.text);
    texts.set(s.text, before ? { text: s.text, uses: before.uses + s.uses, last: before.last > s.last ? before.last : s.last } : s);
  }
  return new Map(
    [...byKey].map(([key, texts]) => {
      const ordered = [...texts.values()].sort((a, b) => b.uses - a.uses || b.last.getTime() - a.last.getTime() || code(a.text, b.text));
      const last = ordered.reduce((latest, s) => (s.last > latest ? s.last : latest), ordered[0]!.last);
      return [key, { name: ordered[0]!.text, others: ordered.slice(1).map((s) => s.text), last }];
    }),
  );
}
