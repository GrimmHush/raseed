import { Logger } from '@nestjs/common';
import { ERROR_CODES } from '@raseed/shared';
import { PaddleClient } from './paddle.client';

jest.mock('../../config/env', () => ({ getEnv: () => ({ PAYMENT_PROVIDER: 'paddle', PADDLE_ENV: 'sandbox', PADDLE_API_KEY: 'pdl_sdbx_apikey_secret' }) }));

const answer = (status: number, body: unknown) => jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));

describe('PaddleClient (M31, D-201)', () => {
  const client = new PaddleClient();
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  const create = () => client.createTransaction([{ productId: 'pro_s', quantity: 2, unitMinor: 1_500, interval: 'month', description: 'EXTRA_SEAT MONTHLY' }], 'rsd_1');

  it('creates a sandbox transaction in USD, with a quantity the buyer cannot change and our reference', async () => {
    const fetch = answer(201, { data: { id: 'txn_1' } });
    await expect(create()).resolves.toBe('txn_1');
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://sandbox-api.paddle.com/transactions');
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer pdl_sdbx_apikey_secret' });
    expect(JSON.parse(String(init?.body))).toMatchObject({
      currency_code: 'USD',
      custom_data: { raseed_reference: 'rsd_1' },
      items: [{ quantity: 2, price: { product_id: 'pro_s', tax_mode: 'external', unit_price: { amount: '1500', currency_code: 'USD' }, quantity: { minimum: 2, maximum: 2 } } }],
    });
  });

  it('moves the next charge without billing now', async () => {
    const fetch = answer(200, { data: { status: 'active', next_billed_at: '2027-04-05T00:00:00Z' } });
    await client.moveNextBilling('sub_1', new Date('2027-04-05T00:00:00Z'));
    const [url, init] = fetch.mock.calls[0]!;
    expect([url, init?.method]).toEqual(['https://sandbox-api.paddle.com/subscriptions/sub_1', 'PATCH']);
    expect(JSON.parse(String(init?.body))).toEqual({ next_billed_at: '2027-04-05T00:00:00.000Z', proration_billing_mode: 'do_not_bill' });
  });

  it('a refused request is declined; the log holds the code and never the key', async () => {
    answer(400, { error: { code: 'transaction_item_invalid', detail: 'pdl_sdbx_apikey_secret' } });
    await expect(create()).rejects.toMatchObject({ code: ERROR_CODES.PAYMENT_REQUEST_DECLINED });
    const logged = warn.mock.calls.flat().join(' ');
    expect(logged).toContain('transaction_item_invalid');
    expect(logged).not.toContain('pdl_sdbx');
  });

  it.each([
    ['a refused key', 403, {}],
    ['too many requests', 429, {}],
    ['a Paddle fault', 500, {}],
    ['a page that is not JSON', 200, '<html>'],
    ['an answer without an id', 200, { data: {} }],
  ])('%s is unavailable', async (_label, status, body) => {
    answer(status, body);
    await expect(create()).rejects.toMatchObject({ code: ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE });
  });

  it('a network failure is unavailable', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));
    await expect(create()).rejects.toMatchObject({ code: ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE });
  });
});
