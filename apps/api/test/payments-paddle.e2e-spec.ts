import request from 'supertest';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DAY_MS, ERROR_CODES } from '@raseed/shared';
import { CHECKOUTS_PER_HOUR } from '../src/billing/paddle-checkout.service';
import { resetEnvCache } from '../src/config/env';
import { createTestApp, resetDb, type TestApp } from './helpers/app';

const PASSWORD = 'correct horse battery';
const T0 = new Date('2027-03-01T08:00:00.000Z');
const SECRET = 'pdl_ntfset_e2e';
const PRODUCTS = {
  BASIC: 'pro_01maf6d7txg6xfrxp2dkva02xw',
  PROFESSIONAL: 'pro_01maf6d8m6h4zmhvwrr924py1w',
  ENTERPRISE: 'pro_01maf6da4m7v6xw2esgnwdm6c1',
  EXTRA_SEAT: 'pro_01maf6day876fxzgdgg4mpbxdt',
  EXTRA_PROJECT: 'pro_01maf6dd71w601qk5gm1fp2fh4',
};
const ENV = {
  PAYMENT_PROVIDER: 'paddle',
  PADDLE_ENV: 'sandbox',
  PADDLE_API_KEY: 'pdl_sdbx_apikey_e2e',
  PADDLE_WEBHOOK_SECRET: SECRET,
  PADDLE_CLIENT_TOKEN: 'test_e2e',
  PADDLE_PRODUCT_IDS: JSON.stringify(PRODUCTS),
};
type Json = Record<string, unknown>;
type Event = { event_id: string; event_type: string; occurred_at: string; data: Json };
const fixture = (name: string) => JSON.parse(readFileSync(join(__dirname, `../src/billing/providers/__fixtures__/paddle-${name}.json`), 'utf8')) as Event;

