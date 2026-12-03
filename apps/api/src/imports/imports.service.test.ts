import { decodeFileName } from './imports.service';

describe('decodeFileName', () => {
  it('re-reads a UTF-8 name that multer decoded as latin1', () => {
    const mojibake = Buffer.from('أصناف.xlsx', 'utf8').toString('latin1');
    expect(decodeFileName(mojibake)).toBe('أصناف.xlsx');
  });

  it('keeps a latin1 name that is not valid UTF-8, and a name already decoded', () => {
    expect(decodeFileName('caf\u00e9.xlsx')).toBe('caf\u00e9.xlsx');
    expect(decodeFileName('أصناف.xlsx')).toBe('أصناف.xlsx');
  });

  it('drops directories and control characters, and caps the length', () => {
    expect(decodeFileName(String.raw`C:\Users\me\items.xlsx`)).toBe('items.xlsx');
    expect(decodeFileName('../../etc/items.xlsx')).toBe('items.xlsx');
    expect(decodeFileName('a\u0007b\u007f.xlsx')).toBe('ab.xlsx');
    expect(decodeFileName('x'.repeat(300))).toHaveLength(255);
    expect(decodeFileName('\u0001')).toBe('import.xlsx');
  });
});
