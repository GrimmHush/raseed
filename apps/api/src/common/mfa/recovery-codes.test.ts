import { consumeRecoveryCode, generateRecoveryCodes, hashRecoveryCode } from './recovery-codes';

describe('recovery codes', () => {
  it('generates 10 unique codes of the form xxxxx-xxxxx with a sha256 hex hash each', () => {
    const { codes, hashes } = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[a-z2-7]{5}-[a-z2-7]{5}$/);
    expect(hashes).toHaveLength(10);
    for (const h of hashes) expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashes).toEqual(codes.map(hashRecoveryCode));
  });

  it('consumes each code once', () => {
    const { codes, hashes } = generateRecoveryCodes();
    const first = consumeRecoveryCode(hashes, codes[3]!);
    expect(first.ok).toBe(true);
    expect(first.remaining).toHaveLength(9);
    expect(first.remaining).not.toContain(hashes[3]);
    expect(consumeRecoveryCode(first.remaining, codes[3]!)).toEqual({ ok: false, remaining: first.remaining });
    expect(consumeRecoveryCode(first.remaining, codes[4]!).ok).toBe(true);
  });

  it('normalises case, the hyphen and surrounding whitespace', () => {
    const { codes, hashes } = generateRecoveryCodes();
    const code = codes[0]!;
    for (const variant of [code.toUpperCase(), code.replace('-', ''), ` ${code} `, code.toUpperCase().replace('-', '')]) {
      expect(hashRecoveryCode(variant)).toBe(hashes[0]);
      expect(consumeRecoveryCode(hashes, variant).ok).toBe(true);
    }
  });

  it('refuses an unknown code and leaves the list unchanged', () => {
    const { hashes } = generateRecoveryCodes();
    expect(consumeRecoveryCode(hashes, 'zzzzz-zzzzz')).toEqual({ ok: false, remaining: hashes });
    expect(consumeRecoveryCode([], 'abcde-fghij').ok).toBe(false);
  });
});