/** M31 (D-201): a subscription bought, renewed and declined through Paddle. Outbound calls are replaced; none is live. */
describe('payments through Paddle (M31, D-201)', () => {
  let ctx: TestApp;
  let companyId: string;
  let token: string;
  let calls: { method: string; url: string; body: Json }[];
  let nextBilledAt: string;
  let eventNumber = 0;
  const saved = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));

  const http = () => request(ctx.app.getHttpServer());
  const checkout = (body: Json = { planId: 'BASIC', interval: 'MONTHLY' }) => http().post('/billing/paddle/checkout').set('Authorization', `Bearer ${token}`).send(body);
  const subscription = () => ctx.owner.subscription.findFirstOrThrow({ where: { companyId } });
  const transactions = () => ctx.owner.providerTransactionRecord.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } });
  const post = (raw: string, header: string) => http().post('/billing/webhooks/paddle').set('Content-Type', 'application/json').set('Paddle-Signature', header).send(raw);
  const send = (event: Event) => {
    const raw = JSON.stringify(event);
    const ts = Math.floor(ctx.clock.now().getTime() / 1000);
    return post(raw, `ts=${ts};h1=${createHmac('sha256', SECRET).update(`${ts}:${raw}`).digest('hex')}`);
  };
  const event = (name: string, data: Json, over: Partial<Event> = {}): Event => {
    const base = fixture(name);
    return { ...base, event_id: `evt_${++eventNumber}`, occurred_at: ctx.clock.now().toISOString(), ...over, data: { ...base.data, ...data } };
  };
  const reference = () => ((calls[0]!.body.custom_data as Json).raseed_reference as string);
  const item = (productId: string, quantity: number) => ({ quantity, price: { product_id: productId, billing_cycle: { interval: 'month', frequency: 1 } } });
  const paid = (id: string, from: Date, to: Date, data: Json = {}) =>
    event('transaction-completed', {
      id,
      subscription_id: 'sub_1',
      custom_data: { raseed_reference: reference() },
      billing_period: { starts_at: from.toISOString(), ends_at: to.toISOString() },
      billed_at: from.toISOString(),
      payments: [{ status: 'captured', captured_at: from.toISOString() }],
      items: [item(PRODUCTS.BASIC, 1)],
      ...data,
    });
  const month = (n: number) => new Date(Date.UTC(2027, 2 + n, 1, 8));

  beforeAll(async () => {
    Object.assign(process.env, ENV);
    resetEnvCache();
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.close();
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    resetEnvCache();
  });

  beforeEach(async () => {
    await resetDb(ctx);
    ctx.clock.set(T0);
    const email = 'founder@paddle.test';
    const signup = await http().post('/auth/signup').send({ companyName: 'Paddle Co', name: 'Founder', email, password: PASSWORD, locale: 'en' }).expect(201);
    companyId = signup.body.company.id;
    token = (await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: 'device-paddle' }).expect(200)).body.accessToken;
    calls = [];
    nextBilledAt = month(1).toISOString();
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const method = init?.method ?? 'GET';
      calls.push({ method, url: String(input), body: init?.body ? (JSON.parse(String(init.body)) as Json) : {} });
      const data = String(input).endsWith('/transactions') ? { id: `txn_${calls.length}` } : { status: 'active', next_billed_at: nextBilledAt };
      return new Response(JSON.stringify({ data }), { status: 200 });
    });
  });
  afterEach(() => jest.restoreAllMocks());

  /** Ends the trial, so a period is exactly what Paddle billed. */
  const endTrial = () => ctx.owner.subscription.updateMany({ where: { companyId }, data: { trialEndsAt: T0 } });

  it('the checkout page reads the public settings without a session, and no secret', async () => {
    expect((await http().get('/billing/paddle/config').expect(200)).body).toEqual({ environment: 'sandbox', clientToken: 'test_e2e' });
  });

  it('a checkout records itself, sends the buyer to /pay, and grants nothing', async () => {
    const res = await checkout().expect(200);
    expect(res.body).toEqual({ url: `${process.env.PUBLIC_WEB_URL!.replace(/\/+$/, '')}/pay?_ptxn=txn_1` });
    expect(await transactions()).toEqual([expect.objectContaining({ status: 'OPEN', transactionId: 'txn_1', reference: reference(), totalMinor: null })]);
    expect((await subscription()).status).toBe('TRIALING');
  });

  it('the first payment activates the plan bought and keeps the unused trial days, at Paddle too, once', async () => {
    const trialEndsAt = (await subscription()).trialEndsAt!;
    await checkout().expect(200);
    const event = paid('txn_1', T0, month(1), { items: [item(PRODUCTS.PROFESSIONAL, 1), item(PRODUCTS.EXTRA_PROJECT, 2)] });
    await send(event).expect(200);
    const until = new Date(month(1).getTime() + trialEndsAt.getTime() - T0.getTime());
    expect(await subscription()).toMatchObject({ status: 'ACTIVE', planId: 'PROFESSIONAL', interval: 'MONTHLY', extraProjects: 2, periodStartsAt: T0, periodEndsAt: until });
    expect(await transactions()).toEqual([expect.objectContaining({ status: 'COMPLETED', currency: 'USD', netMinor: 10_500, taxMinor: 1_680, totalMinor: 12_180 })]);
    expect(calls.filter((c) => c.method === 'PATCH').map((c) => c.body.next_billed_at)).toEqual([until.toISOString()]);

    // Sent again, after Paddle has moved: nothing changes and nothing more is asked of Paddle.
    nextBilledAt = until.toISOString();
    await send(event).expect(200);
    expect(await transactions()).toHaveLength(1);
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1);
  });

  it('when Paddle cannot be reached to keep the trial days, access stands and the next delivery finishes it', async () => {
    await checkout().expect(200);
    const event = paid('txn_1', T0, month(1));
    jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('fetch failed'));
    await send(event).expect(503);
    expect((await subscription()).status).toBe('ACTIVE');
    await send(event).expect(200);
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1);
  });

  it('a payment is matched by our reference when the checkout never stored the transaction id', async () => {
    await endTrial();
    await checkout().expect(200);
    await ctx.owner.providerTransactionRecord.updateMany({ where: { companyId }, data: { transactionId: null } });
    await send(paid('txn_1', T0, month(1))).expect(200);
    expect(await transactions()).toEqual([expect.objectContaining({ status: 'COMPLETED', transactionId: 'txn_1' })]);
    expect((await subscription()).status).toBe('ACTIVE');
  });

  it('a renewal moves the period; an older one arriving late is recorded and changes nothing', async () => {
    await endTrial();
    await checkout().expect(200);
    await send(paid('txn_1', T0, month(1))).expect(200);
    ctx.clock.set(new Date(month(2).getTime() + 1_000));
    const renewal = { origin: 'subscription_recurring' };
    await send(paid('txn_3', month(2), month(3), renewal)).expect(200);
    await send(paid('txn_2', month(1), month(2), renewal)).expect(200);
    expect(await subscription()).toMatchObject({ status: 'ACTIVE', periodEndsAt: month(3) });
    expect((await transactions()).map((t) => t.status)).toEqual(['COMPLETED', 'COMPLETED', 'COMPLETED']);
  });

  it('two renewals delivered together leave the later period', async () => {
    await endTrial();
    await checkout().expect(200);
    await send(paid('txn_1', T0, month(1))).expect(200);
    ctx.clock.set(new Date(month(2).getTime() + 1_000));
    const renewal = { origin: 'subscription_recurring' };
    await Promise.all([send(paid('txn_3', month(2), month(3), renewal)).expect(200), send(paid('txn_2', month(1), month(2), renewal)).expect(200)]);
    expect((await subscription()).periodEndsAt).toEqual(month(3));
  });

  it('a refund that arrives before its payment is asked for again', async () => {
    await endTrial();
    await checkout().expect(200);
    await send(event('subscription-past-due', { id: 'sub_1', status: 'active', custom_data: { raseed_reference: reference() } })).expect(200);
    const refund = event('adjustment-created', { transaction_id: 'txn_9', subscription_id: 'sub_1' });
    await send(refund).expect(503);
    await send(paid('txn_9', T0, month(1))).expect(200);
    await send(refund).expect(200);
    expect(await ctx.owner.providerAdjustment.count({ where: { companyId } })).toBe(1);
  });

  it('a declined renewal gives no free month, whatever dates Paddle reports; paying later restores access', async () => {
    await endTrial();
    await checkout().expect(200);
    await send(paid('txn_1', T0, month(1))).expect(200);
    ctx.clock.set(new Date(month(1).getTime() + 1_000));
    const state = { id: 'sub_1', custom_data: { raseed_reference: reference() }, current_billing_period: { starts_at: month(1).toISOString(), ends_at: month(2).toISOString() } };
    await send(event('subscription-past-due', { ...state, status: 'active' }, { event_type: 'subscription.updated' })).expect(200);
    await send(event('subscription-past-due', state)).expect(200);
    expect((await subscription()).periodEndsAt).toEqual(month(1));
    const me = () => http().get('/me').set('Authorization', `Bearer ${token}`).expect(200);
    expect((await me()).body.company.subscription.status).toBe('GRACE');
    ctx.clock.set(new Date(month(1).getTime() + 5 * DAY_MS));
    await send(paid('txn_2', month(1), month(2), { origin: 'subscription_recurring' })).expect(200);
    expect(await subscription()).toMatchObject({ status: 'ACTIVE', periodEndsAt: month(2) });
  });

  it('a subscription our server did not open gives no access, at its first payment or its renewals', async () => {
    await checkout().expect(200);
    await ctx.owner.providerTransactionRecord.updateMany({ where: { companyId }, data: { transactionId: null } });
    await send(paid('txn_web', T0, month(1), { origin: 'web' })).expect(200);
    await send(paid('txn_next', month(1), month(2), { origin: 'subscription_recurring' })).expect(200);
    expect((await subscription()).status).toBe('TRIALING');
    expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'PAYMENT_UNAPPLIED' } })).toBe(2);
  });

  it('a company can open only so many checkouts an hour', async () => {
    for (let i = 0; i < CHECKOUTS_PER_HOUR; i++) await checkout().expect(200);
    expect((await checkout().expect(429)).body.code).toBe(ERROR_CODES.RATE_LIMITED);
    expect(calls).toHaveLength(CHECKOUTS_PER_HOUR);
  });

  it('a subscription keeps its newest state when events arrive out of order', async () => {
    await checkout().expect(200);
    const at = (s: number) => ({ occurred_at: new Date(T0.getTime() + s * 1_000).toISOString() });
    const data = { id: 'sub_1', custom_data: { raseed_reference: reference() } };
    await send(event('subscription-past-due', { ...data, status: 'canceled', canceled_at: T0.toISOString() }, at(5))).expect(200);
    await send(event('subscription-past-due', data, at(1))).expect(200);
    expect(await ctx.owner.providerSubscription.findMany({ where: { companyId } })).toEqual([expect.objectContaining({ status: 'canceled' })]);
  });

  it('a company with a live subscription, or paid time, cannot start another', async () => {
    await endTrial();
    await checkout().expect(200);
    await send(event('subscription-past-due', { id: 'sub_1', status: 'active', custom_data: { raseed_reference: reference() } })).expect(200);
    const refused = await checkout().expect(409);
    expect(refused.body).toMatchObject({ code: ERROR_CODES.BILLING_ACTION_UNAVAILABLE, details: { reason: 'ALREADY_SUBSCRIBED' } });
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('a refund is recorded against its payment and leaves access alone', async () => {
    await endTrial();
    await checkout().expect(200);
    await send(paid('txn_1', T0, month(1))).expect(200);
    await send(event('adjustment-created', { transaction_id: 'txn_1', subscription_id: 'sub_1' })).expect(200);
    ctx.clock.set(new Date(T0.getTime() + 60_000));
    await send(event('adjustment-created', { transaction_id: 'txn_1', subscription_id: 'sub_1', status: 'approved' })).expect(200);
    expect(await ctx.owner.providerAdjustment.findMany({ where: { companyId } })).toEqual([expect.objectContaining({ status: 'approved', totalMinor: 12_180 })]);
    expect((await subscription()).status).toBe('ACTIVE');
  });

  it('a payment for something that is not a plan is recorded and grants nothing', async () => {
    await checkout().expect(200);
    await send(paid('txn_1', T0, month(1), { items: [item(PRODUCTS.EXTRA_SEAT, 1)] })).expect(200);
    expect((await subscription()).status).toBe('TRIALING');
    expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'PAYMENT_UNAPPLIED' } })).toBe(1);
  });

  it('refuses a bad signature and records nothing; an event of an unknown company is UNMATCHED', async () => {
    await checkout().expect(200);
    await post(JSON.stringify(paid('txn_1', T0, month(1))), `ts=${Math.floor(T0.getTime() / 1000)};h1=${'0'.repeat(64)}`).expect(401);
    expect(await ctx.owner.paymentEvent.count()).toBe(0);
    await send(paid('txn_other', T0, month(1), { subscription_id: 'sub_other', custom_data: null })).expect(200);
    expect(await ctx.owner.paymentEvent.findMany()).toEqual([expect.objectContaining({ provider: 'paddle', outcome: 'UNMATCHED' })]);
  });
});
