import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ERROR_CODES } from '@raseed/shared';
import { DomainException } from '../../common/errors/domain.exception';
import type { InitiateRequest } from './payment-provider';
import { PAYSTACK_SIGNATURE_HEADER, PaystackPaymentProvider, toPaystackPhone, type PaystackFetch } from './paystack.provider';

const SECRET = 'sk_test_0123456789abcdef0123456789abcdef';
const fixture = (name: string): string => readFileSync(join(__dirname, '__fixtures__', `paystack-${name}.json`), 'utf8');
const json = (name: string): Record<string, unknown> => JSON.parse(fixture(name)) as Record<string, unknown>;
const sign = (raw: string | Buffer, secret = SECRET) => createHmac('sha512', secret).update(raw).digest('hex');

/** A fetch stand-in: records each call and answers `status` with `body` (a string is sent as-is). */
function fakeFetch(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn: PaystackFetch = async (url, init) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  };
  return { fn, calls };
}

const cardReq: InitiateRequest = {
  invoiceId: '0f8b5c2e-6a4d-4c1e-9b7a-3d2c1b0a9f8e',
  reference: 'rsd_0f8b5c2e6a4d4c1e9b7a3d2c1b0a9f8e_1',
  amountKes: 12_500,
  method: 'CARD',
  email: 'founder@example.com',
  callbackUrl: 'https://app.raseed.test/settings/billing?ref=rsd_0f8b5c2e6a4d4c1e9b7a3d2c1b0a9f8e_1',
};
const mpesaReq: InitiateRequest = {
  ...cardReq,
  reference: 'rsd_0f8b5c2e6a4d4c1e9b7a3d2c1b0a9f8e_2',
  method: 'MPESA',
  phone: '0710 000 000',
  callbackUrl: 'https://app.raseed.test/settings/billing?ref=rsd_0f8b5c2e6a4d4c1e9b7a3d2c1b0a9f8e_2',
};

async function codeOf(fn: () => unknown): Promise<string | undefined> {
  try {
    await fn();
  } catch (e) {
    return e instanceof DomainException ? e.code : `OTHER: ${String(e)}`;
  }
  return undefined;
}

