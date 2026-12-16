import { createHmac, timingSafeEqual } from 'node:crypto';

/** How far the `svix-timestamp` may be from the server's clock, either way, in seconds (replay window). */
export const RESEND_WEBHOOK_TOLERANCE_S = 5 * 60;

const TIMESTAMP_SHAPE = /^\d{1,12}$/;
const ID_SHAPE = /^[\w.:-]{1,200}$/;

/**
 * M17c (C4): Resend's webhooks are signed the Svix way (https://docs.svix.com/receiving/verifying-payloads/how-manual):
 * - the signed content is `${svix-id}.${svix-timestamp}.${raw body}`, the body exactly as received;
 * - the key is the base64 after the `whsec_` prefix of the endpoint secret, decoded;
 * - `svix-signature` is one or more space-separated `v1,<base64 HMAC-SHA256>` entries (several during a key rotation);
 * - `svix-timestamp` is seconds since the epoch, refused outside RESEND_WEBHOOK_TOLERANCE_S of `nowS`.
 * Compared in constant time. Any malformed header is a refusal (false), never a throw.
 */
export function verifyResendSignature(secret: string, headers: Record<string, string | undefined>, raw: Buffer, nowS: number): boolean {
  const id = headers['svix-id'];
  const timestamp = headers['svix-timestamp'];
  const signatures = headers['svix-signature'];
  if (!id || !timestamp || !signatures || !ID_SHAPE.test(id) || !TIMESTAMP_SHAPE.test(timestamp)) return false;
  if (Math.abs(nowS - Number(timestamp)) > RESEND_WEBHOOK_TOLERANCE_S) return false;
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret, 'base64');
  if (key.length === 0) return false;
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.`).update(raw).digest();
  for (const entry of signatures.split(' ')) {
    const comma = entry.indexOf(',');
    if (comma < 0 || entry.slice(0, comma) !== 'v1') continue;
    const given = Buffer.from(entry.slice(comma + 1), 'base64');
    if (given.length === expected.length && timingSafeEqual(given, expected)) return true;
  }
  return false;
}
