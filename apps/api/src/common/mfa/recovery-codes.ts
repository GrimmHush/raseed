import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { base32Encode } from './totp';

/**
 * Single-use recovery codes for platform admins (M10 gap 7) and tenant users (M14, D-110). A code is `xxxxx-xxxxx`: ten lower-case base32
 * characters, 50 bits. Only the sha256 hex of the normalised code is stored. Spending one in the database is
 * the caller's conditional UPDATE using `hashRecoveryCode`; `consumeRecoveryCode` is the pure equivalent.
 */

export const RECOVERY_CODE_COUNT = 10;

/** Lower case, with the hyphen and any whitespace removed, so `ABCDE-FGHIJ ` and `abcdefghij` are one code. */
function normalise(input: string): string {
  return input.toLowerCase().replace(/[\s-]/g, '');
}

export function hashRecoveryCode(input: string): string {
  return createHash('sha256').update(normalise(input)).digest('hex');
}

export function generateRecoveryCodes(): { codes: string[]; hashes: string[] } {
  const codes = new Set<string>();
  while (codes.size < RECOVERY_CODE_COUNT) {
    const raw = base32Encode(randomBytes(7)).slice(0, 10).toLowerCase(); // 7 bytes = 56 bits; the first 50 are used
    codes.add(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }
  const list = [...codes];
  return { codes: list, hashes: list.map(hashRecoveryCode) };
}

/** Removes the matching hash, if any. Compares every stored hash in constant time. */
export function consumeRecoveryCode(hashes: readonly string[], input: string): { ok: boolean; remaining: string[] } {
  const given = Buffer.from(hashRecoveryCode(input), 'hex');
  let index = -1;
  hashes.forEach((h, i) => {
    const stored = Buffer.from(h, 'hex');
    if (stored.length === given.length && timingSafeEqual(stored, given) && index === -1) index = i;
  });
  if (index === -1) return { ok: false, remaining: [...hashes] };
  return { ok: true, remaining: hashes.filter((_, i) => i !== index) };
}
