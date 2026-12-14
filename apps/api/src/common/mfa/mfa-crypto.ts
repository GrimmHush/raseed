import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * AES-256-GCM for TOTP secrets at rest. Two blob formats, each part base64url:
 *
 * - `v1.<iv>.<tag>.<ciphertext>` (M10 gap 7): platform admins, under PLATFORM_MFA_KEY. One key, no key id:
 *   rotating it means every admin re-enrols (docs/runbooks/credential-rotation.md).
 * - `v2.<kid>.<iv>.<tag>.<ciphertext>` (M14, D-110): tenant users, under TENANT_MFA_KEY. The key id is derived
 *   from the key itself (`keyId`), so decrypt picks the current or the previous key (TENANT_MFA_KEY_PREVIOUS)
 *   without trying both, and a secret read under the previous key is re-encrypted by the caller. Rotation then
 *   needs no mass reset. The owner's id is bound as AES-GCM additional data, so a blob copied onto another
 *   user's row does not decrypt.
 *
 * Keys are base64 of 32 bytes, decoded by the caller.
 */

const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

function assertKey(key: Buffer): void {
  if (key.length !== 32) throw new Error('MFA key must be 32 bytes');
}

export function encryptSecret(plain: Buffer, key: Buffer): string {
  assertKey(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return [VERSION, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

/** Throws on a malformed blob, a tampered part or the wrong key. */
export function decryptSecret(blob: string, key: Buffer): Buffer {
  assertKey(key);
  const parts = blob.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) throw new Error('Unsupported MFA secret format');
  const iv = Buffer.from(parts[1]!, 'base64url');
  const tag = Buffer.from(parts[2]!, 'base64url');
  const ct = Buffer.from(parts[3]!, 'base64url');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('Malformed MFA secret');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

const KEYED_VERSION = 'v2';

/** The current tenant key and, during a rotation, the one before it. */
export interface MfaKeyRing {
  current: Buffer;
  previous?: Buffer;
}

/** Eight base64url characters of SHA-256("raseed-mfa-kid" + key): names a key in a blob without revealing it. */
export function keyId(key: Buffer): string {
  assertKey(key);
  return createHash('sha256').update('raseed-mfa-kid').update(key).digest('base64url').slice(0, 8);
}

/** `v2.<kid>.<iv>.<tag>.<ct>` under `key`, with `owner` (a user id) as additional authenticated data. */
export function encryptKeyedSecret(plain: Buffer, key: Buffer, owner: string): string {
  assertKey(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(owner, 'utf8'));
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return [KEYED_VERSION, keyId(key), iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

/**
 * Decrypts a `v2` blob with whichever key of the ring its key id names. `stale` is true when that was the
 * previous key: the caller re-encrypts under the current one. Throws on a malformed blob, an unknown key id, a
 * tampered part, or another owner.
 */
export function decryptKeyedSecret(blob: string, ring: MfaKeyRing, owner: string): { plain: Buffer; stale: boolean } {
  const parts = blob.split('.');
  if (parts.length !== 5 || parts[0] !== KEYED_VERSION) throw new Error('Unsupported MFA secret format');
  const kid = parts[1]!;
  let key: Buffer;
  let stale = false;
  if (kid === keyId(ring.current)) key = ring.current;
  else if (ring.previous && kid === keyId(ring.previous)) {
    key = ring.previous;
    stale = true;
  } else throw new Error('Unknown MFA key id');
  const iv = Buffer.from(parts[2]!, 'base64url');
  const tag = Buffer.from(parts[3]!, 'base64url');
  const ct = Buffer.from(parts[4]!, 'base64url');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('Malformed MFA secret');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(owner, 'utf8'));
  decipher.setAuthTag(tag);
  return { plain: Buffer.concat([decipher.update(ct), decipher.final()]), stale };
}
