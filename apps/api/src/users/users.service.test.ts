import { generateTemporaryPassword } from './users.service';

describe('generateTemporaryPassword', () => {
  it('is 16 characters from an alphabet with no visually ambiguous symbols', () => {
    for (let i = 0; i < 200; i++) {
      expect(generateTemporaryPassword()).toMatch(/^[a-km-zA-HJ-NP-Z2-9]{16}$/);
    }
  });

  it('does not repeat', () => {
    const seen = new Set(Array.from({ length: 500 }, () => generateTemporaryPassword()));
    expect(seen.size).toBe(500);
  });
});
