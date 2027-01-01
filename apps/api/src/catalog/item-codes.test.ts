import { ItemCoder, type CodedItem } from './item-codes';

const cat = (id: string, nameEn: string | null, nameAr: string | null = null) => ({ id, nameEn, nameAr });
const items = (categoryId: string, ...codes: string[]): CodedItem[] => codes.map((code) => ({ code, categoryId }));
const CEMENT = cat('c1', 'Cement');

describe('ItemCoder (M37, D-235)', () => {
  it('starts a category from its name and counts up', () => {
    const coder = new ItemCoder([]);
    expect([coder.next(CEMENT), coder.next(CEMENT)]).toEqual(['CEM-001', 'CEM-002']);
  });

  it.each([
    ['three letters and zeros', ['CEM-013', 'CEM-014'], 'CEM-015'],
    ['another separator', ['STL/8', 'STL/9'], 'STL/10'],
    ['two numbers in the code', ['A-2026-001', 'A-2026-002'], 'A-2026-003'],
    ['numbers alone', ['1001', '1002', '1003'], '1004'],
    ['a few gaps', ['CEM-001', 'CEM-002', 'CEM-003', 'CEM-007'], 'CEM-008'],
  ])("carries on the company's own numbering: %s", (_name, codes, expected) => {
    expect(new ItemCoder(items('c1', ...codes)).next(CEMENT)).toBe(expected);
  });

  it.each([
    ['sizes', ['PIPE-20', 'PIPE-32', 'PIPE-110']],
    ['one size', ['PIPE-110']],
    ['barcodes', ['6001234567890', '6001234567891']],
    ['words', ['PIPE-LONG', 'PIPE-50MM']],
  ])('does not count on from %s', (_name, codes) => {
    expect(new ItemCoder(items('p', ...codes)).next(cat('p', 'Pipes'))).toBe('PIP-001');
  });

  it('follows the stem most of the category uses', () => {
    const coder = new ItemCoder([...items('c1', 'X-001', 'X-002'), ...items('c1', 'CEM-001', 'CEM-002', 'CEM-003')]);
    expect(coder.next(CEMENT)).toBe('CEM-004');
  });

  it('gives two categories with the same first letters their own prefixes', () => {
    const coder = new ItemCoder([]);
    const given = ['Steel bars', 'Steel pipes', 'Steel plates', 'Steel posts'].map((name, i) => coder.next(cat(`s${i}`, name)));
    expect(given).toEqual(['STE-001', 'STP-001', 'STEE-001', 'STE2-001']);
  });

  it.each([
    ['أسمنت', 'ASM-001'],
    ['الحديد', 'HDY-001'],
    ['دهانات', 'DHA-001'],
    ['خشب', 'KHS-001'],
  ])('writes an Arabic category in Latin letters: %s', (name, expected) => {
    expect(new ItemCoder([]).next(cat('a', null, name))).toBe(expected);
  });

  it.each([
    ['PVC', 'PVC-001'],
    ['AC units', 'ACU-001'],
    ['The electrical', 'ELE-001'],
    ['Électricité', 'ELE-001'],
    ['水泥', 'ITM-001'],
  ])('reads the name %s as %s', (name, expected) => {
    expect(new ItemCoder([]).next(cat('x', name))).toBe(expected);
  });

  it('never gives a code that is taken or reserved', () => {
    expect(new ItemCoder(items('c1', 'CEM-50'), ['CEM-001', 'CEM-002']).next(CEMENT)).toBe('CEM-003');
  });

  it('codes a full Excel file without repeating', () => {
    const coder = new ItemCoder([]);
    const codes = Array.from({ length: 5000 }, () => coder.next(CEMENT));
    expect(new Set(codes).size).toBe(5000);
    expect(codes.at(-1)).toBe('CEM-5000');
  });
});
