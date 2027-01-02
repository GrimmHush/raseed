import { referenceRange } from './search.service';

describe('referenceRange (D-244)', () => {
  it('eight hexadecimal characters, in either case, are every id that starts with them', () => {
    const range = { from: '1a2b3c4d-0000-0000-0000-000000000000', to: '1a2b3c4d-ffff-ffff-ffff-ffffffffffff' };
    expect(referenceRange('1A2B3C4D')).toEqual(range);
    expect(referenceRange('1a2b3c4d')).toEqual(range);
  });

  it.each(['1a2b3c4', '1a2b3c4d5', '1a2b3c4g', '1a2b-c4d', '1a2b3c4d\n', 'cement'])('%j is not a reference', (q) => {
    expect(referenceRange(q)).toBeNull();
  });
});
