import { randomBytes } from 'node:crypto';
import { decryptKeyedSecret, decryptSecret, encryptKeyedSecret, encryptSecret, keyId } from './mfa-crypto';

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

describe('mfa-crypto keyed blobs (v2, tenant, D-110)', () => {
  const current = randomBytes(32);
  const previous = randomBytes(32);
  const owner = '11111111-1111-4111-8111-111111111111';

  it('round-trips under the current key and is not stale', () => {
    const plain = randomBytes(20);
    const blob = encryptKeyedSecret(plain, current, owner);
    expect(blob).toMatch(/^v2\.[\w-]{8}\.[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(blob.split('.')[1]).toBe(keyId(current));
    const out = decryptKeyedSecret(blob, { current }, owner);
    expect(out.plain.equals(plain)).toBe(true);
    expect(out.stale).toBe(false);
  });

  it('reads a blob under the previous key during a rotation and marks it stale', () => {
    const plain = randomBytes(20);
    const blob = encryptKeyedSecret(plain, previous, owner);
    const out = decryptKeyedSecret(blob, { current, previous }, owner);
    expect(out.plain.equals(plain)).toBe(true);
    expect(out.stale).toBe(true);
  });

  it('refuses a key id that is neither key, another owner, a tampered part and a v1 blob', () => {
    const blob = encryptKeyedSecret(randomBytes(20), previous, owner);
    expect(() => decryptKeyedSecret(blob, { current }, owner)).toThrow('Unknown MFA key id');
    const mine = encryptKeyedSecret(randomBytes(20), current, owner);
    expect(() => decryptKeyedSecret(mine, { current }, '22222222-2222-4222-8222-222222222222')).toThrow();
    const [v, kid, iv, tag, ct] = mine.split('.') as [string, string, string, string, string];
    const flip = (s: string): string => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);
    expect(() => decryptKeyedSecret([v, kid, iv, flip(tag), ct].join('.'), { current }, owner)).toThrow();
    expect(() => decryptKeyedSecret([v, kid, iv, tag, flip(ct)].join('.'), { current }, owner)).toThrow();
    expect(() => decryptKeyedSecret(encryptSecret(randomBytes(20), current), { current }, owner)).toThrow('Unsupported MFA secret format');
    expect(() => decryptSecret(mine, current)).toThrow('Unsupported MFA secret format');
  });

  it('derives distinct, stable key ids', () => {
    expect(keyId(current)).toBe(keyId(Buffer.from(current)));
    expect(keyId(current)).not.toBe(keyId(previous));
    expect(() => keyId(randomBytes(16))).toThrow();
  });
});
