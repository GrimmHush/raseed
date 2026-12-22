import { createHmac } from 'node:crypto';
import { PADDLE_WEBHOOK_TOLERANCE_S, verifyPaddleSignature } from './paddle-signature';

const SECRET = 'pdl_ntfset_test_secret';
const NOW = 1_800_000_000;
const body = Buffer.from('{"event_id":"evt_1","name":"رصيد"}');
const h1 = (raw: Buffer, ts: number | string = NOW, secret = SECRET) => createHmac('sha256', secret).update(`${ts}:`).update(raw).digest('hex');
const verify = (header: string | undefined, raw = body, now = NOW) => verifyPaddleSignature(raw, header, SECRET, now);

describe('verifyPaddleSignature (M31, D-201)', () => {
  it('accepts the exact bytes signed with the secret', () => {
    expect(verify(`ts=${NOW};h1=${h1(body)}`)).toBe(true);
  });

  it('accepts either signature while a secret rotates', () => {
    const old = h1(body, NOW, 'old secret');
    expect(verify(`ts=${NOW};h1=${old};h1=${h1(body)}`)).toBe(true);
    expect(verify(`ts=${NOW};h1=${h1(body)};h1=${old}`)).toBe(true);
  });

  it('refuses another secret, a changed body and a changed timestamp', () => {
    expect(verify(`ts=${NOW};h1=${h1(body, NOW, 'other')}`)).toBe(false);
    expect(verify(`ts=${NOW};h1=${h1(body)}`, Buffer.concat([body, Buffer.from(' ')]))).toBe(false);
    expect(verify(`ts=${NOW + 1};h1=${h1(body)}`)).toBe(false);
  });

  it('refuses a timestamp outside the tolerance, either way, even correctly signed', () => {
    for (const ts of [NOW - PADDLE_WEBHOOK_TOLERANCE_S - 1, NOW + PADDLE_WEBHOOK_TOLERANCE_S + 1]) expect(verify(`ts=${ts};h1=${h1(body, ts)}`)).toBe(false);
    for (const ts of [NOW - PADDLE_WEBHOOK_TOLERANCE_S, NOW + PADDLE_WEBHOOK_TOLERANCE_S]) expect(verify(`ts=${ts};h1=${h1(body, ts)}`)).toBe(true);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['no signature', `ts=${NOW}`],
    ['no timestamp', `h1=${h1(body)}`],
    ['two timestamps', `ts=${NOW};ts=${NOW};h1=${h1(body)}`],
    ['a timestamp that is not a number', `ts=now;h1=${h1(body, 'now')}`],
    ['a short hash', `ts=${NOW};h1=abcd`],
    ['not hex', `ts=${NOW};h1=${'z'.repeat(64)}`],
  ])('refuses a header with %s', (_label, header) => {
    expect(verify(header)).toBe(false);
  });
});
