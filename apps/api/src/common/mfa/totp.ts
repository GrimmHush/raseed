import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * RFC 6238 TOTP (HMAC-SHA1, 30 s steps) for platform-admin 2FA (M10 gap 7) and tenant users' optional two-step
 * sign-in (M14, D-110). Pure functions: no clock, no database. The caller passes `nowMs` and the last accepted
 * step, and persists the step `verifyTotp` returns.
 */

/** The issuer an authenticator app shows for a platform admin's entry (the default of `otpauthUri`). */
export const TOTP_ISSUER = 'Raseed Stock Platform';
/** The issuer a tenant user's entry shows (D-110): the product name, not the console's. */
export const TENANT_TOTP_ISSUER = 'Raseed Stock';
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** 20 random bytes: the RFC 4226 recommended SHA1 secret length. */
export function generateSecret(): Buffer {
  return randomBytes(20);
}

/** RFC 4648 base32, upper case, no padding: the form authenticator apps read. */
export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** The inverse of `base32Encode`; case, spaces and `=` padding are ignored. Throws on any other character. */
export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const index = B32.indexOf(ch);
    if (index === -1) throw new Error('Invalid base32');
    value = ((value << 5) | index) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** The provisioning URI an authenticator app reads from the QR code. `issuer` defaults to the platform's. */
export function otpauthUri(secretB32: string, accountName: string, issuerName: string = TOTP_ISSUER): string {
  const issuer = encodeURIComponent(issuerName);
  const label = `${issuer}:${encodeURIComponent(accountName)}`;
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${issuer}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_SECONDS}`;
}

/** The code for one 30-second step (`step` = floor(unixSeconds / 30)). */
export function totpAt(secret: Buffer, step: bigint, digits = TOTP_DIGITS): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(step);
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return (binary % 10 ** digits).toString().padStart(digits, '0');
}

export type TotpResult = { ok: true; step: bigint } | { ok: false };

/**
 * Accepts the current step and the one either side (clock drift), but only a step strictly greater than
 * `lastStep`: a code, once used, never verifies again (Ruling R5; the database-level race is the caller's).
 * Every candidate is compared in constant time, and all three are always computed.
 */
export function verifyTotp(secret: Buffer, code: string, nowMs: number, lastStep: bigint | null): TotpResult {
  if (!/^\d{6}$/.test(code)) return { ok: false };
  const current = BigInt(Math.floor(nowMs / (TOTP_PERIOD_SECONDS * 1000)));
  const given = Buffer.from(code, 'utf8');
  let accepted: bigint | null = null;
  for (const delta of [-1n, 0n, 1n]) {
    const step = current + delta;
    if (step < 0n) continue;
    const match = timingSafeEqual(given, Buffer.from(totpAt(secret, step), 'utf8'));
    if (match && (lastStep === null || step > lastStep) && accepted === null) accepted = step;
  }
  return accepted === null ? { ok: false } : { ok: true, step: accepted };
}
