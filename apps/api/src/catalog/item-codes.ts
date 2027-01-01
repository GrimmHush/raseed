import { searchFold } from '@raseed/shared';

/**
 * Item codes that say what an item is (M37, D-235). A category that already numbers its items carries on
 * (`CEM-014` gives `CEM-015`, `STL/8` gives `STL/9`); otherwise the code is letters from the category's name and a
 * number (`Cement` gives `CEM-001`). Pure: the item form and the Excel import share it.
 */

export interface CodedItem {
  code: string;
  categoryId: string;
}

export interface CodedCategory {
  id: string;
  nameEn: string | null;
  nameAr: string | null;
}

/** The running numbers seen after one stem (`CEM-`), across the company. */
interface Series {
  numbers: Set<number>;
  /** How many numbers directly follow another: what tells 1, 2, 3 from the sizes 20, 32, 110. */
  neighbours: number;
  max: number;
  /** Digits of the largest number as written, so `014` is followed by `015`. */
  width: number;
}

const NEW_WIDTH = 3;
const FALLBACK_PREFIX = 'ITM';
/** Longer digit runs are barcodes, not a series. A code is at most 50 characters, so the stem leaves room for the number. */
const NUMBERED = /^(.{0,38}\D)?(\d{1,9})$/u;
const SKIPPED_WORDS = new Set(['AND', 'OF', 'THE', 'FOR', 'WITH', 'OTHER']);

/** Arabic letters as people write them in Latin ones. `searchFold` has already joined the alef, ya and ta marbuta forms. */
const LATIN: Readonly<Record<string, string>> = {
  ا: 'A', ب: 'B', ت: 'T', ث: 'TH', ج: 'J', ح: 'H', خ: 'KH', د: 'D', ذ: 'TH', ر: 'R', ز: 'Z', س: 'S', ش: 'SH', ص: 'S', ض: 'D',
  ط: 'T', ظ: 'Z', ع: 'A', غ: 'GH', ف: 'F', ق: 'Q', ك: 'K', ل: 'L', م: 'M', ن: 'N', ه: 'H', و: 'W', ي: 'Y', پ: 'P', چ: 'CH', گ: 'G', ژ: 'ZH',
};

/** A category name's words in Latin capitals, without `ال` and words that say nothing. */
function latinWords(name: string): string[] {
  return searchFold(name)
    .split(/\s+/)
    .map((word) => (word.length > 4 ? word.replace(/^ال/, '') : word))
    .join(' ')
    .replace(/[\u0600-\u06FF]/g, (letter) => LATIN[letter] ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((word) => word !== '' && !SKIPPED_WORDS.has(word));
}

/** Prefixes for a category, best first: `Steel pipes` gives STE, STP, STEE. */
function prefixesFor(category: CodedCategory): string[] {
  const words = latinWords(category.nameEn ?? category.nameAr ?? '');
  const [first, second] = words;
  if (first === undefined) return [FALLBACK_PREFIX];
  const base = first.length >= NEW_WIDTH ? first : words.join('');
  return [
    base.slice(0, 3),
    ...(second ? [first.slice(0, 2) + second.slice(0, 1)] : []),
    ...(words.length >= 3 ? [words.slice(0, 3).map((w) => w.slice(0, 1)).join('')] : []),
    base.slice(0, 4),
  ];
}

/** Numbers that count up, rather than sizes: a lone 1, or at least half of the steps are to the next number. */
function isRunning(series: Series): boolean {
  return series.numbers.size === 1 ? series.max === 1 : series.neighbours * 2 >= series.numbers.size - 1;
}

export class ItemCoder {
  private readonly taken = new Set<string>();
  private readonly series = new Map<string, Series>();
  /** Per category, how many of its items use each stem. */
  private readonly stems = new Map<string, Map<string, number>>();

  /** `reserved`: codes that must not be given, though their items are not here yet (the rest of an Excel file). */
  constructor(items: Iterable<CodedItem>, reserved: Iterable<string> = []) {
    for (const code of reserved) this.taken.add(code);
    for (const item of items) this.add(item);
  }

  /** Learns an item's code. */
  add({ code, categoryId }: CodedItem): void {
    this.taken.add(code);
    const match = NUMBERED.exec(code);
    if (!match) return;
    const stem = match[1] ?? '';
    const digits = match[2]!;
    const n = Number(digits);
    const used = this.stems.get(categoryId) ?? new Map<string, number>();
    used.set(stem, (used.get(stem) ?? 0) + 1);
    this.stems.set(categoryId, used);
    const series = this.series.get(stem) ?? { numbers: new Set<number>(), neighbours: 0, max: -1, width: 0 };
    if (!series.numbers.has(n)) {
      series.neighbours += Number(series.numbers.has(n - 1)) + Number(series.numbers.has(n + 1));
      series.numbers.add(n);
      if (n > series.max) {
        series.max = n;
        series.width = digits.length;
      }
    }
    this.series.set(stem, series);
  }

  /** The category's next code. It is learned, so the next call gives the one after. */
  next(category: CodedCategory): string {
    const code = this.carryOn(category.id) ?? this.startFrom(category);
    this.add({ code, categoryId: category.id });
    return code;
  }

  /** The category's most used stem whose numbers count up, and its next number. */
  private carryOn(categoryId: string): string | null {
    const running = [...(this.stems.get(categoryId) ?? [])]
      .filter(([stem]) => isRunning(this.series.get(stem)!))
      .sort(([a, usedA], [b, usedB]) => usedB - usedA || (a < b ? -1 : 1));
    const best = running[0];
    if (!best) return null;
    const { max, width } = this.series.get(best[0])!;
    return this.firstFree(best[0], max + 1, width);
  }

  private startFrom(category: CodedCategory): string {
    const stem = `${this.freePrefix(category)}-`;
    const series = this.series.get(stem);
    return this.firstFree(stem, series && isRunning(series) ? series.max + 1 : 1, NEW_WIDTH);
  }

  /** The first prefix no other category uses; past the named ones, the first with a number (`CEM2`). */
  private freePrefix(category: CodedCategory): string {
    const prefixes = prefixesFor(category);
    const isFree = (prefix: string) => ![...this.stems].some(([id, used]) => id !== category.id && used.has(`${prefix}-`));
    const named = prefixes.find(isFree);
    if (named) return named;
    let n = 2;
    while (!isFree(`${prefixes[0]}${n}`)) n++;
    return `${prefixes[0]}${n}`;
  }

  private firstFree(stem: string, from: number, width: number): string {
    const numbers = this.series.get(stem)?.numbers;
    let n = from;
    while (numbers?.has(n) || this.taken.has(stem + String(n).padStart(width, '0'))) n++;
    return stem + String(n).padStart(width, '0');
  }
}
