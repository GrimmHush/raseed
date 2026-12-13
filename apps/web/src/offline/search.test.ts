import { beforeEach, describe, expect, it, vi } from 'vitest';

// The real fold, spied on: the memo test counts its calls.
vi.mock('@raseed/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@raseed/shared')>();
  return { ...actual, searchFold: vi.fn(actual.searchFold) };
});

// The test setup imports offline/session, which imports ./search with the real fold before this file's mock
// applies; a fresh module graph gives ./search the spied one.
vi.resetModules();
const { searchFold } = await import('@raseed/shared');
const { clearSearchMemo, searchItems } = await import('./search');
const { clearSessionData } = await import('./session');

const items = [
  { code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت' },
  { code: 'STL-02', nameEn: 'Steel bar', nameAr: 'حديد تسليح' },
  { code: 'PNT-03', nameEn: 'Paint', nameAr: 'دهان مائيّة' },
  { code: 'TIL-04', nameEn: null, nameAr: 'بلاط أرضى' },
];

describe('offline item search (D-046)', () => {
  beforeEach(() => clearSearchMemo());

  it('matches code and English name, ignoring case', () => {
    expect(searchItems(items, 'cem').items.map((i) => i.code)).toEqual(['CEM-01']);
    expect(searchItems(items, 'STEEL').items.map((i) => i.code)).toEqual(['STL-02']);
  });

  it('folds alef forms, ta marbuta, alef maqsura, tatweel and diacritics', () => {
    expect(searchItems(items, 'اسمنت').items.map((i) => i.code)).toEqual(['CEM-01']);
    expect(searchItems(items, 'مائيه').items.map((i) => i.code)).toEqual(['PNT-03']);
    expect(searchItems(items, 'ارضي').items.map((i) => i.code)).toEqual(['TIL-04']);
    expect(searchItems(items, 'حديـــد').items.map((i) => i.code)).toEqual(['STL-02']);
    expect(searchFold('إآٱأ')).toBe('اااا');
  });

  it('folds hamza seats, Persian kaf and ya, the lam-alef ligature, and Arabic-Indic digits (fix round 1)', () => {
    expect(searchFold('مؤشر')).toBe(searchFold('موشر'));
    expect(searchFold('بيئة')).toBe(searchFold('بييه'));
    expect(searchFold('جزء')).toBe('جز');
    expect(searchFold('کیس')).toBe('كيس');
    // U+FEFB is the lam-alef ligature; NFKC splits it into lam and alef.
    expect(searchFold('ﻻ')).toBe('لا');
    const tiles = [{ code: 'TIL-60', nameEn: 'Tile 60x60', nameAr: 'بلاط ٦٠' }];
    expect(searchItems(tiles, '٦٠').items).toHaveLength(1);
    expect(searchItems(tiles, 'til-٦٠').items).toHaveLength(1);
  });

  it('lists nothing for a blank term and caps the results', () => {
    expect(searchItems(items, '  ').items).toEqual([]);
    const many = Array.from({ length: 60 }, (_, i) => ({ code: `X-${i}`, nameEn: 'x', nameAr: null }));
    const page = searchItems(many, 'x');
    expect(page.items).toHaveLength(50);
    expect(page.more).toBe(true);
  });

  it('offline search folds the query once and reuses item keys', async () => {
    const fold = vi.mocked(searchFold);
    fold.mockClear();
    expect(searchItems(items, 'cem').items.map((i) => i.code)).toEqual(['CEM-01']);
    // One fold per item for the snapshot, and one for the query.
    expect(fold).toHaveBeenCalledTimes(items.length + 1);

    // The cache is read afresh from IndexedDB for every term, so the same snapshot arrives as a new array of new
    // objects: still only the query is folded.
    fold.mockClear();
    expect(searchItems(structuredClone(items), 'steel').items.map((i) => i.code)).toEqual(['STL-02']);
    expect(searchItems(structuredClone(items), 'اسمنت').items.map((i) => i.code)).toEqual(['CEM-01']);
    expect(fold).toHaveBeenCalledTimes(2);

    // A refreshed snapshot that renamed one item folds that item again, and only it.
    fold.mockClear();
    const renamed = items.map((i) => (i.code === 'PNT-03' ? { ...i, nameEn: 'Primer' } : i));
    expect(searchItems(renamed, 'primer').items.map((i) => i.code)).toEqual(['PNT-03']);
    expect(fold).toHaveBeenCalledTimes(2);

    // Sign-out clears the memo (clearSessionData): the next user's first search folds everything again.
    await clearSessionData();
    fold.mockClear();
    searchItems(renamed, 'x');
    expect(fold).toHaveBeenCalledTimes(items.length + 1);
  });
});
