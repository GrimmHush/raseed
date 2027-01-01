import { joinSuppliers, supplierKey, type SupplierSpelling } from './supplier-key';

const at = (day: number) => new Date(Date.UTC(2026, 10, day));
const spelling = (text: string, uses: number, day: number): SupplierSpelling => ({ text, uses, last: at(day) });

describe('supplierKey (D-242)', () => {
  it.each([
    ['case', 'Bamburi Cement', 'BAMBURI cement'],
    ['spaces', 'Bamburi Cement', '  Bamburi   Cement '],
    ['no space', 'Bamburi Cement', 'BamburiCement'],
    ['punctuation', 'Bamburi Cement Ltd.', 'Bamburi-Cement, Ltd'],
    ['an apostrophe of either kind', "Karim's Stores", 'Karim’s Stores'],
    ['an invisible direction mark', 'Bamburi', '‏Bamburi‎'],
    ['alef forms', 'شركة الأمل', 'شركة الامل'],
    ['ta marbuta', 'شركة النور', 'شركه النور'],
    ['ya forms', 'مصطفى', 'مصطفي'],
    ['harakat and tatweel', 'مُحَمَّد', 'محـمد'],
    ['Arabic punctuation', 'الأمل، للتجارة', 'الأمل للتجارة'],
    ['digits', 'مورد ٢', 'مورد 2'],
  ])('joins spellings that differ only in %s', (_what, a, b) => {
    expect(supplierKey(a)).toBe(supplierKey(b));
  });

  it.each([
    ['Bamburi Cement', 'Bamburi Cement Ltd'],
    ['Simba', 'Simbi'],
    ['Supplier 1', 'Supplier 2'],
    ['A+B', 'AB'],
    ['شركة الأمل', 'مؤسسة الأمل'],
    ['النور', 'النورس'],
    ['Al Amal', 'الأمل'],
  ])('keeps %s and %s apart', (a, b) => {
    expect(supplierKey(a)).not.toBe(supplierKey(b));
  });

  it('a name of punctuation only is kept as it is, so it is neither empty nor joined with another', () => {
    expect(supplierKey(' - ')).toBe('-');
    expect(supplierKey('...')).toBe('...');
    expect(supplierKey('-')).not.toBe(supplierKey('--'));
  });
});

describe('joinSuppliers (D-242)', () => {
  it('shows the most used spelling, lists the rest, and adds up a spelling met more than once', () => {
    const joined = joinSuppliers([spelling('BAMBURI', 2, 20), spelling('Bamburi', 1, 1), spelling('bamburi.', 1, 5), spelling('Bamburi', 2, 3), spelling('Simba', 1, 2)]);
    expect([...joined.values()]).toEqual([
      { name: 'Bamburi', others: ['BAMBURI', 'bamburi.'], last: at(20) },
      { name: 'Simba', others: [], last: at(2) },
    ]);
  });

  it('with equal use shows the latest, and then the first in code order, whatever order they came in', () => {
    const older = spelling('Bamburi', 1, 1);
    const newer = spelling('BAMBURI', 1, 2);
    expect(joinSuppliers([older, newer]).get('bamburi')!.name).toBe('BAMBURI');
    expect(joinSuppliers([newer, older]).get('bamburi')!.name).toBe('BAMBURI');
    const same = spelling('BAMBURI', 1, 1);
    expect(joinSuppliers([older, same]).get('bamburi')!.name).toBe('BAMBURI');
    expect(joinSuppliers([same, older]).get('bamburi')!.name).toBe('BAMBURI');
  });

  it('is empty for nothing', () => {
    expect(joinSuppliers([]).size).toBe(0);
  });
});
