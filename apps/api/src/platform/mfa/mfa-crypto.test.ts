import { randomBytes } from 'node:crypto';
import { decryptSecret, encryptSecret } from './mfa-crypto';

const key = randomBytes(32);

describe('mfa-crypto', () => {
  it('round-trips a secret', () => {
    const plain = randomBytes(20);
    expect(decryptSecret(encryptSecret(plain, key), key).equals(plain)).toBe(true);
  });

  it('uses the v1.<iv>.<tag>.<ct> form and a fresh iv each time', () => {
    const plain = randomBytes(20);
    const a = encryptSecret(plain, key);
    expect(a).toMatch(/^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(encryptSecret(plain, key)).not.toBe(a);
  });

  it('throws on a tampered tag, ciphertext or iv', () => {
    const [v, iv, tag, ct] = encryptSecret(randomBytes(20), key).split('.') as [string, string, string, string];
    const flip = (s: string): string => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);
    expect(() => decryptSecret([v, iv, flip(tag), ct].join('.'), key)).toThrow();
    expect(() => decryptSecret([v, iv, tag, flip(ct)].join('.'), key)).toThrow();
    expect(() => decryptSecret([v, flip(iv), tag, ct].join('.'), key)).toThrow();
  });

  it('throws with the wrong key', () => {
    expect(() => decryptSecret(encryptSecret(randomBytes(20), key), randomBytes(32))).toThrow();
  });

  it('throws on a malformed blob, an unknown version or a key of the wrong length', () => {
    const blob = encryptSecret(randomBytes(20), key);
    expect(() => decryptSecret('garbage', key)).toThrow();
    expect(() => decryptSecret(blob.replace('v1.', 'v2.'), key)).toThrow();
    expect(() => encryptSecret(randomBytes(20), randomBytes(16))).toThrow();
    expect(() => decryptSecret(blob, randomBytes(16))).toThrow();
  });
});
