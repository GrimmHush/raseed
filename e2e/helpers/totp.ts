import { createHmac } from 'node:crypto';

// Ruling R4: the browser suite's own RFC 6238 TOTP (HMAC-SHA1, 6 digits, 30 s steps), a copy of what
// apps/api/src/platform/mfa/totp.ts does: the e2e TypeScript project does not compile the API's source.
// e2e/platform-mfa.spec.ts asserts the RFC vector against it.

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32 to bytes; spaces (the screen shows the key in groups of 4) and case are ignored. */
export function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of text.toUpperCase().replace(/[\s=]/g, '')) {
    const index = B32.indexOf(ch);
    if (index === -1) throw new Error(`Invalid base32 character "${ch}"`);
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** The 30-second step a moment falls in: floor(unix seconds / 30). */
export const stepAt = (ms = Date.now()): number => Math.floor(ms / 30_000);

/** The code for one step. */
export function totpAt(secret: Buffer, step: number, digits = 6): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return (binary % 10 ** digits).toString().padStart(digits, '0');
}
