import { createHmac } from 'node:crypto';
import { RESEND_WEBHOOK_TOLERANCE_S, verifyResendSignature } from './resend-webhook-signature';

const KEY = Buffer.from('a-32-byte-test-key-for-svix-hmac');
const SECRET = `whsec_${KEY.toString('base64')}`;
const NOW_S = 1_800_000_000;
const BODY = Buffer.from('{"type":"email.delivered","created_at":"2027-03-01T08:00:01.000Z","data":{"email_id":"m1"}}');

const sign = (id: string, ts: number, body: Buffer, key = KEY) =>
  createHmac('sha256', key).update(`${id}.${ts}.`).update(body).digest('base64');
const headers = (over: Record<string, string | undefined> = {}) => ({
  'svix-id': 'msg_1',
  'svix-timestamp': String(NOW_S),
  'svix-signature': `v1,${sign('msg_1', NOW_S, BODY)}`,
  ...over,
});

describe('verifyResendSignature (M17c C4, Svix)', () => {
  it('accepts a v1 HMAC-SHA256 over "id.timestamp.body" with the base64 key after whsec_', () => {
    expect(verifyResendSignature(SECRET, headers(), BODY, NOW_S)).toBe(true);
  });

  it('accepts when any of several space-separated signatures matches (a key rotation)', () => {
    const other = sign('msg_1', NOW_S, BODY, Buffer.from('another-key'));
    expect(verifyResendSignature(SECRET, headers({ 'svix-signature': `v1,${other} v1,${sign('msg_1', NOW_S, BODY)}` }), BODY, NOW_S)).toBe(true);
  });

  it.each<[string, Record<string, string | undefined>, Buffer?]>([
    ['a changed body', {}, Buffer.from(`${BODY.toString()} `)],
    ['another id', { 'svix-id': 'msg_2' }],
    ['a signature by another key', { 'svix-signature': `v1,${sign('msg_1', NOW_S, BODY, Buffer.from('another-key'))}` }],
    ['an unknown version prefix', { 'svix-signature': `v2,${sign('msg_1', NOW_S, BODY)}` }],
    ['a truncated signature', { 'svix-signature': `v1,${sign('msg_1', NOW_S, BODY).slice(0, 20)}` }],
    ['no signature header', { 'svix-signature': undefined }],
    ['no id header', { 'svix-id': undefined }],
    ['no timestamp header', { 'svix-timestamp': undefined }],
    ['a non-numeric timestamp', { 'svix-timestamp': 'soon' }],
  ])('refuses %s', (_name, over, body = BODY) => {
    expect(verifyResendSignature(SECRET, headers(over), body, NOW_S)).toBe(false);
  });

  it(`refuses a timestamp more than ${RESEND_WEBHOOK_TOLERANCE_S} s away, either way, even correctly signed`, () => {
    for (const ts of [NOW_S - RESEND_WEBHOOK_TOLERANCE_S - 1, NOW_S + RESEND_WEBHOOK_TOLERANCE_S + 1]) {
      const h = headers({ 'svix-timestamp': String(ts), 'svix-signature': `v1,${sign('msg_1', ts, BODY)}` });
      expect(verifyResendSignature(SECRET, h, BODY, NOW_S)).toBe(false);
    }
    for (const ts of [NOW_S - RESEND_WEBHOOK_TOLERANCE_S, NOW_S + RESEND_WEBHOOK_TOLERANCE_S]) {
      const h = headers({ 'svix-timestamp': String(ts), 'svix-signature': `v1,${sign('msg_1', ts, BODY)}` });
      expect(verifyResendSignature(SECRET, h, BODY, NOW_S)).toBe(true);
    }
  });

  it('the key is the decoded base64 after whsec_, not the secret string', () => {
    const wrongKey = sign('msg_1', NOW_S, BODY, Buffer.from(SECRET));
    expect(verifyResendSignature(SECRET, headers({ 'svix-signature': `v1,${wrongKey}` }), BODY, NOW_S)).toBe(false);
  });
});
