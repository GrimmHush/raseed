import { Locale } from '@raseed/shared';
import { stockCountSheet } from './stock-count-sheet.view';

describe('the blank stock count sheet (D-243)', () => {
  const sheet = (locale: 'en' | 'ar', note: string | null = null) =>
    stockCountSheet({
      items: [
        { code: 'CEM-01', nameEn: 'Cement', nameAr: 'أسمنت', unit: 'bag' },
        { code: 'SND-01', nameEn: 'Sand', nameAr: null, unit: 'm3' },
      ],
      project: { id: 'p', name: 'Site A' },
      note,
      locale,
      generatedAt: '2027-01-01T08:00:00.000Z',
    });

  it('has a line per item in the reader’s language and nothing in the column to fill', () => {
    const report = sheet(Locale.AR, 'End of year');
    expect(report.subtitle).toBe('End of year');
    expect(report.columns.map((c) => c.key)).toEqual(['code', 'name', 'unit', 'counted']);
    expect(report.rows).toEqual([
      { code: 'CEM-01', name: 'أسمنت', unit: 'bag', counted: null },
      { code: 'SND-01', name: 'Sand', unit: 'm3', counted: null },
    ]);
    expect(sheet(Locale.EN).rows[0]).toMatchObject({ name: 'Cement' });
  });
});
