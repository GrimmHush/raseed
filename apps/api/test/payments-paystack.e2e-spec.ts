import request from 'supertest';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DAY_MS, ERROR_CODES, invoiceSchema, PAYMENT_HOLD_MS } from '@raseed/shared';
import { resetEnvCache } from '../src/config/env';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const DEVICE = 'device-paystack';
const T0 = new Date('2027-03-01T08:00:00.000Z');
const SECRET = 'sk_test_e2e_paystack_0123456789abcdef';
const FIXTURES = join(__dirname, '../src/billing/providers/__fixtures__');
const fixture = (name: string): Record<string, unknown> => JSON.parse(readFileSync(join(FIXTURES, `paystack-${name}.json`), 'utf8')) as Record<string, unknown>;
const sign = (raw: string, secret = SECRET) => createHmac('sha512', secret).update(raw).digest('hex');

/**
 * D-052, Task 5c: the Paystack adapter behind the seam, with PAYMENT_PROVIDER=paystack. Outbound
 * HTTP is global `fetch`, replaced per test (no live call); the webhook path makes none. The pay
 * route commits its attempt before calling the provider: no transaction is open during the call.
 */
describe('payments through Paystack (D-052, Task 5c)', () => {
  let ctx: TestApp;
  let prisma: PrismaService;
  let companyId: string;
  let token: string;
  let trialEndsAt: Date;
  const saved = { provider: process.env.PAYMENT_PROVIDER, key: process.env.PAYSTACK_SECRET_KEY };

  const http = () => request(ctx.app.getHttpServer());
  const pay = (invoiceId: string, body: Record<string, unknown> = { method: 'CARD' }, as = token) =>
    http().post(`/billing/invoices/${invoiceId}/pay`).set('Authorization', `Bearer ${as}`).send(body);
  const checkout = async () => {
    const res = await http().post('/billing/checkout').set('Authorization', `Bearer ${token}`).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201);
    return invoiceSchema.parse(res.body);
  };
  const refOf = (invoiceId: string, n: number) => `rsd_${invoiceId.replace(/-/g, '')}_${n}`;
  const attempts = (invoiceId: string) => ctx.owner.paymentAttempt.findMany({ where: { invoiceId }, orderBy: { createdAt: 'asc' } });

  /** Every `runInTenant`, and how many are open right now (the helper of imports-upload.e2e-spec.ts). */
  function watchTransactions() {
    const original = prisma.runInTenant.bind(prisma);
    const seen = { open: 0, calls: 0 };
    const spy = jest.spyOn(prisma, 'runInTenant').mockImplementation((async (...args: Parameters<PrismaService['runInTenant']>) => {
      seen.calls += 1;
      seen.open += 1;
      try {
        return await original(...args);
      } finally {
        seen.open -= 1;
      }
    }) as PrismaService['runInTenant']);
    return { seen, restore: () => spy.mockRestore() };
  }

  /** Replaces global fetch for one test; `answer` sees each call. */
  function mockFetch(answer: (url: string, init: RequestInit) => Promise<Response> | Response) {
    const calls: { url: string; body: Record<string, unknown>; headers: Record<string, string> }[] = [];
    const spy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      // A GET (verify, M15) sends no body.
      const body = init?.body === undefined ? {} : (JSON.parse(String(init.body)) as Record<string, unknown>);
      calls.push({ url, body, headers: (init?.headers ?? {}) as Record<string, string> });
      return answer(url, init ?? {});
    });
    return { calls, restore: () => spy.mockRestore() };
  }
  const jsonResponse = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  beforeAll(async () => {
    // Jest shares one process across spec files: restored in afterAll.
    process.env.PAYMENT_PROVIDER = 'paystack';
    process.env.PAYSTACK_SECRET_KEY = SECRET;
    resetEnvCache();
    ctx = await createTestApp();
    prisma = ctx.app.get(PrismaService);
  });
  afterAll(async () => {
    await ctx.close();
    for (const [name, value] of [
      ['PAYMENT_PROVIDER', saved.provider],
      ['PAYSTACK_SECRET_KEY', saved.key],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    resetEnvCache();
  });

  beforeEach(async () => {
    await resetDb(ctx);
    ctx.clock.set(T0);
    const email = 'founder@paystack.test';
    const signup = await http().post('/auth/signup').send({ companyName: 'Paystack Co', name: 'Founder', email, password: PASSWORD, locale: 'en' }).expect(201);
    companyId = signup.body.company.id;
    token = (await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: DEVICE }).expect(200)).body.accessToken;
    trialEndsAt = (await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } })).trialEndsAt!;
  });

  describe('POST /billing/invoices/:id/pay', () => {
    it('CARD: the attempt is committed before Paystack is called, and no transaction is open during the call', async () => {
      const inv = await checkout();
      const ref = refOf(inv.id, 1);
      const { seen, restore } = watchTransactions();
      const during: { open: number; attempts: number; invoiceRef: string | null }[] = [];
      const fetch = mockFetch(async () => {
        during.push({
          open: seen.open,
          attempts: await ctx.owner.paymentAttempt.count({ where: { invoiceId: inv.id } }),
          invoiceRef: (await ctx.owner.invoice.findUniqueOrThrow({ where: { id: inv.id } })).providerRef,
        });
        return jsonResponse(200, fixture('initialize-response'));
      });
      try {
        const res = await pay(inv.id).expect(200);
        expect(res.body).toEqual({ kind: 'REDIRECT', url: 'https://checkout.paystack.com/3ni8kdavz62431k' });
      } finally {
        fetch.restore();
        restore();
      }
      // Seen through the admin client from inside the call: already committed.
      expect(during).toEqual([{ open: 0, attempts: 1, invoiceRef: ref }]);
      expect(seen.calls).toBeGreaterThanOrEqual(1);
      expect(fetch.calls).toHaveLength(1);
      expect(fetch.calls[0]!.url).toBe('https://api.paystack.co/transaction/initialize');
      expect(fetch.calls[0]!.headers.Authorization).toBe(`Bearer ${SECRET}`);
      expect(fetch.calls[0]!.body).toEqual({
        email: 'founder@paystack.test',
        amount: inv.amountKes * 100,
        currency: 'KES',
        reference: ref,
        // I1 (final review): the web's billing page is /settings/billing; there is no /billing route.
        callback_url: `${process.env.PUBLIC_WEB_URL!.replace(/\/+$/, '')}/settings/billing?ref=${ref}`,
        channels: ['card'],
      });
      expect(await attempts(inv.id)).toEqual([expect.objectContaining({ provider: 'paystack', providerRef: ref })]);
    });

    it('MPESA: STK_SENT, with the phone in +254 form', async () => {
      const inv = await checkout();
      const fetch = mockFetch(() => jsonResponse(200, fixture('charge-mpesa-response')));
      try {
        const res = await pay(inv.id, { method: 'MPESA', phone: '0710 000 000' }).expect(200);
        expect(res.body).toEqual({ kind: 'STK_SENT' });
      } finally {
        fetch.restore();
      }
      expect(fetch.calls[0]!.url).toBe('https://api.paystack.co/charge');
      expect(fetch.calls[0]!.body).toMatchObject({ currency: 'KES', reference: refOf(inv.id, 1), mobile_money: { phone: '+254710000000', provider: 'mpesa' } });
    });

    it('MPESA without a phone: 422 on phone, before any attempt or call', async () => {
      const inv = await checkout();
      const fetch = mockFetch(() => jsonResponse(200, fixture('charge-mpesa-response')));
      try {
        const res = await pay(inv.id, { method: 'MPESA' }).expect(422);
        expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.VALIDATION_FAILED, details: { fields: [{ path: 'phone', code: 'custom' }] } });
      } finally {
        fetch.restore();
      }
      expect(fetch.calls).toHaveLength(0);
      expect(await attempts(inv.id)).toHaveLength(0);
    });

    it('Paystack unreachable: 503 PAYMENT_PROVIDER_UNAVAILABLE; the committed attempt stays and holds; the next one is n+1', async () => {
      const inv = await checkout();
      const down = mockFetch(() => Promise.reject(new TypeError('fetch failed')));
      try {
        const res = await pay(inv.id).expect(503);
        expect(res.body.code).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
      } finally {
        down.restore();
      }
      expect(await attempts(inv.id)).toHaveLength(1);
      // M15 (fix round 1): an unknown outcome, not a refusal. Paystack may have taken the request before the answer was
      // lost, so no outcome is recorded and the hold stands: an immediate retry is refused, without a call.
      expect(await ctx.owner.paymentAttemptOutcome.count({ where: { companyId } })).toBe(0);
      const early = mockFetch(() => jsonResponse(200, fixture('initialize-response')));
      try {
        expect((await pay(inv.id).expect(409)).body.code).toBe(ERROR_CODES.PAYMENT_IN_PROGRESS);
      } finally {
        early.restore();
      }
      expect(early.calls).toHaveLength(0);
      ctx.clock.advance(PAYMENT_HOLD_MS);
      const up = mockFetch(() => jsonResponse(200, fixture('initialize-response')));
      try {
        await pay(inv.id).expect(200);
      } finally {
        up.restore();
      }
      expect(up.calls[0]!.body.reference).toBe(refOf(inv.id, 2));
    });

    it('Paystack refuses the request: 422 PAYMENT_REQUEST_DECLINED', async () => {
      const inv = await checkout();
      const fetch = mockFetch(() => jsonResponse(400, fixture('charge-400-response')));
      try {
        const res = await pay(inv.id).expect(422);
        expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.PAYMENT_REQUEST_DECLINED });
      } finally {
        fetch.restore();
      }
      // A definite refusal: nothing was started, so an INITIATE outcome releases the hold and a retry goes at once.
      expect(await ctx.owner.paymentAttemptOutcome.findMany({ where: { companyId } })).toEqual([
        expect.objectContaining({ attemptId: (await attempts(inv.id))[0]!.id, outcome: 'FAILED', source: 'INITIATE', reason: null }),
      ]);
      const up = mockFetch(() => jsonResponse(200, fixture('initialize-response')));
      try {
        await pay(inv.id).expect(200);
      } finally {
        up.restore();
      }
      expect(up.calls[0]!.body.reference).toBe(refOf(inv.id, 2));
    });

    it('the route checks the session itself: a replaced session is 401, with no attempt and no call', async () => {
      const inv = await checkout();
      const fetch = mockFetch(() => jsonResponse(200, fixture('initialize-response')));
      try {
        const res = await pay(inv.id, { method: 'CARD' }, forgeAccess(token, { sv: 99 })).expect(401);
        expect(res.body.code).toBe(ERROR_CODES.SESSION_REPLACED);
      } finally {
        fetch.restore();
      }
      expect(fetch.calls).toHaveLength(0);
      expect(await attempts(inv.id)).toHaveLength(0);
    });

    it('a READ_ONLY company can still pay (the route stays exempt)', async () => {
      const inv = await checkout();
      ctx.clock.set(new Date(trialEndsAt.getTime() + DAY_MS));
      const fetch = mockFetch(() => jsonResponse(200, fixture('initialize-response')));
      try {
        await pay(inv.id).expect(200);
      } finally {
        fetch.restore();
      }
    });
  });

  describe('GET /billing/invoices/:id/attempt through Paystack (M15, C21, P-d, D-123)', () => {
    const attemptOf = (invoiceId: string) => http().get(`/billing/invoices/${invoiceId}/attempt`).set('Authorization', `Bearer ${token}`);
    const payMpesa = async (invoiceId: string) => {
      const initiate = mockFetch(() => jsonResponse(200, fixture('charge-mpesa-response')));
      try {
        await pay(invoiceId, { method: 'MPESA', phone: '+254710000000' }).expect(200);
      } finally {
        initiate.restore();
      }
    };

    it("the attempt route reports FAILED with Paystack's reason (wrong PIN fixture); the call holds no transaction; the hold is released", async () => {
      const inv = await checkout();
      await payMpesa(inv.id);
      ctx.clock.advance(15_000);
      const { seen, restore } = watchTransactions();
      const during: number[] = [];
      const fetch = mockFetch(() => {
        during.push(seen.open);
        return jsonResponse(200, { ...fixture('verify-failed-mpesa'), data: { ...(fixture('verify-failed-mpesa').data as object), reference: refOf(inv.id, 1) } });
      });
      try {
        expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'FAILED', reason: 'Wrong PIN entered' });
        // Recorded: the next poll reads it from the database and asks Paystack nothing.
        ctx.clock.advance(10_000);
        expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'FAILED', reason: 'Wrong PIN entered' });
      } finally {
        fetch.restore();
        restore();
      }
      expect(fetch.calls).toHaveLength(1);
      expect(fetch.calls[0]!.url).toBe(`https://api.paystack.co/transaction/verify/${refOf(inv.id, 1)}`);
      expect(fetch.calls[0]!.headers.Authorization).toBe(`Bearer ${SECRET}`);
      expect(during).toEqual([0]);
      expect(await ctx.owner.paymentAttemptOutcome.findMany({ where: { companyId } })).toEqual([
        expect.objectContaining({ outcome: 'FAILED', source: 'VERIFY', reason: 'Wrong PIN entered' }),
      ]);
      // C14 x C21: a second Pay is accepted at once.
      await payMpesa(inv.id);
      expect(await attempts(inv.id)).toHaveLength(2);
    });

    it('Paystack success, an unknown reference or Paystack down: PENDING, nothing recorded, and the hold stays', async () => {
      const inv = await checkout();
      await payMpesa(inv.id);
      const answers = [
        () => jsonResponse(200, { status: true, message: 'Verification successful', data: { status: 'success', reference: refOf(inv.id, 1), amount: inv.amountKes * 100, gateway_response: 'Approved' } }),
        () => jsonResponse(400, { status: false, message: 'Transaction reference not found' }),
        () => Promise.reject(new TypeError('fetch failed')),
      ];
      for (const answer of answers) {
        ctx.clock.advance(15_000);
        const fetch = mockFetch(answer);
        try {
          expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'PENDING', reason: null });
        } finally {
          fetch.restore();
        }
        expect(fetch.calls).toHaveLength(1);
      }
      expect(await ctx.owner.paymentAttemptOutcome.count({ where: { companyId } })).toBe(0);
      expect(await ctx.owner.invoice.findUniqueOrThrow({ where: { id: inv.id } })).toMatchObject({ status: 'OPEN' });
      ctx.clock.set(new Date(T0.getTime() + PAYMENT_HOLD_MS - 1));
      expect((await pay(inv.id, { method: 'MPESA', phone: '+254710000000' }).expect(409)).body.code).toBe(ERROR_CODES.PAYMENT_IN_PROGRESS);
    });
  });

  describe('POST /billing/webhooks/paystack', () => {
    /** The docs' mobile-money charge.success sample, moved to KES, this invoice's amount and reference. */
    const chargeSuccess = (reference: string, amountKes: number, extra: Record<string, unknown> = {}) => {
      const base = fixture('charge-success-mobile-money');
      const data = { ...(base.data as Record<string, unknown>), reference, amount: amountKes * 100, currency: 'KES', paid_at: T0.toISOString(), paidAt: T0.toISOString(), ...extra };
      // Indented, so a re-serialised body would differ from the signed bytes (A9).
      return JSON.stringify({ ...base, data }, null, 2);
    };
    const postWebhook = (raw: string, signature = sign(raw)) =>
      http().post('/billing/webhooks/paystack').set('content-type', 'application/json').set('x-paystack-signature', signature).send(raw);

    it('a signed charge.success for a created attempt marks the invoice PAID (MPESA); a replay adds nothing; no outbound call', async () => {
      const inv = await checkout();
      const initiate = mockFetch(() => jsonResponse(200, fixture('charge-mpesa-response')));
      try {
        await pay(inv.id, { method: 'MPESA', phone: '+254710000000' }).expect(200);
      } finally {
        initiate.restore();
      }
      const raw = chargeSuccess(refOf(inv.id, 1), inv.amountKes);
      const fetch = mockFetch(() => jsonResponse(500, {}));
      try {
        expect((await postWebhook(raw).expect(200)).body).toEqual({ received: true });
        await postWebhook(raw).expect(200);
      } finally {
        fetch.restore();
      }
      expect(fetch.calls).toHaveLength(0);
      expect(await ctx.owner.invoice.findUniqueOrThrow({ where: { id: inv.id } })).toMatchObject({ status: 'PAID' });
      const payments = await ctx.owner.payment.findMany({ where: { companyId } });
      expect(payments).toEqual([
        expect.objectContaining({ amountKes: inv.amountKes, method: 'MPESA', provider: 'paystack', providerRef: refOf(inv.id, 1), providerEventId: `charge.success:59214:${refOf(inv.id, 1)}` }),
      ]);
      expect(await ctx.owner.paymentEvent.findUnique({ where: { provider_eventId: { provider: 'paystack', eventId: `charge.success:59214:${refOf(inv.id, 1)}` } } })).toMatchObject({
        outcome: 'APPLIED',
        reference: refOf(inv.id, 1),
      });
      expect(await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } })).toMatchObject({ status: 'ACTIVE' });
    });

    it('a body altered after signing, or signed with another key, is 401 and nothing is recorded', async () => {
      const inv = await checkout();
      const raw = chargeSuccess(refOf(inv.id, 1), inv.amountKes);
      await postWebhook(raw.replace(`"amount": ${inv.amountKes * 100}`, '"amount": 100'), sign(raw)).expect(401);
      await postWebhook(raw, sign(raw, 'sk_test_someone_else')).expect(401);
      await postWebhook(raw, 'abc').expect(401);
      expect(await ctx.owner.paymentEvent.count()).toBe(0);
    });

    it('a signed charge.success with amount 0 for a real attempt is 200 and recorded IGNORED (no 500 retry loop)', async () => {
      const inv = await checkout();
      const initiate = mockFetch(() => jsonResponse(200, fixture('charge-mpesa-response')));
      try {
        await pay(inv.id, { method: 'MPESA', phone: '+254710000000' }).expect(200);
      } finally {
        initiate.restore();
      }
      await postWebhook(chargeSuccess(refOf(inv.id, 1), 0)).expect(200);
      expect(await ctx.owner.paymentEvent.findMany({ where: { provider: 'paystack' } })).toEqual([expect.objectContaining({ outcome: 'IGNORED' })]);
      expect(await ctx.owner.payment.count({ where: { companyId } })).toBe(0);
      expect(await ctx.owner.invoice.findUniqueOrThrow({ where: { id: inv.id } })).toMatchObject({ status: 'OPEN' });
    });

    it('no failure event is documented (M15, D-123): a charge.failed-shaped body is IGNORED and writes no outcome', async () => {
      const inv = await checkout();
      const initiate = mockFetch(() => jsonResponse(200, fixture('charge-mpesa-response')));
      try {
        await pay(inv.id, { method: 'MPESA', phone: '+254710000000' }).expect(200);
      } finally {
        initiate.restore();
      }
      const raw = JSON.stringify({ event: 'charge.failed', data: { id: 7, reference: refOf(inv.id, 1), status: 'failed', gateway_response: 'Wrong PIN entered' } });
      await postWebhook(raw).expect(200);
      expect(await ctx.owner.paymentEvent.findMany({ where: { provider: 'paystack' } })).toEqual([expect.objectContaining({ outcome: 'IGNORED' })]);
      expect(await ctx.owner.paymentAttemptOutcome.count({ where: { companyId } })).toBe(0);
    });

    it('another event type is 200 and recorded IGNORED', async () => {
      const raw = JSON.stringify({ event: 'transfer.success', data: { id: 1, reference: 'TRF_x' } });
      await postWebhook(raw).expect(200);
      expect(await ctx.owner.paymentEvent.findMany({ where: { provider: 'paystack' } })).toEqual([expect.objectContaining({ outcome: 'IGNORED' })]);
    });
  });
});
