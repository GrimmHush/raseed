import { likeContains, likePrefix } from './like';

describe('like patterns', () => {
  it('likePrefix escapes the three LIKE characters', () => {
    expect(likePrefix('A_1%\\')).toBe('a\\_1\\%\\\\%');
  });

  it('likePrefix lower-cases', () => {
    expect(likePrefix('GRN-7')).toBe('grn-7%');
  });

  it('likeContains wraps and escapes', () => {
    expect(likeContains('a_b')).toBe('%a\\_b%');
  });
});
