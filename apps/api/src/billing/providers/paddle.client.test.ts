import { Logger } from '@nestjs/common';
import { ERROR_CODES } from '@raseed/shared';
import { BelowMinimumChargeError, MINIMUM_CHARGE_MINOR, PaddleClient } from './paddle.client';

jest.mock('../../config/env', () => ({ getEnv: () => ({ PAYMENT_PROVIDER: 'paddle', PADDLE_ENV: 'sandbox', PADDLE_API_KEY: 'pdl_sdbx_apikey_secret' }) }));

const answer = (status: number, body: unknown) => jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));

const SUB = {
  id: 'sub_1',
  status: 'active',
  next_billed_at: '2027-04-05T00:00:00Z',
  scheduled_change: { action: 'cancel' },
  items: [{ quantity: 1, price: { product_id: 'pro_b', billing_cycle: { interval: 'month' } } }],
};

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
    const fetch = answer(200, { data: SUB });
    await client.moveNextBilling('sub_1', new Date('2027-04-05T00:00:00Z'));
    const [url, init] = fetch.mock.calls[0]!;
    expect([url, init?.method]).toEqual(['https://sandbox-api.paddle.com/subscriptions/sub_1', 'PATCH']);
    expect(JSON.parse(String(init?.body))).toEqual({ next_billed_at: '2027-04-05T00:00:00.000Z', proration_billing_mode: 'do_not_bill' });
  });

  it('charges a change now or changes nothing, and lowers without billing', async () => {
    const fetch = answer(200, { data: SUB });
    const items = [{ productId: 'pro_b', quantity: 1, unitMinor: 7_500, interval: 'month' as const, description: 'BASIC MONTHLY' }];
    await client.setItems('sub_1', items, true);
    await client.setItems('sub_1', items, false);
    const sent = fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(sent[0]).toMatchObject({ proration_billing_mode: 'prorated_immediately', on_payment_failure: 'prevent_change' });
    expect(sent[1]).toEqual({ items: sent[0].items, proration_billing_mode: 'do_not_bill' });
  });

  it('a change too small to charge is told apart from a refusal, and the minimum is charged on its own', async () => {
    answer(400, { error: { code: 'subscription_update_transaction_balance_less_than_charge_limit' } });
    await expect(client.setItems('sub_1', [], true)).rejects.toBeInstanceOf(BelowMinimumChargeError);
    const fetch = answer(200, { data: SUB });
    fetch.mockClear();
    await client.chargeOnce('sub_1', { productId: 'pro_s', changeId: 'c1', amountMinor: MINIMUM_CHARGE_MINOR });
    const [url, init] = fetch.mock.calls[0]!;
    expect([url, init?.method]).toEqual(['https://sandbox-api.paddle.com/subscriptions/sub_1/charge', 'POST']);
    expect(JSON.parse(String(init?.body))).toMatchObject({
      effective_from: 'immediately',
      on_payment_failure: 'prevent_change',
      items: [{ quantity: 1, price: { product_id: 'pro_s', custom_data: { raseed_change: 'c1' }, unit_price: { amount: '70', currency_code: 'USD' } } }],
    });
  });

  it('a one-off charge is found by its change id only', async () => {
    const charge = (custom_data: unknown) => ({ id: 'txn_1', items: [{ price: { custom_data } }] });
    const fetch = answer(200, { data: [charge(null), charge({ raseed_change: 'c1' })], meta: { pagination: { has_more: false } } });
    expect([await client.chargePaid('sub_1', 'c1'), await client.chargePaid('sub_1', 'c2')]).toEqual([true, false]);
    expect(String(fetch.mock.calls[0]![0])).toContain('subscription_id=sub_1&origin=subscription_charge&status=paid%2Ccompleted');
  });

  it('reads a subscription, and every page of a list', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch');
    const page = (id: string, has_more: boolean) => new Response(JSON.stringify({ data: [{ ...SUB, id }], meta: { pagination: { has_more } } }));
    fetch.mockResolvedValueOnce(page('sub_1', true)).mockResolvedValueOnce(page('sub_2', false));
    const all = await client.liveSubscriptions();
    expect(all.map((s) => s.id)).toEqual(['sub_1', 'sub_2']);
    expect(all[0]).toEqual({ id: 'sub_1', status: 'active', nextBilledAt: new Date(SUB.next_billed_at), cancelScheduled: true, items: [{ productId: 'pro_b', quantity: 1, interval: 'month' }], credits: true });
    expect(String(fetch.mock.calls[1]![0])).toContain('after=sub_1');
  });

  it('a payment list keeps our reference and ignores custom data that is not ours', async () => {
    const row = { id: 'txn_1', subscription_id: null, updated_at: '2027-04-05T00:00:00.123456Z' };
    answer(200, { data: [{ ...row, custom_data: { raseed_reference: 'rsd_1' } }, { ...row, custom_data: 'x' }], meta: { pagination: { has_more: false } } });
    expect((await client.completedSince(new Date())).map((t) => t.reference)).toEqual(['rsd_1', null]);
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
