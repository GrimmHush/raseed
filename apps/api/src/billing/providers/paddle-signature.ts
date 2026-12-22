import { createHmac, timingSafeEqual } from 'node:crypto';

/** Paddle's webhook signature header: `ts=<unix seconds>;h1=<hex HMAC-SHA256>`, with more than one `h1` while a secret rotates. */
export const PADDLE_SIGNATURE_HEADER = 'paddle-signature';
/** How far a delivery's timestamp may be from our clock. A replay inside it is harmless: every event is applied once. */
export const PADDLE_WEBHOOK_TOLERANCE_S = 5 * 60;

const H1_SHAPE = /^[0-9a-f]{64}$/i;
/** More `h1` values than a rotation can produce; the rest are not hashed. */
const MAX_SIGNATURES = 5;

/**
 * M31 (D-201): whether `header` signs these exact bytes: HMAC-SHA256 of `<ts>:<raw body>` with the endpoint's secret,
 * matched against any `h1` in constant time, with `ts` within PADDLE_WEBHOOK_TOLERANCE_S of `nowS`.
 */
export function verifyPaddleSignature(rawBody: Buffer, header: string | undefined, secret: string, nowS: number): boolean {
  if (!header) return false;
  const parts = header.split(';').map((part) => part.trim());
  const timestamps = parts.filter((p) => p.startsWith('ts=')).map((p) => p.slice(3));
  const ts = timestamps[0];
  if (timestamps.length !== 1 || !ts || !/^\d{1,12}$/.test(ts)) return false;
  if (Math.abs(nowS - Number(ts)) > PADDLE_WEBHOOK_TOLERANCE_S) return false;
  const expected = createHmac('sha256', secret).update(`${ts}:`).update(rawBody).digest();
  return parts
    .filter((p) => p.startsWith('h1='))
    .map((p) => p.slice(3))
    .filter((h) => H1_SHAPE.test(h))
    .slice(0, MAX_SIGNATURES)
    .some((h) => timingSafeEqual(Buffer.from(h, 'hex'), expected));
}