describe('PaystackPaymentProvider.initiate (D-052, Task 5c)', () => {
  it('needs an email and a phone for M-Pesa', () => {
    const p = new PaystackPaymentProvider(SECRET);
    expect(p.requiresEmail).toBe(true);
    expect(p.requiresMpesaPhone).toBe(true);
  });

  it('CARD posts the initialize body of the fixture with the bearer key and redirects to authorization_url', async () => {
    const http = fakeFetch(200, json('initialize-response'));
    const result = await new PaystackPaymentProvider(SECRET, { fetch: http.fn }).initiate(cardReq);
    expect(result).toEqual({ kind: 'REDIRECT', url: 'https://checkout.paystack.com/3ni8kdavz62431k' });
    expect(http.calls).toHaveLength(1);
    const [call] = http.calls;
    expect(call!.url).toBe('https://api.paystack.co/transaction/initialize');
    expect(call!.init.method).toBe('POST');
    expect(call!.init.headers).toEqual({ Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json', Accept: 'application/json' });
    expect(JSON.parse(String(call!.init.body))).toEqual(json('initialize-request'));
    expect(call!.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('MPESA posts the charge body of the fixture (phone in +254 form, provider mpesa) and answers STK_SENT on pay_offline', async () => {
    const http = fakeFetch(200, json('charge-mpesa-response'));
    await expect(new PaystackPaymentProvider(SECRET, { fetch: http.fn }).initiate(mpesaReq)).resolves.toEqual({ kind: 'STK_SENT' });
    const [call] = http.calls;
    expect(call!.url).toBe('https://api.paystack.co/charge');
    expect(call!.init.headers).toMatchObject({ Authorization: `Bearer ${SECRET}` });
    expect(JSON.parse(String(call!.init.body))).toEqual(json('charge-mpesa-request'));
  });

  it('MPESA: pending and an immediate success are STK_SENT too (the webhook, not this answer, marks it paid)', async () => {
    const pending = fakeFetch(200, json('charge-pending-response'));
    await expect(new PaystackPaymentProvider(SECRET, { fetch: pending.fn }).initiate(mpesaReq)).resolves.toEqual({ kind: 'STK_SENT' });
    const success = fakeFetch(200, { status: true, message: 'Charge attempted', data: { reference: mpesaReq.reference, status: 'success' } });
    await expect(new PaystackPaymentProvider(SECRET, { fetch: success.fn }).initiate(mpesaReq)).resolves.toEqual({ kind: 'STK_SENT' });
  });

  it('MPESA without a phone is VALIDATION_FAILED, before any request', async () => {
    const http = fakeFetch(200, json('charge-mpesa-response'));
    const { phone: _phone, ...noPhone } = mpesaReq;
    expect(await codeOf(() => new PaystackPaymentProvider(SECRET, { fetch: http.fn }).initiate(noPhone))).toBe(ERROR_CODES.VALIDATION_FAILED);
    expect(http.calls).toHaveLength(0);
  });

  it('a request Paystack refuses (400 status:false, failed, or a step this app cannot do) is PAYMENT_REQUEST_DECLINED', async () => {
    const cases: [number, unknown, InitiateRequest][] = [
      [400, json('charge-400-response'), mpesaReq],
      [400, json('charge-400-response'), cardReq],
      [200, { status: true, message: 'Charge attempted', data: { reference: 'r', status: 'failed' } }, mpesaReq],
      [200, json('charge-send-otp-response'), mpesaReq],
      [200, { status: false, message: 'Invalid phone' }, mpesaReq],
    ];
    for (const [status, body, req] of cases) {
      const http = fakeFetch(status, body);
      expect(await codeOf(() => new PaystackPaymentProvider(SECRET, { fetch: http.fn }).initiate(req))).toBe(ERROR_CODES.PAYMENT_REQUEST_DECLINED);
    }
  });

  it("a refusal's log line carries Paystack's message, with long digit runs masked and the text cut", async () => {
    const cases: [number, unknown, string][] = [
      [400, { status: false, message: 'Invalid phone number +254712345678 for  provider' }, 'reason="Invalid phone number +254… for provider"'],
      [200, { status: true, message: 'Charge attempted', data: { status: 'failed', gateway_response: 'Insufficient funds' } }, 'reason="Insufficient funds"'],
      [400, { status: false, message: 'x'.repeat(300) }, `reason="${'x'.repeat(120)}"`],
      [400, { status: false }, 'reason=none'],
      // Production, 2026-12-22: a failed M-Pesa charge answers 400 "Charge attempted"; the cause is in data.
      [400, { status: false, message: 'Charge attempted', data: { status: 'failed', gateway_response: 'Invalid phone number' } }, 'reason="Charge attempted: Invalid phone number"'],
      [400, { status: false, message: 'Charge attempted', data: { status: 'failed', message: 'Test mode: use the test number' } }, 'reason="Charge attempted: Test mode: use the test number"'],
      [400, { status: false, message: 'Charge attempted', data: { status: 'failed' } }, 'reason="Charge attempted: status failed"'],
    ];
    for (const [status, body, expected] of cases) {
      const provider = new PaystackPaymentProvider(SECRET, { fetch: fakeFetch(status, body).fn });
      const warn = jest.spyOn((provider as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => undefined);
      expect(await codeOf(() => provider.initiate(mpesaReq))).toBe(ERROR_CODES.PAYMENT_REQUEST_DECLINED);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining(expected));
      expect(warn.mock.calls.flat().join(' ')).not.toContain('12345678');
    }
  });

  it('an unreachable or misbehaving provider is PAYMENT_PROVIDER_UNAVAILABLE: 5xx, 429, 401 (our key), non-JSON, no authorization_url, a network error', async () => {
    const cases: [number, unknown][] = [
      [500, { status: false, message: 'Server error' }],
      [503, '<html>down</html>'],
      [429, { status: false, message: 'Too many requests' }],
      [401, { status: false, message: 'Invalid key' }],
      [200, 'not json'],
      [200, { status: true, message: 'Authorization URL created', data: {} }],
      [200, { status: true, message: 'Authorization URL created', data: { authorization_url: 'not a url' } }],
    ];
    for (const [status, body] of cases) {
      const http = fakeFetch(status, body);
      expect(await codeOf(() => new PaystackPaymentProvider(SECRET, { fetch: http.fn }).initiate(cardReq))).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
    }
    const broken: PaystackFetch = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await codeOf(() => new PaystackPaymentProvider(SECRET, { fetch: broken }).initiate(mpesaReq))).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
  });

  it('a request that outlasts the timeout is aborted and answers PAYMENT_PROVIDER_UNAVAILABLE', async () => {
    let aborted = false;
    const hanging: PaystackFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      });
    const p = new PaystackPaymentProvider(SECRET, { fetch: hanging, timeoutMs: 20 });
    expect(await codeOf(() => p.initiate(cardReq))).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
    expect(aborted).toBe(true);
  });

  it('the default timeout is 10 s', () => {
    expect(new PaystackPaymentProvider(SECRET).timeoutMs).toBe(10_000);
  });
});

describe('toPaystackPhone', () => {
  it.each([
    ['0710000000', '+254710000000'],
    ['0710 000 000', '+254710000000'],
    ['254710000000', '+254710000000'],
    ['+254 710 000 000', '+254710000000'],
    ['710000000', '+254710000000'],
    ['+255712345678', '+255712345678'],
  ])('%s → %s', (input, out) => {
    expect(toPaystackPhone(input)).toBe(out);
  });
});

describe('PaystackPaymentProvider.parseWebhook (D-052, Task 5c)', () => {
  const p = new PaystackPaymentProvider(SECRET);
  /** The docs' charge.success samples (NGN/GHS) moved to KES and one of our references. */
  const event = (name: 'charge-success-card' | 'charge-success-mobile-money', data: Record<string, unknown> = {}) => {
    const base = json(name);
    return JSON.stringify({ ...base, data: { ...(base.data as object), currency: 'KES', reference: 'rsd_abc_1', ...data } });
  };
  /** Signed correctly unless `signature` is given; null sends no header at all. */
  const parse = (raw: string, signature?: string | null) =>
    p.parseWebhook(Buffer.from(raw), { [PAYSTACK_SIGNATURE_HEADER]: signature === undefined ? sign(raw) : (signature ?? undefined) });

  it('a correctly signed card charge.success parses; the event id is the transaction id with the reference', () => {
    const raw = event('charge-success-card', { amount: 1_250_000 });
    expect(parse(raw)).toEqual({
      eventId: 'charge.success:302961:rsd_abc_1',
      reference: 'rsd_abc_1',
      amountKes: 12_500,
      currency: 'KES',
      paid: true,
      method: 'CARD',
      paidAt: new Date('2016-09-30T21:10:19.000Z'),
    });
  });

  it('channel mobile_money is MPESA', () => {
    const parsed = parse(event('charge-success-mobile-money', { amount: 500_000 }));
    expect(parsed).toMatchObject({ method: 'MPESA', amountKes: 5_000, eventId: 'charge.success:59214:rsd_abc_1', paid: true });
  });

  it('verifies the exact raw bytes: the fixture text as Paystack sent it (odd spacing) is accepted', () => {
    const raw = fixture('charge-success-card'); // NGN, reference qTPrJoy9Bx: parsed, the flow ignores the currency
    expect(parse(raw)).toMatchObject({ reference: 'qTPrJoy9Bx', currency: 'NGN', amountKes: 100 });
  });

  it('a status other than success parses with paid false', () => {
    expect(parse(event('charge-success-card', { status: 'failed' }))).toMatchObject({ paid: false });
  });

  it.each([
    ['missing', null],
    ['empty', ''],
    ['not hex', 'z'.repeat(128)],
    ['short', 'abcd'],
    ['odd length', 'a'.repeat(127)],
    ['too long', 'a'.repeat(130)],
    ['signed with another key', sign(event('charge-success-card'), 'sk_test_other')],
  ])('a %s signature is WEBHOOK_SIGNATURE_INVALID', async (_label, header) => {
    expect(await codeOf(() => parse(event('charge-success-card'), header))).toBe(ERROR_CODES.WEBHOOK_SIGNATURE_INVALID);
  });

  it('a body altered after signing is WEBHOOK_SIGNATURE_INVALID', async () => {
    const raw = event('charge-success-card', { amount: 100 });
    const signature = sign(raw);
    expect(await codeOf(() => parse(raw.replace('"amount":100', '"amount":100000000'), signature))).toBe(ERROR_CODES.WEBHOOK_SIGNATURE_INVALID);
  });

  it('a zero or negative amount is null (recorded IGNORED), never a payment the database refuses with a 500', () => {
    expect(parse(event('charge-success-card', { amount: 0 }))).toBeNull();
    expect(parse(event('charge-success-card', { amount: -100 }))).toBeNull();
  });

  it('an amount that is not whole shillings (subunits not a multiple of 100) is null, never rounded', () => {
    expect(parse(event('charge-success-card', { amount: 1_250_050 }))).toBeNull();
    expect(parse(event('charge-success-card', { amount: 12.5 }))).toBeNull();
  });

  it('other events, unreadable or incomplete bodies are null (recorded IGNORED by the flow)', () => {
    const others = [
      JSON.stringify({ event: 'transfer.success', data: { id: 1, reference: 'x' } }),
      JSON.stringify({ event: 'charge.dispute.create', data: {} }),
      'not json',
      event('charge-success-card', { reference: undefined }),
      event('charge-success-card', { id: undefined }),
      event('charge-success-card', { paid_at: undefined, paidAt: undefined }),
    ];
    for (const raw of others) expect(parse(raw)).toBeNull();
  });

  it('a transaction id past 2^53 (Paystack ids are unsigned 64-bit) still gives a stable id, kept unique by the reference', () => {
    const raw = event('charge-success-card', { id: 0 }).replace('"id":0', '"id":18446744073709551615');
    const first = parse(raw);
    expect(first?.eventId).toMatch(/^charge\.success:\d+:rsd_abc_1$/);
    expect(parse(raw)?.eventId).toBe(first?.eventId); // a redelivery of the same bytes is the same event
    expect(parse(raw.replace('rsd_abc_1', 'rsd_abc_2'))?.eventId).not.toBe(first?.eventId);
  });

  it('whole numbers of any size are read, as on zod 3, and a fraction is not (M25: zod 4 .int() stops at 2^53)', () => {
    // 1e21 is what JSON.parse makes of a 22-digit id; zod 3 took it, and the reference still keeps the event unique.
    expect(parse(event('charge-success-card', { id: 1e21 }))?.eventId).toBe('charge.success:1e+21:rsd_abc_1');
    expect(parse(event('charge-success-card', { amount: 1e21 }))?.amountKes).toBe(1e19);
    expect(parse(event('charge-success-card', { id: 1.5 }))).toBeNull();
    expect(parse(event('charge-success-card', { amount: 100.5 }))).toBeNull();
  });

  it('the event id fits payment_events.eventId (100): a long foreign reference is cut, the id survives whole', () => {
    const parsed = parse(event('charge-success-card', { id: '18446744073709551615', reference: 'x'.repeat(100) }));
    expect(parsed?.eventId).toHaveLength(100);
    expect(parsed?.eventId.startsWith('charge.success:18446744073709551615:xxx')).toBe(true);
    expect(parsed?.reference).toBe('x'.repeat(100));
  });

  it('a string id is accepted as is', () => {
    expect(parse(event('charge-success-card', { id: '302961' }))).toMatchObject({ eventId: 'charge.success:302961:rsd_abc_1' });
  });
});

describe('PaystackPaymentProvider.verifyTransaction (M15, C21, P-d, D-123)', () => {
  const ref = 'rsd_0f8b5c2e6a4d4c1e9b7a3d2c1b0a9f8e_2';
  const withStatus = (status: string, gateway: string | null = null) => ({
    status: true,
    message: 'Verification successful',
    data: { status, reference: ref, amount: 1_250_000, gateway_response: gateway, currency: 'KES' },
  });

  it('GETs /transaction/verify/:reference with the bearer key and no body; a failed push is FAILED with gateway_response', async () => {
    const http = fakeFetch(200, json('verify-failed-mpesa'));
    expect(await new PaystackPaymentProvider(SECRET, { fetch: http.fn }).verifyTransaction(ref)).toEqual({ status: 'FAILED', reason: 'Wrong PIN entered' });
    const [call] = http.calls;
    expect(call!.url).toBe(`https://api.paystack.co/transaction/verify/${ref}`);
    expect(call!.init.method).toBe('GET');
    expect(call!.init.body).toBeUndefined();
    expect(call!.init.headers).toEqual({ Authorization: `Bearer ${SECRET}`, Accept: 'application/json' });
  });

  it('failed is FAILED; abandoned is ABANDONED (the caller waits out the approval window); success is SUCCESS (information only); ongoing, pending and anything else are PENDING', async () => {
    const cases: [string, string][] = [
      ['abandoned', 'ABANDONED'],
      ['failed', 'FAILED'],
      ['success', 'SUCCESS'],
      ['ongoing', 'PENDING'],
      ['pending', 'PENDING'],
      ['processing', 'PENDING'],
      ['queued', 'PENDING'],
      // A refund is no failed push (Task 8 fix round 1): verify still reads it PENDING.
      ['reversed', 'PENDING'],
    ];
    for (const [status, expected] of cases) {
      const http = fakeFetch(200, withStatus(status, 'Some text'));
      const answer = await new PaystackPaymentProvider(SECRET, { fetch: http.fn }).verifyTransaction(ref);
      expect([status, answer.status]).toEqual([status, expected]);
      expect(answer.reason).toBe(expected === 'FAILED' || expected === 'ABANDONED' ? 'Some text' : null);
    }
  });

  it('the reason is cut to 60 characters (the column) and an empty one is null', async () => {
    const long = 'x'.repeat(80);
    expect((await new PaystackPaymentProvider(SECRET, { fetch: fakeFetch(200, withStatus('failed', long)).fn }).verifyTransaction(ref)).reason).toBe('x'.repeat(60));
    expect((await new PaystackPaymentProvider(SECRET, { fetch: fakeFetch(200, withStatus('failed', '  ')).fn }).verifyTransaction(ref)).reason).toBeNull();
  });

  it('a reference Paystack refuses (400/404, status false) is PENDING: the push may not be recorded yet', async () => {
    for (const [status, body] of [[400, { status: false, message: 'Transaction reference not found' }], [404, { status: false, message: 'Not found' }], [200, { status: false, message: 'No' }]] as const) {
      expect(await new PaystackPaymentProvider(SECRET, { fetch: fakeFetch(status, body).fn }).verifyTransaction(ref)).toEqual({ status: 'PENDING', reason: null });
    }
  });

  it('an unreachable or misbehaving provider is PAYMENT_PROVIDER_UNAVAILABLE (the caller reads PENDING)', async () => {
    for (const [status, body] of [[500, { status: false }], [429, { status: false }], [401, { status: false }], [200, 'not json'], [200, { status: true, data: {} }]] as const) {
      const http = fakeFetch(status, body);
      expect(await codeOf(() => new PaystackPaymentProvider(SECRET, { fetch: http.fn }).verifyTransaction(ref))).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
    }
  });
});

describe('PaystackPaymentProvider.listTransactions (M15, C14, D-123)', () => {
  const from = new Date('2027-03-01T00:00:00.000Z');
  const to = new Date('2027-03-03T00:00:00.000Z');

  it('pages through every page (perPage 100) and maps each transaction', async () => {
    const calls: string[] = [];
    const fn: PaystackFetch = async (url) => {
      calls.push(String(url));
      const page = new URL(String(url)).searchParams.get('page');
      return new Response(fixture(page === '1' ? 'transaction-list-page1' : 'transaction-list-page2'), { status: 200 });
    };
    const txs = await new PaystackPaymentProvider(SECRET, { fetch: fn }).listTransactions(from, to);
    expect(calls).toHaveLength(2);
    const first = new URL(calls[0]!);
    expect(first.origin + first.pathname).toBe('https://api.paystack.co/transaction');
    expect(Object.fromEntries(first.searchParams)).toEqual({ from: from.toISOString(), to: to.toISOString(), perPage: '100', page: '1' });
    expect(new URL(calls[1]!).searchParams.get('page')).toBe('2');
    expect(txs).toEqual([
      { reference: 'rsd_0f8b5c2e6a4d4c1e9b7a3d2c1b0a9f8e_1', status: 'SUCCESS', amountKes: 12_500, currency: 'KES', paidAt: new Date('2027-03-01T08:01:00.000Z'), reason: 'Approved' },
      { reference: 'rsd_0f8b5c2e6a4d4c1e9b7a3d2c1b0a9f8e_2', status: 'FAILED', amountKes: 12_500, currency: 'KES', paidAt: null, reason: 'The transaction was not completed' },
      { reference: 'rsd_0f8b5c2e6a4d4c1e9b7a3d2c1b0a9f8e_3', status: 'PENDING', amountKes: 12_500.5, currency: 'KES', paidAt: null, reason: null },
    ]);
  });

  it('an empty first page is an empty list after one call', async () => {
    const http = fakeFetch(200, { status: true, message: 'Transactions retrieved', data: [], meta: { total: 0, skipped: 0, perPage: 100, page: 1, pageCount: 0 } });
    expect(await new PaystackPaymentProvider(SECRET, { fetch: http.fn }).listTransactions(from, to)).toEqual([]);
    expect(http.calls).toHaveLength(1);
  });

  it('a refusal or failure on any page is PAYMENT_PROVIDER_UNAVAILABLE: a partial list never reads as complete', async () => {
    let n = 0;
    const second500: PaystackFetch = async () => {
      n += 1;
      return n === 1 ? new Response(fixture('transaction-list-page1'), { status: 200 }) : new Response('{}', { status: 500 });
    };
    expect(await codeOf(() => new PaystackPaymentProvider(SECRET, { fetch: second500 }).listTransactions(from, to))).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
    for (const [status, body] of [[400, { status: false, message: 'Invalid' }], [200, { status: true, data: 'nope' }]] as const) {
      expect(await codeOf(() => new PaystackPaymentProvider(SECRET, { fetch: fakeFetch(status, body).fn }).listTransactions(from, to))).toBe(
        ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE,
      );
    }
  });

  it('an unreadable meta on a non-empty page is PAYMENT_PROVIDER_UNAVAILABLE: no telling whether more pages follow', async () => {
    for (const meta of [undefined, {}, { pageCount: 'two' }]) {
      const http = fakeFetch(200, { status: true, data: [{ status: 'success', reference: 'r', amount: 100 }], meta });
      expect(await codeOf(() => new PaystackPaymentProvider(SECRET, { fetch: http.fn }).listTransactions(from, to))).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
      expect(http.calls).toHaveLength(1);
    }
    // An empty page without a readable meta is unreadable too (Task 8 fix round 1): it may not be the end.
    const empty = fakeFetch(200, { status: true, data: [] });
    expect(await codeOf(() => new PaystackPaymentProvider(SECRET, { fetch: empty.fn }).listTransactions(from, to))).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
  });

  it('an empty page before the last is PAYMENT_PROVIDER_UNAVAILABLE; page 1 empty with total 0 is an empty list (Task 8 fix round 1)', async () => {
    const entry = { status: 'success', reference: 'rsd_0f8b5c2e6a4d4c1e9b7a3d2c1b0a9f8e_1', amount: 100 };
    const pages: PaystackFetch = async (url) => {
      const page = Number(new URL(String(url)).searchParams.get('page'));
      return new Response(JSON.stringify({ status: true, data: page === 2 ? [] : [entry], meta: { total: 201, page, pageCount: 3 } }), { status: 200 });
    };
    expect(await codeOf(() => new PaystackPaymentProvider(SECRET, { fetch: pages }).listTransactions(from, to))).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
    // Empty at or past pageCount ends the list; page 1 empty with total 0 too, whatever pageCount says.
    const lastEmpty: PaystackFetch = async (url) => {
      const page = Number(new URL(String(url)).searchParams.get('page'));
      return new Response(JSON.stringify({ status: true, data: page === 2 ? [] : [entry], meta: { total: 1, page, pageCount: 2 } }), { status: 200 });
    };
    expect(await new PaystackPaymentProvider(SECRET, { fetch: lastEmpty }).listTransactions(from, to)).toHaveLength(1);
    const none = fakeFetch(200, { status: true, data: [], meta: { total: 0, page: 1, pageCount: 1 } });
    expect(await new PaystackPaymentProvider(SECRET, { fetch: none.fn }).listTransactions(from, to)).toEqual([]);
    const notTotalZero = fakeFetch(200, { status: true, data: [], meta: { total: 5, page: 1, pageCount: 2 } });
    expect(await codeOf(() => new PaystackPaymentProvider(SECRET, { fetch: notTotalZero.fn }).listTransactions(from, to))).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
  });

  it('an entry that does not parse is skipped and counted, not a 503; reversed maps to REVERSED (Task 8 fix round 1)', async () => {
    const good = { status: 'success', reference: 'rsd_0f8b5c2e6a4d4c1e9b7a3d2c1b0a9f8e_1', amount: 450_000 };
    const refunded = { status: 'reversed', reference: 'rsd_0f8b5c2e6a4d4c1e9b7a3d2c1b0a9f8e_2', amount: 450_000 };
    const odd = [{ status: 'success', reference: 'x'.repeat(101), amount: 100 }, { status: 'success', amount: 100 }, 'junk'];
    const http = fakeFetch(200, { status: true, data: [good, ...odd, refunded], meta: { total: 5, page: 1, pageCount: 1 } });
    const provider = new PaystackPaymentProvider(SECRET, { fetch: http.fn });
    const warn = jest.spyOn((provider as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn').mockImplementation(() => undefined);
    const txs = await provider.listTransactions(from, to);
    expect(txs.map((t) => [t.reference, t.status])).toEqual([
      [good.reference, 'SUCCESS'],
      [refunded.reference, 'REVERSED'],
    ]);
    expect(warn).toHaveBeenCalledWith('paystack list page 1: skipped 3 unreadable entries');
  });

  it('an unreadable entry with one of OUR references (rsd_) is PAYMENT_PROVIDER_UNAVAILABLE, not skipped (T8 minor)', async () => {
    const good = { status: 'success', reference: 'rsd_0f8b5c2e6a4d4c1e9b7a3d2c1b0a9f8e_1', amount: 450_000 };
    // Ours, but the amount is not a number: skipping it would hide a payment this app started.
    const oursBroken = { status: 'success', reference: 'rsd_0f8b5c2e6a4d4c1e9b7a3d2c1b0a9f8e_2', amount: 'lots' };
    const http = fakeFetch(200, { status: true, data: [good, oursBroken], meta: { total: 2, page: 1, pageCount: 1 } });
    expect(await codeOf(() => new PaystackPaymentProvider(SECRET, { fetch: http.fn }).listTransactions(from, to))).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
  });

  it('an empty first page with total 0 and no pageCount is an empty list; a non-empty one without pageCount is not (T8 minor)', async () => {
    const quiet = fakeFetch(200, { status: true, data: [], meta: { total: 0, page: 1 } });
    expect(await new PaystackPaymentProvider(SECRET, { fetch: quiet.fn }).listTransactions(from, to)).toEqual([]);
    expect(quiet.calls).toHaveLength(1);
    const notQuiet = fakeFetch(200, { status: true, data: [], meta: { total: 3, page: 1 } });
    expect(await codeOf(() => new PaystackPaymentProvider(SECRET, { fetch: notQuiet.fn }).listTransactions(from, to))).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
    const entries = fakeFetch(200, { status: true, data: [{ status: 'success', reference: 'r', amount: 100 }], meta: { total: 0 } });
    expect(await codeOf(() => new PaystackPaymentProvider(SECRET, { fetch: entries.fn }).listTransactions(from, to))).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
  });

  it('stops after 50 pages with PAYMENT_PROVIDER_UNAVAILABLE rather than loop', async () => {
    const endless: PaystackFetch = async () =>
      new Response(JSON.stringify({ status: true, data: [{ status: 'success', reference: 'r', amount: 100 }], meta: { pageCount: 1_000 } }), { status: 200 });
    expect(await codeOf(() => new PaystackPaymentProvider(SECRET, { fetch: endless }).listTransactions(from, to))).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
  });
});
