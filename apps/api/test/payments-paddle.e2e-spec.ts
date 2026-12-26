import request from 'supertest';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DAY_MS, ERROR_CODES, addInterval } from '@raseed/shared';
import { CHECKOUTS_PER_HOUR } from '../src/billing/paddle-checkout.service';
import { PaddleClient } from '../src/billing/providers/paddle.client';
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
  /** What Paddle holds: the fake keeps the subscription's items and cancel, as the real one does. */
  let held: { items: { quantity: number; previously_billed_at?: null; price: { product_id: string; billing_cycle: { interval: string } } }[]; cancel: boolean; status: string };
  /** The change ids whose minimum charge Paddle took. */
  let minimumCharges: string[];
  let answer: ((method: string, url: string) => Response | null) | null;
  let eventNumber = 0;
  const saved = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));

  const http = () => request(ctx.app.getHttpServer());
  const checkout = (body: Json = { planId: 'BASIC', interval: 'MONTHLY' }) => http().post('/billing/paddle/checkout').set('Authorization', `Bearer ${token}`).send(body);
  const email = 'founder@paddle.test';
  const logIn = async () => {
    token = (await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: 'device-paddle' }).expect(200)).body.accessToken;
  };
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
  const item = (productId: string, quantity: number, interval = 'month') => ({ quantity, price: { product_id: productId, billing_cycle: { interval, frequency: 1 } } });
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
  const paidBy = (status: string, last4: string) => ({ status, method_details: { type: 'card', card: { type: 'visa', last4, expiry_month: 1, expiry_year: 2030, cardholder_name: 'A Name' } } });
  const changeIdOf = (body: Json) => (body.items as { price: { custom_data: { raseed_change: string } } }[])[0]!.price.custom_data.raseed_change;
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
    const signup = await http().post('/auth/signup').send({ companyName: 'Paddle Co', name: 'Founder', email, password: PASSWORD, locale: 'en' }).expect(201);
    companyId = signup.body.company.id;
    await logIn();
    calls = [];
    nextBilledAt = month(1).toISOString();
    held = { items: [item(PRODUCTS.BASIC, 1)], cancel: false, status: 'active' };
    answer = null;
    minimumCharges = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const method = init?.method ?? 'GET';
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as Json) : {};
      calls.push({ method, url, body });
      const special = answer?.(method, url);
      if (special) return special;
      if (url.endsWith('/charge')) minimumCharges.push(changeIdOf(body));
      if (url.includes('/transactions?')) {
        const rows = minimumCharges.map((id) => ({ id: `txn_${id}`, items: [{ price: { custom_data: { raseed_change: id } } }] }));
        return new Response(JSON.stringify({ data: rows, meta: { pagination: { has_more: false } } }));
      }
      if (method === 'PATCH' && body.items && !url.endsWith('/preview')) {
        const items = body.items as typeof held.items;
        const interval = items[0]!.price.billing_cycle.interval;
        // As Paddle: another interval starts a period now.
        if (interval !== held.items[0]!.price.billing_cycle.interval) nextBilledAt = addInterval(ctx.clock.now(), interval === 'year' ? 'ANNUAL' : 'MONTHLY').toISOString();
        held = { ...held, items };
      }
      if (body.next_billed_at) nextBilledAt = body.next_billed_at as string;
      if (url.endsWith('/cancel')) held = body.effective_from === 'immediately' ? { ...held, status: 'canceled' } : { ...held, cancel: true };
      if (body.scheduled_change === null) held = { ...held, cancel: false };
      const data = url.endsWith('/transactions')
        ? { id: `txn_${calls.length}` }
        : { id: 'sub_1', status: held.status, next_billed_at: nextBilledAt, scheduled_change: held.cancel ? { action: 'cancel' } : null, items: held.items };
      return new Response(JSON.stringify({ data }), { status: 200 });
    });
  });
  afterEach(() => jest.restoreAllMocks());

  /** Ends the trial, so a period is exactly what Paddle billed. */
  const endTrial = () => ctx.owner.subscription.updateMany({ where: { companyId }, data: { trialEndsAt: T0 } });

  it('the checkout page reads the public settings without a session, and no secret', async () => {
    expect((await http().get('/billing/paddle/config').expect(200)).body).toEqual({ environment: 'sandbox', clientToken: 'test_e2e', returnUrl: `${process.env.PUBLIC_WEB_URL!.replace(/\/+$/, '')}/settings/billing` });
  });

  it('a checkout records itself, sends the buyer to /pay, and grants nothing', async () => {
    const res = await checkout().expect(200);
    expect(res.body).toEqual({ url: `${process.env.PUBLIC_WEB_URL!.replace(/\/+$/, '')}/pay?_ptxn=txn_1&lang=en` });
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

  it('seats added free in the trial after the checkout was priced are not kept by its payment (D-233)', async () => {
    const [busy, quiet] = await Promise.all(['Busy', 'Quiet'].map((name) => ctx.owner.project.create({ data: { companyId, name } })));
    await ctx.owner.user.createMany({
      data: Array.from({ length: 4 }, (_, i) => ({ companyId, homeProjectId: busy!.id, role: 'STOREKEEPER' as const, name: `Seat ${i}`, email: `seat-${i}@paddle-trial.test`, passwordHash: 'x' })),
    });
    const set = (projectId: string, extraSeats: number) => http().put('/billing/extra-seats').set('Authorization', `Bearer ${token}`).send({ projectId, extraSeats }).expect(200);
    await set(busy!.id, 1);
    await checkout().expect(200);
    await set(quiet!.id, 20);
    await send(paid('txn_1', T0, month(1), { items: [item(PRODUCTS.BASIC, 1), item(PRODUCTS.EXTRA_SEAT, 1)] })).expect(200);
    const seats = async (id: string) => (await ctx.owner.project.findUniqueOrThrow({ where: { id } })).extraSeats;
    expect((await subscription()).status).toBe('ACTIVE');
    // The seat in use was paid for and stays; the free ones go.
    expect([await seats(busy!.id), await seats(quiet!.id)]).toEqual([1, 0]);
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

  describe('after the first payment (D-203)', () => {
    const as = (req: request.Test) => req.set('Authorization', `Bearer ${token}`);
    /** The founder's first project becomes their home project, which ends the token they had. */
    const addProject = async (name: string): Promise<string> => {
      const { id } = (await as(http().post('/projects')).send({ name }).expect(201)).body as { id: string };
      await logIn();
      return id;
    };
    const change = (body: Json) => as(http().post('/billing/paddle/change')).send(body);
    const stored = () => ctx.owner.providerSubscription.findFirstOrThrow({ where: { companyId } });
    const updated = (data: Json = {}) =>
      event('subscription-past-due', { id: 'sub_1', status: held.status, custom_data: { raseed_reference: reference() }, items: held.items, scheduled_change: null, next_billed_at: nextBilledAt, ...data }, { event_type: 'subscription.updated' });
    const next = async () => (await as(http().get('/billing/summary')).expect(200)).body.paddle.subscription.next;
    const patches = () => calls.filter((c) => c.method === 'PATCH');
    const audits = (action: string) => ctx.owner.auditLog.count({ where: { companyId, action } });
    const down = () => new Response('{}', { status: 500 });
    const later = (ms: number) => ctx.clock.set(new Date(ctx.clock.now().getTime() + ms));

    beforeEach(async () => {
      await endTrial();
      await checkout().expect(200);
      await send(paid('txn_1', T0, month(1))).expect(200);
      await send(updated()).expect(200);
      later(1_000);
    });

    it('an upgrade is charged first, then applied once, whether or not the webhook comes as well', async () => {
      await change({ kind: 'PLAN', planId: 'PROFESSIONAL' }).expect(200);
      expect(patches().at(-1)!.body).toMatchObject({ proration_billing_mode: 'prorated_immediately', on_payment_failure: 'prevent_change' });
      expect(await subscription()).toMatchObject({ planId: 'PROFESSIONAL', periodEndsAt: month(1) });
      expect(await stored()).toMatchObject({ pendingChange: null, pendingAt: null });
      await send(updated()).expect(200);
      expect(await audits('SUBSCRIPTION_PLAN_CHANGED')).toBe(1);
      // Its payment is recorded and moves no period.
      await send(paid('txn_up', T0, month(1), { origin: 'subscription_update', items: [item(PRODUCTS.PROFESSIONAL, 1), item(PRODUCTS.BASIC, -1)] })).expect(200);
      expect(await transactions()).toHaveLength(2);
      expect(await audits('PAYMENT_UNAPPLIED')).toBe(0);
      expect((await subscription()).periodEndsAt).toEqual(month(1));
    });

    it('a declined card changes nothing, here or there, and the buyer may try again', async () => {
      answer = (method) => (method === 'PATCH' ? new Response(JSON.stringify({ error: { code: 'subscription_payment_declined' } }), { status: 400 }) : null);
      expect((await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(422)).body.code).toBe(ERROR_CODES.PAYMENT_REQUEST_DECLINED);
      expect((await subscription()).extraProjects).toBe(0);
      expect((await stored()).pendingChange).toBeNull();
      answer = null;
      await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(200);
      expect((await subscription()).extraProjects).toBe(1);
    });

    it('a charge whose answer was lost is finished by the webhook, once', async () => {
      answer = (method) => {
        if (method !== 'PATCH') return null;
        held = { ...held, items: calls.at(-1)!.body.items as typeof held.items };
        return down();
      };
      await change({ kind: 'EXTRA_PROJECTS', qty: 2 }).expect(503);
      expect((await subscription()).extraProjects).toBe(0);
      later(1_000);
      await send(updated()).expect(200);
      expect((await subscription()).extraProjects).toBe(2);
      later(1_000);
      await send(updated()).expect(200);
      expect((await subscription()).extraProjects).toBe(2);
      expect(await audits('EXTRA_PROJECTS_PURCHASED')).toBe(1);
    });

    it('a change that never reached Paddle holds the next one back for two minutes, then is forgotten', async () => {
      answer = (method) => (method === 'PATCH' ? down() : null);
      await change({ kind: 'EXTRA_PROJECTS', qty: 2 }).expect(503);
      answer = null;
      expect((await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(409)).body.details.reason).toBe('CHANGE_IN_PROGRESS');
      later(121_000);
      await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(200);
      expect((await subscription()).extraProjects).toBe(1);
    });

    /** Paddle refuses to prorate less than it can take from a card. */
    const tooLittle = (method: string, url: string) =>
      method === 'PATCH' && (calls.at(-1)!.body.proration_billing_mode === 'prorated_immediately')
        ? new Response(JSON.stringify({ error: { code: 'subscription_update_transaction_balance_less_than_charge_limit' } }), { status: 400 })
        : url.endsWith('/preview')
          ? new Response(JSON.stringify({ data: previewed(url.endsWith('/charge/preview')) }))
          : null;
    const totals = (subtotal: string, tax: string, total: string) => ({ details: { totals: { subtotal, tax, total } } });
    const previewed = (charge: boolean) => ({
      currency_code: 'USD',
      next_billed_at: nextBilledAt,
      immediate_transaction: charge ? totals('70', '11', '81') : null,
      next_transaction: charge ? totals('7500', '1200', '8700') : totals('11500', '1840', '13340'),
    });
    const minimumPayment = (changeId: string) =>
      paid('txn_min', T0, month(1), {
        origin: 'subscription_charge',
        items: [{ quantity: 1, price: { product_id: PRODUCTS.EXTRA_PROJECT, billing_cycle: null, custom_data: { raseed_change: changeId } } }],
      });

    it('a change that costs less than a card can be charged takes the smallest charge, shown first, never nothing', async () => {
      answer = tooLittle;
      const shown = (await as(http().post('/billing/paddle/change/preview')).send({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(200)).body;
      expect(shown).toMatchObject({ atMinimum: true, netMinor: 70, taxMinor: 11, totalMinor: 81, nextTotalMinor: 13_340 });
      expect(minimumCharges).toHaveLength(0);
      await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(200);
      expect(minimumCharges).toHaveLength(1);
      expect(patches().at(-1)!.body).toMatchObject({ proration_billing_mode: 'do_not_bill', items: [{ price: { product_id: PRODUCTS.BASIC } }, { quantity: 1, price: { product_id: PRODUCTS.EXTRA_PROJECT } }] });
      expect((await subscription()).extraProjects).toBe(1);
      // Its payment is recorded, applies nothing twice and moves no period.
      await send(minimumPayment(minimumCharges[0]!)).expect(200);
      expect(await subscription()).toMatchObject({ extraProjects: 1, periodEndsAt: month(1) });
      expect(await transactions()).toHaveLength(2);
      expect(await audits('PAYMENT_UNAPPLIED')).toBe(0);
    });

    it('a declined smallest charge gives nothing', async () => {
      answer = (method, url) => (url.endsWith('/charge') ? new Response(JSON.stringify({ error: { code: 'subscription_payment_declined' } }), { status: 400 }) : tooLittle(method, url));
      expect((await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(422)).body.code).toBe(ERROR_CODES.PAYMENT_REQUEST_DECLINED);
      expect((await subscription()).extraProjects).toBe(0);
      expect((await stored()).pendingChange).toBeNull();
    });

    it('a smallest charge whose answer was lost is finished by its payment, once', async () => {
      answer = (method, url) => {
        if (!url.endsWith('/charge')) return tooLittle(method, url);
        minimumCharges.push(changeIdOf(calls.at(-1)!.body));
        return down();
      };
      await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(503);
      answer = null;
      const payment = minimumPayment(minimumCharges[0]!);
      // While the request could still be running the event is asked for again.
      await send(payment).expect(409);
      expect((await subscription()).extraProjects).toBe(0);
      later(121_000);
      await send(payment).expect(200);
      await send(payment).expect(200);
      expect((await subscription()).extraProjects).toBe(1);
      expect(await audits('EXTRA_PROJECTS_PURCHASED')).toBe(1);
      expect(held.items).toHaveLength(2);
    });

    it('a lost smallest charge is found by the next change too', async () => {
      answer = (method, url) => {
        if (!url.endsWith('/charge')) return tooLittle(method, url);
        minimumCharges.push(changeIdOf(calls.at(-1)!.body));
        return down();
      };
      await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(503);
      answer = null;
      later(121_000);
      await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(200);
      expect((await subscription()).extraProjects).toBe(2);
    });

    it('paid items Paddle refuses are kept and tried again; once the paid period is over nothing is given', async () => {
      const refuseItems = (method: string, url: string) =>
        method === 'PATCH' && !url.endsWith('/preview') && calls.at(-1)!.body.proration_billing_mode === 'do_not_bill'
          ? new Response(JSON.stringify({ error: { code: 'subscription_locked_renewal' } }), { status: 400 })
          : tooLittle(method, url);
      answer = refuseItems;
      await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(503);
      expect((await stored()).pendingChange).not.toBeNull();
      answer = null;
      nextBilledAt = month(2).toISOString();
      later(121_000);
      await send(minimumPayment(minimumCharges[0]!)).expect(200);
      expect((await subscription()).extraProjects).toBe(0);
      expect((await stored()).pendingChange).toBeNull();
      expect(held.items).toHaveLength(1);
    });

    it('an amount confirmed after the renewal it counted to is refused, and nothing is charged', async () => {
      const before = patches().length;
      const refused = await change({ kind: 'EXTRA_PROJECTS', qty: 1, nextBilledAt: T0.toISOString() }).expect(409);
      expect(refused.body.details.reason).toBe('PREVIEW_OUTDATED');
      expect(patches()).toHaveLength(before);
      await change({ kind: 'EXTRA_PROJECTS', qty: 1, nextBilledAt }).expect(200);
    });

    it('just before a renewal a change says why it must wait', async () => {
      ctx.clock.set(new Date(month(1).getTime() - 20 * 60_000));
      expect((await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(409)).body.details.reason).toBe('RENEWAL_DUE');
    });

    it('two changes at once charge once', async () => {
      const statuses = await Promise.all([change({ kind: 'EXTRA_PROJECTS', qty: 1 }), change({ kind: 'EXTRA_PROJECTS', qty: 1 })].map(async (r) => (await r).status));
      const applied = statuses.filter((s) => s === 200).length;
      expect(statuses.every((s) => s === 200 || s === 409)).toBe(true);
      expect(patches()).toHaveLength(applied);
      expect((await subscription()).extraProjects).toBe(applied);
    });

    it('a smaller plan waits for the next payment: what is paid for is kept, nothing is charged, and growing past it is refused', async () => {
      await change({ kind: 'PLAN', planId: 'PROFESSIONAL' }).expect(200);
      // The old route would take the plan away at once.
      expect((await as(http().post('/billing/plan')).send({ planId: 'BASIC' }).expect(409)).body.details.reason).toBe('AT_RENEWAL');
      await change({ kind: 'PLAN', planId: 'BASIC' }).expect(200);
      expect((await change({ kind: 'PLAN', planId: 'BASIC' }).expect(409)).body.details.reason).toBe('NO_CHANGE');
      expect((await subscription()).planId).toBe('PROFESSIONAL');
      expect(patches().at(-1)!.body).toMatchObject({ proration_billing_mode: 'do_not_bill', items: [{ price: { product_id: PRODUCTS.BASIC } }] });
      expect(await next()).toMatchObject({ planId: 'BASIC', interval: 'MONTHLY', seats: [] });
      await addProject('One');
      expect((await as(http().post('/projects')).send({ name: 'Two' }).expect(409)).body).toMatchObject({ code: ERROR_CODES.NEXT_PAYMENT_LIMIT, details: { used: 1, max: 1 } });
      ctx.clock.set(month(1));
      await send(paid('txn_2', month(1), month(2), { origin: 'subscription_recurring', items: held.items })).expect(200);
      expect(await subscription()).toMatchObject({ planId: 'BASIC', periodEndsAt: month(2) });
      expect(await stored()).toMatchObject({ nextInterval: null, nextChanges: null });
      expect(await next()).toBeNull();
    });

    it('a smaller plan the company does not fit is refused, and asks Paddle for nothing', async () => {
      await change({ kind: 'PLAN', planId: 'PROFESSIONAL' }).expect(200);
      for (const name of ['One', 'Two']) await addProject(name);
      const before = patches().length;
      expect((await change({ kind: 'PLAN', planId: 'BASIC' }).expect(409)).body.code).toBe(ERROR_CODES.PLAN_DOWNGRADE_BLOCKED);
      expect(patches()).toHaveLength(before);
    });

    it('extra projects or seats in use are refused as in use, not as a smaller plan (D-233)', async () => {
      await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(200);
      const site = await addProject('One');
      await addProject('Two');
      expect((await change({ kind: 'FEWER_PROJECTS', qty: 1 }).expect(409)).body).toMatchObject({ code: ERROR_CODES.EXTRA_PROJECTS_IN_USE, details: { active: 2, max: 1 } });
      await change({ kind: 'EXTRA_SEATS', projectId: site, qty: 1 }).expect(200);
      const seated = await ctx.owner.user.count({ where: { homeProjectId: site, active: true } });
      await ctx.owner.user.createMany({
        data: Array.from({ length: 4 - seated }, (_, i) => ({ companyId, homeProjectId: site, role: 'STOREKEEPER' as const, name: `Seat ${i}`, email: `seat-${i}@paddle-in-use.test`, passwordHash: 'x' })),
      });
      const before = patches().length;
      expect((await change({ kind: 'FEWER_SEATS', projectId: site, qty: 1 }).expect(409)).body).toMatchObject({ code: ERROR_CODES.EXTRA_SEATS_IN_USE, details: { projectId: site, used: 4, total: 3 } });
      expect(patches()).toHaveLength(before);
    });

    describe('now, or with the next payment (D-229)', () => {
      const charges = () => calls.filter((c) => c.url.endsWith('/charge'));
      const renew = (n: number, items = held.items) => {
        ctx.clock.set(month(n));
        return send(paid(`txn_r${n}`, month(n), month(n + 1), { origin: 'subscription_recurring', items })).expect(200);
      };

      it('a larger plan with the next payment: nothing today, then it is there', async () => {
        await change({ kind: 'PLAN', planId: 'PROFESSIONAL', when: 'RENEWAL' }).expect(200);
        expect((await subscription()).planId).toBe('BASIC');
        expect(charges()).toHaveLength(0);
        expect(patches().at(-1)!.body.proration_billing_mode).toBe('do_not_bill');
        // Paddle's event says nothing new.
        later(1_000);
        await send(updated()).expect(200);
        expect((await subscription()).planId).toBe('BASIC');
        await renew(1);
        expect(await subscription()).toMatchObject({ planId: 'PROFESSIONAL', periodEndsAt: month(2) });
      });

      it('an unpaid next payment gives nothing of what waits for it', async () => {
        await change({ kind: 'PLAN', planId: 'PROFESSIONAL', when: 'RENEWAL' }).expect(200);
        ctx.clock.set(month(1));
        held = { ...held, status: 'past_due' };
        await send(updated()).expect(200);
        expect(await subscription()).toMatchObject({ planId: 'BASIC' });
        expect((await stored()).nextChanges).toEqual({ planId: 'PROFESSIONAL' });
      });

      it('asked for later, then wanted now: it is paid for, and only its payment gives it', async () => {
        await change({ kind: 'PLAN', planId: 'PROFESSIONAL', when: 'RENEWAL' }).expect(200);
        ctx.clock.set(new Date((T0.getTime() + month(1).getTime()) / 2));
        // Paddle already has these items, so its event must not pass for a payment.
        answer = (_method, url) => (url.endsWith('/charge') ? down() : null);
        await change({ kind: 'PLAN', planId: 'PROFESSIONAL', when: 'NOW' }).expect(503);
        answer = null;
        await send(updated()).expect(200);
        expect((await subscription()).planId).toBe('BASIC');
        later(121_000);
        await change({ kind: 'PLAN', planId: 'PROFESSIONAL', when: 'NOW' }).expect(200);
        expect((await subscription()).planId).toBe('PROFESSIONAL');
        const amount = Number(((charges().at(-1)!.body.items as Json[])[0]!.price as { unit_price: { amount: string } }).unit_price.amount);
        expect(amount).toBeGreaterThan(3_200);
        expect(amount).toBeLessThanOrEqual(3_250);
        expect(await next()).toBeNull();
      });

      it('seats: more and fewer wait by project, and are set by the payment', async () => {
        const id = await addProject('Site');
        const seats = async () => (await ctx.owner.project.findUniqueOrThrow({ where: { id } })).extraSeats;
        await change({ kind: 'EXTRA_SEATS', projectId: id, qty: 2 }).expect(200);
        expect(await seats()).toBe(2);
        await as(http().patch(`/projects/${id}`)).send({ extraSeats: 0 }).expect(409);
        await change({ kind: 'FEWER_SEATS', projectId: id, qty: 1 }).expect(200);
        expect(await seats()).toBe(2);
        expect(await next()).toMatchObject({ extraSeats: 1, seats: [{ projectId: id, name: 'Site', extraSeats: 1 }] });
        expect((await change({ kind: 'FEWER_SEATS', projectId: id, qty: 2 }).expect(409)).body.details.reason).toBe('NO_CHANGE');
        await renew(1);
        expect(await seats()).toBe(1);
        expect(await audits('PAYMENT_UNAPPLIED')).toBe(0);
      });

      it('undo takes all of it back; buying now keeps what waits', async () => {
        await change({ kind: 'PLAN', planId: 'PROFESSIONAL', when: 'RENEWAL' }).expect(200);
        await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(200);
        expect(await subscription()).toMatchObject({ planId: 'BASIC', extraProjects: 1 });
        expect(await next()).toMatchObject({ planId: 'PROFESSIONAL', extraProjects: 1 });
        expect(held.items.map((i) => i.price.product_id)).toEqual([PRODUCTS.PROFESSIONAL, PRODUCTS.EXTRA_PROJECT]);
        await change({ kind: 'KEEP' }).expect(200);
        expect(await next()).toBeNull();
        expect(held.items.map((i) => i.price.product_id)).toEqual([PRODUCTS.BASIC, PRODUCTS.EXTRA_PROJECT]);
      });

      it('a larger plan that includes the extra projects: charged for the plan now, the extras end with the next payment (D-231)', async () => {
        await change({ kind: 'EXTRA_PROJECTS', qty: 2 }).expect(200);
        ctx.clock.set(new Date((T0.getTime() + month(1).getTime()) / 2));
        await change({ kind: 'PLAN', planId: 'PROFESSIONAL', extraProjects: 0, when: 'NOW' }).expect(200);
        expect(await subscription()).toMatchObject({ planId: 'PROFESSIONAL', extraProjects: 2 });
        expect(await next()).toMatchObject({ planId: 'PROFESSIONAL', extraProjects: 0 });
        expect(held.items.map((i) => i.price.product_id)).toEqual([PRODUCTS.PROFESSIONAL]);
        // Half a month of the difference between the plans: nothing is taken off for the extras.
        const amount = Number(((charges().at(-1)!.body.items as Json[])[0]!.price as { unit_price: { amount: string } }).unit_price.amount);
        expect(amount).toBeGreaterThan(3_200);
        expect(amount).toBeLessThanOrEqual(3_250);
        await renew(1);
        expect(await subscription()).toMatchObject({ planId: 'PROFESSIONAL', extraProjects: 0 });
      });

      it('turning back while a larger plan waits brings the extra projects back; more cannot be asked for this way', async () => {
        await change({ kind: 'EXTRA_PROJECTS', qty: 2 }).expect(200);
        await change({ kind: 'PLAN', planId: 'PROFESSIONAL', extraProjects: 0, when: 'RENEWAL' }).expect(200);
        expect(held.items.map((i) => i.price.product_id)).toEqual([PRODUCTS.PROFESSIONAL]);
        await change({ kind: 'PLAN', planId: 'BASIC', extraProjects: 9 }).expect(200);
        expect(await next()).toBeNull();
        expect(held.items).toMatchObject([{ price: { product_id: PRODUCTS.BASIC } }, { price: { product_id: PRODUCTS.EXTRA_PROJECT }, quantity: 2 }]);
      });

      const cancel = async () => {
        await as(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
        later(1_000);
        await send(updated({ scheduled_change: { action: 'cancel', effective_at: nextBilledAt }, next_billed_at: null })).expect(200);
      };

      it('a smaller plan that waits keeps its limits while a cancel is scheduled: undoing the cancel brings it back', async () => {
        await change({ kind: 'PLAN', planId: 'PROFESSIONAL' }).expect(200);
        await addProject('One');
        await change({ kind: 'PLAN', planId: 'BASIC' }).expect(200);
        await cancel();
        expect((await as(http().post('/projects')).send({ name: 'Two' }).expect(409)).body.code).toBe(ERROR_CODES.NEXT_PAYMENT_LIMIT);
        expect((await as(http().post('/billing/plan')).send({ planId: 'BASIC' }).expect(409)).body.details.reason).toBe('AT_RENEWAL');
        await as(http().post('/billing/cancel/undo')).send({}).expect(200);
        expect(await next()).toMatchObject({ planId: 'BASIC' });
      });

      it('lowered at once while a cancel is scheduled: undoing the cancel does not charge for what was given back', async () => {
        await change({ kind: 'EXTRA_PROJECTS', qty: 3 }).expect(200);
        await change({ kind: 'FEWER_PROJECTS', qty: 1 }).expect(200);
        await cancel();
        await as(http().put('/billing/extra-projects')).send({ extraProjects: 0 }).expect(200);
        expect((await stored()).nextChanges).toBeNull();
        await as(http().post('/billing/cancel/undo')).send({}).expect(200);
        expect(held.items.map((i) => i.price.product_id)).toEqual([PRODUCTS.BASIC]);
        expect(await next()).toBeNull();
      });

      it('a smaller plan whose answer was lost already keeps its limits', async () => {
        await change({ kind: 'PLAN', planId: 'PROFESSIONAL' }).expect(200);
        await addProject('One');
        answer = (method, url) => (method === 'PATCH' && !url.endsWith('/preview') ? down() : null);
        await change({ kind: 'PLAN', planId: 'BASIC' }).expect(503);
        answer = null;
        expect((await stored()).pendingChange).not.toBeNull();
        expect((await as(http().post('/projects')).send({ name: 'Two' }).expect(409)).body.code).toBe(ERROR_CODES.NEXT_PAYMENT_LIMIT);
      });

      it('the preview of a later start: nothing today, and the next payment', async () => {
        answer = (_method, url) => {
          if (!url.endsWith('/preview')) return null;
          const totals = { details: { totals: { subtotal: '14000', tax: '2240', total: '16240' } } };
          return new Response(JSON.stringify({ data: { currency_code: 'USD', next_billed_at: nextBilledAt, immediate_transaction: null, next_transaction: totals } }));
        };
        const shown = (await as(http().post('/billing/paddle/change/preview')).send({ kind: 'PLAN', planId: 'PROFESSIONAL', when: 'RENEWAL' }).expect(200)).body;
        expect(shown).toMatchObject({ atRenewal: true, totalMinor: 0, nextTotalMinor: 16_240, nextBilledAt: month(1).toISOString() });
        // Paddle charges before the time we granted is over: the day shown is the day the card is charged.
        nextBilledAt = new Date(month(1).getTime() - 2 * 86_400_000).toISOString();
        const earlier = (await as(http().post('/billing/paddle/change/preview')).send({ kind: 'PLAN', planId: 'PROFESSIONAL', when: 'RENEWAL' }).expect(200)).body;
        expect(earlier.nextBilledAt).toBe(nextBilledAt);
      });
    });

    it('cancel stops the card first; if Paddle cannot be reached nothing is cancelled', async () => {
      answer = (_method, url) => (url.endsWith('/cancel') ? down() : null);
      await as(http().post('/billing/cancel')).send({ confirm: true, reason: 'OTHER', note: 'x' }).expect(503);
      expect((await subscription()).cancelsAt).toBeNull();
      answer = null;
      await as(http().post('/billing/cancel')).send({ confirm: true, reason: 'OTHER', note: 'x' }).expect(200);
      expect(calls.at(-1)!.body).toEqual({ effective_from: 'next_billing_period' });
      expect((await subscription()).cancelsAt).toEqual(month(1));
      expect((await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(409)).body.details.reason).toBe('CANCEL_SCHEDULED');
      later(1_000);
      await send(updated({ scheduled_change: { action: 'cancel', effective_at: nextBilledAt }, next_billed_at: null })).expect(200);
      // The next payment is back in the answer itself, before Paddle's event.
      const undone = (await as(http().post('/billing/cancel/undo')).send({}).expect(200)).body;
      expect(undone.paddle.subscription).toMatchObject({ nextBilledAt, cancelsAt: null });
      expect(held.cancel).toBe(false);
      expect((await subscription()).cancelsAt).toBeNull();
    });

    it('cancel stops every subscription that can charge, also one Paddle has only told us of by its payment', async () => {
      await send(paid('txn_2', T0, month(1), { subscription_id: 'sub_2' })).expect(200);
      expect((await checkout().expect(409)).body.details.reason).toBe('ALREADY_SUBSCRIBED');
      // The fake holds one subscription; the second has a state of its own.
      answer = (method, url) =>
        method === 'GET' && url.endsWith('/subscriptions/sub_2')
          ? new Response(JSON.stringify({ data: { id: 'sub_2', status: 'active', next_billed_at: nextBilledAt, scheduled_change: null, items: held.items } }))
          : null;
      await as(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
      expect(calls.filter((c) => c.url.endsWith('/cancel')).map((c) => c.url.split('/').at(-2))).toEqual(['sub_1', 'sub_2']);
    });

    it('a cancel whose event arrives before our own write still succeeds and keeps the reason', async () => {
      jest.spyOn(ctx.app.get(PaddleClient), 'cancel').mockImplementation(async () => {
        held = { ...held, cancel: true };
        later(1_000);
        await send(updated({ scheduled_change: { action: 'cancel', effective_at: nextBilledAt }, next_billed_at: null })).expect(200);
      });
      await as(http().post('/billing/cancel')).send({ confirm: true, reason: 'OTHER', note: 'kept' }).expect(200);
      expect((await subscription()).cancelsAt).toEqual(month(1));
      const rows = await ctx.owner.auditLog.findMany({ where: { companyId, action: 'SUBSCRIPTION_CANCELLED' }, select: { after: true } });
      expect(rows.map((r) => (r.after as Json).note ?? null).sort()).toEqual(['kept', null].sort());
      await as(http().post('/billing/cancel')).send({ confirm: true }).expect(409);
    });

    it('a change is applied only by its own id: a newer one, not yet charged, is left alone', async () => {
      const newer = { id: 'newer', change: { kind: 'EXTRA_PROJECTS', qty: 5 }, target: { planId: 'BASIC', interval: 'MONTHLY', extraSeats: 0, extraProjects: 6 } };
      jest.spyOn(ctx.app.get(PaddleClient), 'setItems').mockImplementationOnce(async () => {
        // The webhook applied and cleared the first change, and a second request wrote its own down.
        await ctx.owner.providerSubscription.updateMany({ where: { companyId }, data: { pendingAt: ctx.clock.now(), pendingChange: newer } });
        return null;
      });
      await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(200);
      expect((await subscription()).extraProjects).toBe(0);
      expect((await stored()).pendingChange).toMatchObject({ id: 'newer' });
    });

    it('a lost change that meets the renewal is counted once', async () => {
      const target = { planId: 'BASIC', interval: 'MONTHLY', extraSeats: 0, extraProjects: 1 };
      await ctx.owner.providerSubscription.updateMany({ where: { companyId }, data: { pendingAt: T0, pendingChange: { id: 'c1', change: { kind: 'EXTRA_PROJECTS', qty: 1 }, target } } });
      ctx.clock.set(month(1));
      await send(paid('txn_renew', month(1), month(2), { origin: 'subscription_recurring', items: [item(PRODUCTS.BASIC, 1), item(PRODUCTS.EXTRA_PROJECT, 1)] })).expect(200);
      expect(await subscription()).toMatchObject({ extraProjects: 1, periodEndsAt: month(2) });
      expect((await stored()).pendingChange).toBeNull();
    });

    describe('monthly and yearly billing (D-227)', () => {
      const HALF = new Date((T0.getTime() + month(1).getTime()) / 2);
      const charged = () => calls.filter((c) => c.url.endsWith('/charge')).map((c) => Number((c.body.items as { price: { unit_price: { amount: string } } }[])[0]!.price.unit_price.amount));
      const card = async () => (await as(http().get('/billing/summary')).expect(200)).body.paddle.subscription;
      /** A company that paid for a year at T0. */
      const paidYear = async () => {
        nextBilledAt = month(12).toISOString();
        held = { ...held, items: [item(PRODUCTS.BASIC, 1, 'year')] };
        await ctx.owner.subscription.updateMany({ where: { companyId }, data: { interval: 'ANNUAL', periodEndsAt: month(12) } });
        await ctx.owner.providerSubscription.updateMany({ where: { companyId }, data: { nextBilledAt } });
      };

      it('to yearly: nothing today, the paid month stands, and the next payment starts the year', async () => {
        ctx.clock.set(HALF);
        await change({ kind: 'PLAN', planId: 'BASIC', interval: 'ANNUAL' }).expect(200);
        expect(charged()).toEqual([]);
        expect(await subscription()).toMatchObject({ interval: 'MONTHLY', periodEndsAt: month(1) });
        // Paddle started a year at once; its payment is put back to the end of the month.
        expect(nextBilledAt).toBe(month(1).toISOString());
        expect(await card()).toMatchObject({ nextInterval: 'ANNUAL', nextBilledAt: month(1).toISOString() });
        ctx.clock.set(month(1));
        await send(paid('txn_y', month(1), month(13), { origin: 'subscription_recurring', items: held.items })).expect(200);
        expect(await subscription()).toMatchObject({ interval: 'ANNUAL', periodStartsAt: month(1), periodEndsAt: month(13) });
      });

      it('a larger plan now and yearly later: the difference for the month is paid today, at the monthly price', async () => {
        ctx.clock.set(HALF);
        await change({ kind: 'PLAN', planId: 'PROFESSIONAL', interval: 'ANNUAL', when: 'NOW' }).expect(200);
        expect(charged()).toEqual([3_250]);
        expect(await subscription()).toMatchObject({ planId: 'PROFESSIONAL', interval: 'MONTHLY', periodEndsAt: month(1) });
        expect(nextBilledAt).toBe(month(1).toISOString());
        expect(await stored()).toMatchObject({ pendingChange: null, nextInterval: 'ANNUAL', nextChanges: null });
      });

      it('that change paid, but its items never set: finished later, once', async () => {
        answer = (method) => (method === 'PATCH' ? down() : null);
        await change({ kind: 'PLAN', planId: 'PROFESSIONAL', interval: 'ANNUAL', when: 'NOW' }).expect(503);
        expect((await subscription()).planId).toBe('BASIC');
        answer = null;
        later(121_000);
        await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(200);
        expect(await subscription()).toMatchObject({ planId: 'PROFESSIONAL', interval: 'MONTHLY', extraProjects: 1 });
        expect(await stored()).toMatchObject({ pendingChange: null, nextInterval: 'ANNUAL' });
        expect(nextBilledAt).toBe(month(1).toISOString());
      });

      it('to monthly: nothing is charged, the paid year stands, and the renewal is monthly', async () => {
        await paidYear();
        await change({ kind: 'PLAN', planId: 'BASIC', interval: 'MONTHLY' }).expect(200);
        expect(charged()).toEqual([]);
        expect(nextBilledAt).toBe(month(12).toISOString());
        expect(await subscription()).toMatchObject({ interval: 'ANNUAL', periodEndsAt: month(12) });
        expect(await card()).toMatchObject({ nextInterval: 'MONTHLY', nextBilledAt: month(12).toISOString() });
        // Meanwhile a purchase costs its share of the year, and Paddle keeps the monthly items.
        await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(200);
        expect(charged()[0]).toBeGreaterThan(47_900);
        expect(held.items.every((i) => i.price.billing_cycle.interval === 'month')).toBe(true);
        ctx.clock.set(month(12));
        await send(paid('txn_m', month(12), month(13), { origin: 'subscription_recurring', items: held.items })).expect(200);
        expect(await subscription()).toMatchObject({ interval: 'MONTHLY', extraProjects: 1, periodEndsAt: month(13) });
        expect((await stored()).nextInterval).toBeNull();
      });

      it('to monthly can be taken back before the renewal', async () => {
        await paidYear();
        await change({ kind: 'PLAN', planId: 'BASIC', interval: 'MONTHLY' }).expect(200);
        await change({ kind: 'PLAN', planId: 'BASIC', interval: 'ANNUAL' }).expect(200);
        expect(charged()).toEqual([]);
        expect(held.items[0]!.price.billing_cycle.interval).toBe('year');
        expect(await card()).toMatchObject({ nextInterval: null, nextBilledAt: month(12).toISOString() });
      });

      it('to monthly with the renewal date not yet put back: the event does not finish it, the next change does', async () => {
        await paidYear();
        answer = (method) => (method === 'PATCH' && calls.at(-1)!.body.next_billed_at ? down() : null);
        await change({ kind: 'PLAN', planId: 'BASIC', interval: 'MONTHLY' }).expect(503);
        later(1_000);
        await send(updated()).expect(200);
        expect((await stored()).nextInterval).toBeNull();
        expect(nextBilledAt).not.toBe(month(12).toISOString());
        answer = null;
        later(121_000);
        await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(200);
        expect(nextBilledAt).toBe(month(12).toISOString());
        expect(await stored()).toMatchObject({ nextInterval: 'MONTHLY', pendingChange: null });
      });

      it('a cancel while a change is unfinished waits for it', async () => {
        answer = (method) => (method === 'PATCH' ? down() : null);
        await change({ kind: 'PLAN', planId: 'PROFESSIONAL', interval: 'ANNUAL', when: 'NOW' }).expect(503);
        answer = null;
        expect((await as(http().post('/billing/cancel')).send({ confirm: true }).expect(409)).body.details.reason).toBe('CHANGE_IN_PROGRESS');
        expect((await subscription()).cancelsAt).toBeNull();
        later(121_000);
        await as(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
        expect(await subscription()).toMatchObject({ planId: 'PROFESSIONAL', interval: 'MONTHLY', cancelsAt: month(1) });
      });

      it('a late event with the passing renewal date does not move the paid year', async () => {
        await paidYear();
        await change({ kind: 'PLAN', planId: 'BASIC', interval: 'MONTHLY' }).expect(200);
        later(1_000);
        await send(updated({ next_billed_at: month(1).toISOString() })).expect(200);
        await change({ kind: 'PLAN', planId: 'BASIC', interval: 'ANNUAL' }).expect(200);
        expect(nextBilledAt).toBe(month(12).toISOString());
      });

      it('items set without billing earn no credit at Paddle: buying more then costs the difference only', async () => {
        held = { ...held, items: held.items.map((i) => ({ ...i, previously_billed_at: null })) };
        ctx.clock.set(HALF);
        await change({ kind: 'EXTRA_PROJECTS', qty: 1 }).expect(200);
        expect(charged()).toEqual([2_000]);
        expect(patches().at(-1)!.body.proration_billing_mode).toBe('do_not_bill');
        expect((await subscription()).extraProjects).toBe(1);
      });
    });

    it('a changed card is no payment: nothing unapplied, nothing listed', async () => {
      const zero = { subtotal: '0', tax: '0', total: '0', discount: '0', grand_total: '0' };
      const base = (fixture('transaction-completed').data.details as Json).totals as Json;
      const details = { ...(fixture('transaction-completed').data.details as Json), totals: { ...base, ...zero } };
      const cardNow = async () => (await as(http().get('/billing/summary')).expect(200)).body.paddle.card;
      expect(await cardNow()).toBeNull();
      await send(paid('txn_card', T0, month(1), { origin: 'subscription_payment_method_change', billed_at: ctx.clock.now().toISOString(), details, payments: [paidBy('authorized', '3184')] })).expect(200);
      // D-221: the newest transaction has the card now charged.
      expect(await cardNow()).toEqual({ type: 'visa', last4: '3184' });
      expect(await audits('PAYMENT_UNAPPLIED')).toBe(0);
      expect((await as(http().get('/billing/summary')).expect(200)).body.paddle.payments).toHaveLength(1);
    });

    it('a cancel made at Paddle, and its undo, are followed; the paid time stays', async () => {
      const ends = month(1).toISOString();
      later(1_000);
      await send(updated({ scheduled_change: { action: 'cancel', effective_at: ends }, next_billed_at: null })).expect(200);
      expect(await subscription()).toMatchObject({ status: 'ACTIVE', cancelsAt: month(1) });
      later(1_000);
      await send(updated()).expect(200);
      expect(await subscription()).toMatchObject({ status: 'ACTIVE', cancelsAt: null });
      later(1_000);
      expect((await as(http().get('/billing/summary')).expect(200)).body.paddle.ended).toBe(false);
      await send(updated({ status: 'canceled', canceled_at: ctx.clock.now().toISOString() })).expect(200);
      expect(await subscription()).toMatchObject({ status: 'ACTIVE', cancelsAt: month(1) });
      // D-208: it is over at Paddle, so there is nothing to undo, and the page is told so.
      expect((await as(http().get('/billing/summary')).expect(200)).body.paddle).toMatchObject({ subscription: null, ended: true });
      const refused = await as(http().post('/billing/cancel/undo')).send({}).expect(409);
      expect(refused.body).toMatchObject({ code: ERROR_CODES.BILLING_ACTION_UNAVAILABLE, details: { reason: 'SUBSCRIPTION_ENDED' } });
      expect((await subscription()).cancelsAt).toEqual(month(1));
      // A period no Paddle payment bought (paid by hand, here dated before Paddle's cancel as in grace): its cancel can be undone.
      await ctx.owner.subscription.updateMany({ where: { companyId }, data: { periodStartsAt: new Date(T0.getTime() + 1) } });
      await as(http().post('/billing/cancel/undo')).send({}).expect(200);
      expect((await subscription()).cancelsAt).toBeNull();
    });

    it('the billing page and a new card: the summary shows the payment, the links come from Paddle', async () => {
      const { paddle } = (await as(http().get('/billing/summary')).expect(200)).body;
      expect(paddle).toMatchObject({ subscription: { status: 'active', cancelsAt: null }, payments: [{ origin: 'api', currency: 'USD', totalMinor: 12_180, adjustments: [] }] });
      answer = (_method, url) => {
        if (url.endsWith('/update-payment-method-transaction')) return new Response(JSON.stringify({ data: { id: 'txn_card' } }));
        return url.endsWith('/transactions/txn_1/invoice') ? new Response(JSON.stringify({ data: { url: 'https://paddle.test/invoice.pdf' } })) : null;
      };
      expect((await as(http().post('/billing/paddle/card')).send({}).expect(200)).body.url).toContain('/pay?_ptxn=txn_card');
      expect((await as(http().post(`/billing/paddle/payments/${paddle.payments[0].id}/invoice`)).send({}).expect(200)).body).toEqual({ url: 'https://paddle.test/invoice.pdf' });
    });

    it('the daily check: nothing when all agrees; finishes a lost change; reports what no company knows', async () => {
      process.env.JOBS_TOKEN = 'j'.repeat(40);
      resetEnvCache();
      const strangers: Json[] = [];
      const list = (rows: unknown[]) => new Response(JSON.stringify({ data: rows, meta: { pagination: { has_more: false } } }));
      answer = (method, url) => {
        if (url.includes('/transactions?')) return list([{ id: 'txn_1', subscription_id: 'sub_1', custom_data: null, updated_at: T0.toISOString() }, ...strangers]);
        if (url.includes('/subscriptions?')) return list([{ id: 'sub_1', status: 'active', next_billed_at: nextBilledAt, scheduled_change: null, items: held.items }]);
        return null;
      };
      const run = async () => (await http().post('/jobs/paddle-reconcile').set('Authorization', `Bearer ${'j'.repeat(40)}`).send({}).expect(200)).body;
      try {
        later(3_600_000);
        expect(await run()).toMatchObject({ processed: 1, findings: 0, nextCursor: null });
        await ctx.owner.providerSubscription.updateMany({
          where: { companyId },
          data: { pendingAt: T0, pendingChange: { id: 'c1', change: { kind: 'EXTRA_PROJECTS', qty: 1 }, target: { planId: 'BASIC', interval: 'MONTHLY', extraSeats: 0, extraProjects: 1 } } },
        });
        held = { ...held, items: [item(PRODUCTS.BASIC, 1), item(PRODUCTS.EXTRA_PROJECT, 1)] };
        await run();
        expect((await subscription()).extraProjects).toBe(1);
        strangers.push({ id: 'txn_x', subscription_id: null, custom_data: null, updated_at: T0.toISOString() });
        expect((await run()).findings).toBe(1);
        // Paddle cannot be read: the call fails, so the cron's reconcile heartbeat gets /fail, never a clean run.
        answer = () => new Response('{}', { status: 500 });
        const down = await http().post('/jobs/paddle-reconcile').set('Authorization', `Bearer ${'j'.repeat(40)}`).send({}).expect(503);
        expect(down.body.code).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
      } finally {
        delete process.env.JOBS_TOKEN;
        resetEnvCache();
      }
    });
  });
});
