import { describe, expect, it } from 'vitest';
import { normaliseSearch, searchItems } from './search';

const items = [
  { code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت' },
  { code: 'STL-02', nameEn: 'Steel bar', nameAr: 'حديد تسليح' },
  { code: 'PNT-03', nameEn: 'Paint', nameAr: 'دهان مائيّة' },
  { code: 'TIL-04', nameEn: null, nameAr: 'بلاط أرضى' },
];

describe('offline item search (D-046)', () => {
  it('matches code and English name, ignoring case', () => {
    expect(searchItems(items, 'cem').items.map((i) => i.code)).toEqual(['CEM-01']);
    expect(searchItems(items, 'STEEL').items.map((i) => i.code)).toEqual(['STL-02']);
  });

  it('folds alef forms, ta marbuta, alef maqsura, tatweel and diacritics', () => {
    expect(searchItems(items, 'اسمنت').items.map((i) => i.code)).toEqual(['CEM-01']);
    expect(searchItems(items, 'مائيه').items.map((i) => i.code)).toEqual(['PNT-03']);
    expect(searchItems(items, 'ارضي').items.map((i) => i.code)).toEqual(['TIL-04']);
    expect(searchItems(items, 'حديـــد').items.map((i) => i.code)).toEqual(['STL-02']);
    expect(normaliseSearch('إآٱأ')).toBe('اااا');
  });

  it('folds hamza seats, Persian kaf and ya, the lam-alef ligature, and Arabic-Indic digits (fix round 1)', () => {
    expect(normaliseSearch('مؤشر')).toBe(normaliseSearch('موشر'));
    expect(normaliseSearch('بيئة')).toBe(normaliseSearch('بييه'));
    expect(normaliseSearch('جزء')).toBe('جز');
    expect(normaliseSearch('کیس')).toBe('كيس');
    // U+FEFB is the lam-alef ligature; NFKC splits it into lam and alef.
    expect(normaliseSearch('ﻻ')).toBe('لا');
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
});
