import request from 'supertest';
import { createHmac, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { DAY_MS, ERROR_CODES, invoiceSchema, PAYMENT_HOLD_MS, paymentAttemptStatusSchema, Role, type RoleValue } from '@raseed/shared';
import { AuditService } from '../src/audit/audit.service';
import { resetEnvCache } from '../src/config/env';
import { mpesaPhoneRequired, paymentRequestDeclined, providerUnavailable, type PaymentProvider } from '../src/billing/providers/payment-provider';
import { PaymentsService } from '../src/billing/payments.service';
import { PaymentProviderRegistry } from '../src/billing/providers/provider.registry';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { raceOnCompanyLock } from './helpers/company-lock';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const DEVICE = 'device-payments';
const T0 = new Date('2027-03-01T08:00:00.000Z');
const SECRET = () => process.env.FAKE_PAYMENT_SECRET as string;

/** The fake provider's signature: HMAC-SHA256 over the exact bytes, hex (D-052). */
const sign = (raw: string, secret = SECRET()) => createHmac('sha256', secret).update(raw).digest('hex');

/**
 * D-052 (Task 5b): the payment provider seam, the fake provider, the pay endpoint and the idempotent
 * webhook route, with A1 (idempotency by the payment row) and A9 (the signature is over the raw bytes).
 * The suite runs with PAYMENT_PROVIDER=fake (test/setup-env.ts).
 */
describe('payments: pay endpoint, fake provider, webhooks (D-052)', () => {
  let ctx: TestApp;
  let companyId: string;
  let tokens: Record<RoleValue, string>;
  let trialEndsAt: Date;

  const http = () => request(ctx.app.getHttpServer());
  const auth = (r: request.Test, token = tokens.MANAGEMENT) => r.set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    ctx.clock.set(T0);
    const email = 'founder@payments.test';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Payments Co', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    companyId = signup.body.company.id;
    const login = await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: DEVICE }).expect(200);
    const founder: string = login.body.accessToken;
    trialEndsAt = (await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } })).trialEndsAt!;
    const userFor = async (role: RoleValue) => {
      const user = await ctx.owner.user.create({
        data: {
          companyId,
          role,
          name: `${role} user`,
          email: `${role.toLowerCase()}@payments.test`,
          passwordHash: 'not-a-real-hash',
          sessionVersion: 1,
          activeDeviceId: DEVICE,
        },
      });
      return forgeAccess(founder, { sub: user.id, role, hpid: null, sv: 1, did: DEVICE });
    };
    tokens = {
      MANAGEMENT: founder,
      STORES_MANAGER: await userFor(Role.STORES_MANAGER),
      STOREKEEPER: await userFor(Role.STOREKEEPER),
      ACCOUNTANT: await userFor(Role.ACCOUNTANT),
    };
  });

  const sub = () => ctx.owner.subscription.findFirstOrThrow({ where: { companyId } });
  const invoice = (id: string) => ctx.owner.invoice.findUniqueOrThrow({ where: { id } });
  const payments = () => ctx.owner.payment.findMany({ where: { companyId }, orderBy: { paidAt: 'asc' } });
  const event = (eventId: string) => ctx.owner.paymentEvent.findUnique({ where: { provider_eventId: { provider: 'fake', eventId } } });
  const checkout = async (planId = 'BASIC', interval = 'MONTHLY') => {
    const res = await auth(http().post('/billing/checkout')).send({ planId, interval }).expect(201);
    return invoiceSchema.parse(res.body);
  };
  const pay = (invoiceId: string, body: Record<string, unknown> = { method: 'CARD' }, token = tokens.MANAGEMENT) =>
    auth(http().post(`/billing/invoices/${invoiceId}/pay`), token).send(body);
  const complete = (ref: string) => http().post('/billing/fake/complete').send({ ref });
  const refOf = (invoiceId: string, n: number) => `rsd_${invoiceId.replace(/-/g, '')}_${n}`;

  /** A fake webhook body, deliberately NOT in JSON.stringify's canonical form (A9). */
  const webhookBody = (fields: { id?: string; reference: string; amountKes: number; currency?: string; status?: string; method?: string }) =>
    `{ "id" : "${fields.id ?? randomUUID()}",\n  "reference":"${fields.reference}",   "amountKes": ${fields.amountKes},` +
    ` "currency":"${fields.currency ?? 'KES'}", "status": "${fields.status ?? 'paid'}", "method":"${fields.method ?? 'MPESA'}",` +
    ` "paidAt":"${ctx.clock.now().toISOString()}" }`;
  const postWebhook = (raw: string, signature = sign(raw)) =>
    http().post('/billing/webhooks/fake').set('content-type', 'application/json').set('x-fake-signature', signature).send(raw);

  describe('POST /billing/invoices/:id/pay', () => {
    it('CARD: writes an attempt with a fresh ref, sets it on the invoice, and redirects to the fake checkout', async () => {
      const inv = await checkout();
      const res = await pay(inv.id).expect(200);
      const ref = refOf(inv.id, 1);
      expect(res.body).toEqual({ kind: 'REDIRECT', url: `${process.env.PUBLIC_WEB_URL}/billing/fake-checkout?ref=${ref}` });
      expect(await invoice(inv.id)).toMatchObject({ provider: 'fake', providerRef: ref, status: 'OPEN' });
      const attempts = await ctx.owner.paymentAttempt.findMany({ where: { invoiceId: inv.id } });
      expect(attempts).toEqual([expect.objectContaining({ provider: 'fake', providerRef: ref, companyId })]);

      // A second attempt (after the 3-minute hold, C14) replaces the invoice's ref; both stay in payment_attempts.
      ctx.clock.advance(PAYMENT_HOLD_MS);
      await pay(inv.id, { method: 'MPESA', phone: '+254700000000' }).expect(200);
      expect((await invoice(inv.id)).providerRef).toBe(refOf(inv.id, 2));
      expect(await ctx.owner.paymentAttempt.count({ where: { invoiceId: inv.id } })).toBe(2);
    });

    it('MPESA: STK_SENT', async () => {
      const inv = await checkout();
      const res = await pay(inv.id, { method: 'MPESA', phone: '+254700000000' }).expect(200);
      expect(res.body).toEqual({ kind: 'STK_SENT' });
    });

    it('the attempt is committed before the provider is called, and no transaction is open during the call (Task 5c)', async () => {
      const inv = await checkout();
      const prisma = ctx.app.get(PrismaService);
      const original = prisma.runInTenant.bind(prisma);
      let open = 0;
      const tenantSpy = jest.spyOn(prisma, 'runInTenant').mockImplementation((async (...args: Parameters<PrismaService['runInTenant']>) => {
        open += 1;
        try {
          return await original(...args);
        } finally {
          open -= 1;
        }
      }) as PrismaService['runInTenant']);
      const during: { open: number; attempts: number; invoiceRef: string | null }[] = [];
      const provider = ctx.app.get(PaymentProviderRegistry).fake()!;
      const initiateSpy = jest.spyOn(provider, 'initiate').mockImplementationOnce(async () => {
        // Read through the owner's own connection: only what is already committed is seen.
        during.push({ open, attempts: await ctx.owner.paymentAttempt.count({ where: { invoiceId: inv.id } }), invoiceRef: (await invoice(inv.id)).providerRef });
        return { kind: 'STK_SENT' };
      });
      try {
        await pay(inv.id, { method: 'MPESA', phone: '+254700000000' }).expect(200);
        expect(tenantSpy).toHaveBeenCalled();
      } finally {
        initiateSpy.mockRestore();
        tenantSpy.mockRestore();
      }
      expect(during).toEqual([{ open: 0, attempts: 1, invoiceRef: refOf(inv.id, 1) }]);
    });

    it('the route checks the session itself: a replaced session is 401, with no attempt', async () => {
      const inv = await checkout();
      const res = await pay(inv.id, { method: 'CARD' }, forgeAccess(tokens.MANAGEMENT, { sv: 99 })).expect(401);
      expect(res.body.code).toBe(ERROR_CODES.SESSION_REPLACED);
      expect(await ctx.owner.paymentAttempt.count({ where: { invoiceId: inv.id } })).toBe(0);
    });

    it('refuses an invoice that is not OPEN with INVOICE_NOT_PAYABLE', async () => {
      const first = await checkout();
      await checkout('PROFESSIONAL'); // voids the first (one open quote at a time)
      const res = await pay(first.id).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.INVOICE_NOT_PAYABLE);
      expect(await ctx.owner.paymentAttempt.count({ where: { companyId } })).toBe(0);
    });

    it('404 for an unknown invoice, 422 for a bad body, 403 for a role other than MANAGEMENT', async () => {
      await pay(randomUUID()).expect(404);
      const inv = await checkout();
      await pay(inv.id, { method: 'BANK_TRANSFER' }).expect(422);
      await pay(inv.id, { method: 'CARD', extra: 1 }).expect(422);
      for (const role of [Role.STORES_MANAGER, Role.STOREKEEPER, Role.ACCOUNTANT]) {
        await pay(inv.id, { method: 'CARD' }, tokens[role]).expect(403);
      }
    });

    it('a READ_ONLY company can pay and becomes ACTIVE', async () => {
      ctx.clock.set(new Date(trialEndsAt.getTime() + DAY_MS));
      // Any write route is refused: the company is read-only.
      const refused = await auth(http().post('/billing/upgrade')).send({ planId: 'PROFESSIONAL' }).expect(403);
      expect(refused.body.code).toBe(ERROR_CODES.SUBSCRIPTION_READ_ONLY);
      const inv = await checkout();
      await pay(inv.id).expect(200);
      const done = await complete(refOf(inv.id, 1)).expect(200);
      expect(done.body).toEqual({ outcome: 'APPLIED' });
      expect(await sub()).toMatchObject({ status: 'ACTIVE' });
      expect(await invoice(inv.id)).toMatchObject({ status: 'PAID' });
    });
  });

  describe('the 3-minute company hold, the country rule and the attempt route (M15, C14, C18, C21, D-123)', () => {
    const fake = () => ctx.app.get(PaymentProviderRegistry).fake()!;
    const attemptOf = (invoiceId: string) => auth(http().get(`/billing/invoices/${invoiceId}/attempt`));
    const outcomes = () => ctx.owner.paymentAttemptOutcome.findMany({ where: { companyId } });
    const mpesa = { method: 'MPESA', phone: '+254700000000' };
    /** A second OPEN invoice of the same company (checkout would void the first), written as the owner. */
    const secondInvoice = async (first: { id: string }) => {
      const a = await invoice(first.id);
      return ctx.owner.invoice.create({
        data: {
          companyId,
          number: a.number + 1,
          kind: a.kind,
          status: 'OPEN',
          amountKes: a.amountKes,
          effect: a.effect as object,
          description: a.description,
          createdAt: ctx.clock.now(),
        },
      });
    };

    it('a second pay within 3 minutes is PAYMENT_IN_PROGRESS; at 180 s + 1 ms it is accepted', async () => {
      expect(PAYMENT_HOLD_MS).toBe(180_000);
      const inv = await checkout();
      await pay(inv.id, mpesa).expect(200);
      ctx.clock.advance(30_000);
      const refused = await pay(inv.id, mpesa).expect(409);
      expect(refused.body).toMatchObject({ code: ERROR_CODES.PAYMENT_IN_PROGRESS, details: { retryAfterSeconds: 150 } });
      // Card too: the hold is per company, whatever the method.
      ctx.clock.advance(PAYMENT_HOLD_MS - 30_000 - 1); // 179.999 s after the first
      expect((await pay(inv.id).expect(409)).body.details).toEqual({ retryAfterSeconds: 1 });
      expect(await ctx.owner.paymentAttempt.count({ where: { invoiceId: inv.id } })).toBe(1);
      ctx.clock.advance(2); // 180.001 s
      await pay(inv.id, mpesa).expect(200);
      expect((await invoice(inv.id)).providerRef).toBe(refOf(inv.id, 2));
      // The new attempt starts its own hold.
      expect((await pay(inv.id, mpesa).expect(409)).body.code).toBe(ERROR_CODES.PAYMENT_IN_PROGRESS);
    });

    it("the hold is per company: a pay on invoice B while invoice A's attempt is in flight is PAYMENT_IN_PROGRESS", async () => {
      const a = await checkout();
      const b = await secondInvoice(a);
      await pay(a.id, mpesa).expect(200);
      ctx.clock.advance(60_000);
      const refused = await pay(b.id, mpesa).expect(409);
      expect(refused.body).toMatchObject({ code: ERROR_CODES.PAYMENT_IN_PROGRESS, details: { retryAfterSeconds: 120 } });
      expect(await ctx.owner.paymentAttempt.count({ where: { invoiceId: b.id } })).toBe(0);
      expect((await invoice(b.id)).providerRef).toBeNull();
      // A's attempt failing releases the company: B can pay at once.
      fake().setVerifyAnswer(refOf(a.id, 1), { status: 'FAILED', reason: 'Wrong PIN entered' });
      expect((await attemptOf(a.id).expect(200)).body).toEqual({ status: 'FAILED', reason: 'Wrong PIN entered' });
      await pay(b.id, mpesa).expect(200);
      // And now B's attempt holds A.
      expect((await pay(a.id, mpesa).expect(409)).body.code).toBe(ERROR_CODES.PAYMENT_IN_PROGRESS);
    });

    it('an attempt on an invoice PAID since by another path holds nothing (T7 minor)', async () => {
      const a = await checkout();
      const b = await secondInvoice(a);
      await pay(a.id, mpesa).expect(200);
      ctx.clock.advance(60_000);
      // A was paid by another path, with no outcome row on its attempt.
      await ctx.owner.invoice.update({ where: { id: a.id }, data: { status: 'PAID', paidAt: ctx.clock.now() } });
      expect(await ctx.owner.paymentAttemptOutcome.count({ where: { companyId } })).toBe(0);
      await pay(b.id, mpesa).expect(200);
      // B's own attempt holds as before.
      expect((await pay(b.id, mpesa).expect(409)).body.code).toBe(ERROR_CODES.PAYMENT_IN_PROGRESS);
    });

    it('an attempt on an invoice VOIDED since still holds for 180 s: its prompt may still be live (re-review N2, D-123)', async () => {
      const a = await checkout();
      const b = await secondInvoice(a);
      await pay(a.id, mpesa).expect(200);
      ctx.clock.advance(60_000);
      // A was superseded and voided while its prompt was out, with no outcome row on its attempt.
      await ctx.owner.invoice.update({ where: { id: a.id }, data: { status: 'VOID', voidedAt: ctx.clock.now() } });
      const held = await pay(b.id, mpesa).expect(409);
      expect(held.body).toMatchObject({ code: ERROR_CODES.PAYMENT_IN_PROGRESS, details: { retryAfterSeconds: 120 } });
      ctx.clock.advance(120_000 - 1);
      expect((await pay(b.id, mpesa).expect(409)).body.code).toBe(ERROR_CODES.PAYMENT_IN_PROGRESS);
      ctx.clock.advance(1);
      await pay(b.id, mpesa).expect(200);
    });

    it('two parallel pays: one attempt, one PAYMENT_IN_PROGRESS', async () => {
      const inv = await checkout();
      const results = await raceOnCompanyLock({
        owner: ctx.owner,
        companyId,
        waiters: 2,
        fire: () => Promise.all([pay(inv.id, mpesa), pay(inv.id, mpesa)]),
      });
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.status === 409)!.body.code).toBe(ERROR_CODES.PAYMENT_IN_PROGRESS);
      expect(await ctx.owner.paymentAttempt.count({ where: { invoiceId: inv.id } })).toBe(1);
    });

    it('a declined initiate releases the hold at once (an INITIATE outcome)', async () => {
      const inv = await checkout();
      const spy = jest.spyOn(fake(), 'initiate').mockRejectedValueOnce(paymentRequestDeclined());
      try {
        expect((await pay(inv.id, mpesa).expect(422)).body.code).toBe(ERROR_CODES.PAYMENT_REQUEST_DECLINED);
      } finally {
        spy.mockRestore();
      }
      const [attempt] = await ctx.owner.paymentAttempt.findMany({ where: { invoiceId: inv.id } });
      expect(await outcomes()).toEqual([expect.objectContaining({ attemptId: attempt!.id, outcome: 'FAILED', source: 'INITIATE' })]);
      expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'FAILED', reason: null });
      await pay(inv.id, mpesa).expect(200); // no clock move: the failed attempt holds nothing
      expect(await ctx.owner.paymentAttempt.count({ where: { invoiceId: inv.id } })).toBe(2);
    });

    it('a provider that needs a phone or an email is refused without one, before any attempt is written', async () => {
      const inv = await checkout();
      const provider: PaymentProvider = fake();
      const needsPhone = jest.replaceProperty(provider, 'requiresMpesaPhone', true);
      const needsEmail = jest.replaceProperty(provider, 'requiresEmail', true);
      try {
        expect((await pay(inv.id, { method: 'MPESA' }).expect(422)).body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
        await ctx.owner.user.updateMany({ where: { companyId, role: Role.MANAGEMENT }, data: { email: null, phone: '+254711000111' } });
        expect((await pay(inv.id, mpesa).expect(422)).body.code).toBe(ERROR_CODES.BILLING_EMAIL_REQUIRED);
        expect(await ctx.owner.paymentAttempt.count({ where: { invoiceId: inv.id } })).toBe(0);
        await pay(inv.id, { ...mpesa, email: 'payer@payments.test' }).expect(200);
      } finally {
        needsPhone.restore();
        needsEmail.restore();
      }
    });

    it('a phone refusal at initiate (VALIDATION_FAILED) releases the hold too', async () => {
      const inv = await checkout();
      const spy = jest.spyOn(fake(), 'initiate').mockRejectedValueOnce(mpesaPhoneRequired());
      try {
        expect((await pay(inv.id, mpesa).expect(422)).body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      } finally {
        spy.mockRestore();
      }
      expect(await outcomes()).toEqual([expect.objectContaining({ source: 'INITIATE' })]);
      await pay(inv.id, mpesa).expect(200);
    });

    it('an initiate that fails with 503 (timeout, transport, 5xx) records nothing and the hold stands', async () => {
      const inv = await checkout();
      const spy = jest.spyOn(fake(), 'initiate').mockRejectedValueOnce(providerUnavailable());
      try {
        expect((await pay(inv.id, mpesa).expect(503)).body.code).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
      } finally {
        spy.mockRestore();
      }
      expect(await ctx.owner.paymentAttempt.count({ where: { invoiceId: inv.id } })).toBe(1);
      expect(await outcomes()).toEqual([]);
      // The prompt may be on the phone: an immediate retry is refused.
      expect((await pay(inv.id, mpesa).expect(409)).body.code).toBe(ERROR_CODES.PAYMENT_IN_PROGRESS);
      expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'PENDING', reason: null });
      ctx.clock.advance(PAYMENT_HOLD_MS);
      await pay(inv.id, mpesa).expect(200);
      expect(await ctx.owner.paymentAttempt.count({ where: { invoiceId: inv.id } })).toBe(2);
    });

    it('a VERIFY failure releases the hold', async () => {
      const inv = await checkout();
      await pay(inv.id, mpesa).expect(200);
      fake().setVerifyAnswer(refOf(inv.id, 1), { status: 'FAILED', reason: 'Wrong PIN entered' });
      ctx.clock.advance(15_000);
      const res = await attemptOf(inv.id).expect(200);
      expect(paymentAttemptStatusSchema.parse(res.body)).toEqual({ status: 'FAILED', reason: 'Wrong PIN entered' });
      expect(await outcomes()).toEqual([expect.objectContaining({ outcome: 'FAILED', source: 'VERIFY', reason: 'Wrong PIN entered' })]);
      await pay(inv.id, mpesa).expect(200);
    });

    it('a VERIFY failure, then the charge.success webhook for the same attempt: PAID, APPLIED, the route reads PAID', async () => {
      const inv = await checkout();
      await pay(inv.id, mpesa).expect(200);
      fake().setVerifyAnswer(refOf(inv.id, 1), { status: 'FAILED', reason: 'Wrong PIN entered' });
      ctx.clock.advance(15_000);
      expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'FAILED', reason: 'Wrong PIN entered' });
      // The provider's answer was wrong, or the customer retried on the same push: the signed webhook still pays.
      expect((await complete(refOf(inv.id, 1)).expect(200)).body).toEqual({ outcome: 'APPLIED' });
      expect(await invoice(inv.id)).toMatchObject({ status: 'PAID' });
      const [payment] = await payments();
      expect(payment).toMatchObject({ invoiceId: inv.id, providerRef: refOf(inv.id, 1) });
      expect(await event(payment!.providerEventId!)).toMatchObject({ outcome: 'APPLIED' });
      expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'PAID', reason: null });
    });

    it('an abandoned M-Pesa push counts as failed only once the attempt is 180 s old (the provider may still be prompting)', async () => {
      const inv = await checkout();
      await pay(inv.id, mpesa).expect(200);
      const { createdAt } = await ctx.owner.paymentAttempt.findFirstOrThrow({ where: { invoiceId: inv.id } });
      fake().setVerifyAnswer(refOf(inv.id, 1), { status: 'ABANDONED', reason: 'The transaction was not completed' });
      // Lift the 10 s rate limit so both sides of the boundary are asked.
      const slot = jest.spyOn(ctx.app.get(PaymentsService) as unknown as { takeVerifySlot: () => boolean }, 'takeVerifySlot').mockReturnValue(true);
      const verify = jest.spyOn(fake(), 'verifyTransaction');
      try {
        ctx.clock.set(new Date(createdAt.getTime() + 15_000));
        expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'PENDING', reason: null });
        ctx.clock.set(new Date(createdAt.getTime() + PAYMENT_HOLD_MS - 1));
        expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'PENDING', reason: null });
        expect(verify).toHaveBeenCalledTimes(2);
        expect(await outcomes()).toEqual([]);
        ctx.clock.set(new Date(createdAt.getTime() + PAYMENT_HOLD_MS));
        expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'FAILED', reason: 'The transaction was not completed' });
        expect(await outcomes()).toEqual([expect.objectContaining({ source: 'VERIFY', reason: 'The transaction was not completed' })]);
      } finally {
        verify.mockRestore();
        slot.mockRestore();
      }
    });

    it('the latest attempt is the highest attempt number, even when attempts share a createdAt', async () => {
      const inv = await checkout();
      // Six attempts at the same instant (the clock does not move): each one's failure releases the hold for the next.
      // Ordered by (createdAt, random uuid), all six rounds would read the newest with odds of 1 in 720.
      for (let n = 1; n <= 6; n++) {
        await pay(inv.id, mpesa).expect(200);
        expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'PENDING', reason: null });
        const attempt = await ctx.owner.paymentAttempt.findFirstOrThrow({ where: { providerRef: refOf(inv.id, n) } });
        await ctx.owner.paymentAttemptOutcome.create({
          data: { companyId, attemptId: attempt.id, outcome: 'FAILED', reason: `attempt ${n}`, source: 'VERIFY', recordedAt: ctx.clock.now() },
        });
        expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'FAILED', reason: `attempt ${n}` });
      }
      expect(new Set((await ctx.owner.paymentAttempt.findMany({ where: { invoiceId: inv.id } })).map((a) => a.createdAt.getTime())).size).toBe(1);
    });

    it("a non-KE company's MPESA pay is PAYMENT_METHOD_UNAVAILABLE; null country is accepted", async () => {
      // Signup in the default zone (Africa/Nairobi) set KE.
      expect((await ctx.owner.company.findUniqueOrThrow({ where: { id: companyId } })).country).toBe('KE');
      expect((await auth(http().get('/billing/summary')).expect(200)).body.paymentMethods).toEqual(['MPESA', 'CARD']);
      const inv = await checkout();
      await ctx.owner.company.update({ where: { id: companyId }, data: { country: 'EG' } });
      expect((await auth(http().get('/billing/summary')).expect(200)).body.paymentMethods).toEqual(['CARD']);
      const refused = await pay(inv.id, mpesa).expect(422);
      expect(refused.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.PAYMENT_METHOD_UNAVAILABLE });
      expect(await ctx.owner.paymentAttempt.count({ where: { invoiceId: inv.id } })).toBe(0);
      await ctx.owner.company.update({ where: { id: companyId }, data: { country: null } });
      expect((await auth(http().get('/billing/summary')).expect(200)).body.paymentMethods).toEqual(['MPESA', 'CARD']);
      await pay(inv.id, mpesa).expect(200);
      // Card is never refused by country.
      await ctx.owner.company.update({ where: { id: companyId }, data: { country: 'TR' } });
      ctx.clock.advance(PAYMENT_HOLD_MS);
      await pay(inv.id).expect(200);
    });

    it('the attempt route: NONE, then PENDING without a provider call for 15 s, at most one call per 10 s, then PAID', async () => {
      const inv = await checkout();
      expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'NONE', reason: null });
      await pay(inv.id, mpesa).expect(200);
      const verify = jest.spyOn(fake(), 'verifyTransaction');
      try {
        ctx.clock.advance(14_999);
        expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'PENDING', reason: null });
        expect(verify).not.toHaveBeenCalled();
        ctx.clock.advance(1);
        expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'PENDING', reason: null });
        expect(verify).toHaveBeenCalledTimes(1);
        expect(verify).toHaveBeenCalledWith(refOf(inv.id, 1));
        ctx.clock.advance(9_999);
        await attemptOf(inv.id).expect(200);
        expect(verify).toHaveBeenCalledTimes(1);
        ctx.clock.advance(1);
        await attemptOf(inv.id).expect(200);
        expect(verify).toHaveBeenCalledTimes(2);
        // A provider SUCCESS is not a payment: only the signed webhook pays (D-052).
        fake().setVerifyAnswer(refOf(inv.id, 1), { status: 'SUCCESS', reason: null });
        ctx.clock.advance(10_000);
        expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'PENDING', reason: null });
        expect(await outcomes()).toEqual([]);
        await complete(refOf(inv.id, 1)).expect(200);
        ctx.clock.advance(10_000);
        expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'PAID', reason: null });
        expect(verify).toHaveBeenCalledTimes(3);
      } finally {
        verify.mockRestore();
      }
    });

    it('a card attempt is never verified with the provider; a provider error reads PENDING, never 5xx', async () => {
      const inv = await checkout();
      await pay(inv.id).expect(200);
      const verify = jest.spyOn(fake(), 'verifyTransaction').mockRejectedValue(new Error('provider down'));
      try {
        ctx.clock.advance(60_000);
        expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'PENDING', reason: null });
        expect(verify).not.toHaveBeenCalled();
        ctx.clock.advance(PAYMENT_HOLD_MS);
        await pay(inv.id, mpesa).expect(200);
        ctx.clock.advance(15_000);
        expect((await attemptOf(inv.id).expect(200)).body).toEqual({ status: 'PENDING', reason: null });
        expect(verify).toHaveBeenCalledTimes(1);
      } finally {
        verify.mockRestore();
      }
      expect(await outcomes()).toEqual([]);
    });

    it('the attempt route is MANAGEMENT only and 404 for an unknown invoice', async () => {
      await attemptOf(randomUUID()).expect(404);
      const inv = await checkout();
      for (const role of [Role.STORES_MANAGER, Role.STOREKEEPER, Role.ACCOUNTANT]) {
        await auth(http().get(`/billing/invoices/${inv.id}/attempt`), tokens[role]).expect(403);
      }
    });
  });

  describe('POST /billing/fake/complete', () => {
    it('CARD: completes through the webhook path; invoice PAID, subscription ACTIVE, event APPLIED', async () => {
      const inv = await checkout();
      await pay(inv.id).expect(200);
      const ref = refOf(inv.id, 1);
      const res = await complete(ref).expect(200);
      expect(res.body).toEqual({ outcome: 'APPLIED' });
      expect(await invoice(inv.id)).toMatchObject({ status: 'PAID' });
      expect(await sub()).toMatchObject({ status: 'ACTIVE', planId: 'BASIC' });
      const [payment] = await payments();
      expect(payment).toMatchObject({ amountKes: inv.amountKes, method: 'CARD', provider: 'fake', providerRef: ref, recordedById: null });
      expect(await event(payment!.providerEventId!)).toMatchObject({ reference: ref, outcome: 'APPLIED' });
      // The system context audits with a null actor.
      const audits = await ctx.owner.auditLog.findMany({ where: { companyId, action: { in: ['PAYMENT_RECORDED', 'INVOICE_PAID', 'SUBSCRIPTION_RENEWED'] } } });
      expect(audits).toHaveLength(3);
      expect(audits.every((a) => a.actorId === null)).toBe(true);
    });

    it('MPESA: STK_SENT, then complete applies it with method MPESA', async () => {
      const inv = await checkout();
      expect((await pay(inv.id, { method: 'MPESA', phone: '+254700000000' }).expect(200)).body).toEqual({ kind: 'STK_SENT' });
      expect((await complete(refOf(inv.id, 1)).expect(200)).body).toEqual({ outcome: 'APPLIED' });
      expect(await invoice(inv.id)).toMatchObject({ status: 'PAID' });
      expect((await payments())[0]).toMatchObject({ method: 'MPESA' });
    });

    it('an unknown ref is 404', async () => {
      await complete('rsd_nope_1').expect(404);
      await http().post('/billing/fake/complete').send({}).expect(422);
    });
  });

  describe('POST /billing/webhooks/:provider', () => {
    it('verifies the signature over the exact bytes sent and applies (A9)', async () => {
      const inv = await checkout();
      await pay(inv.id).expect(200);
      const raw = webhookBody({ reference: refOf(inv.id, 1), amountKes: inv.amountKes });
      // Re-serialising the parsed body would change the bytes and fail the signature.
      expect(JSON.stringify(JSON.parse(raw))).not.toBe(raw);
      const requestId = randomUUID();
      await postWebhook(raw).set('x-request-id', requestId).expect(200);
      expect(await invoice(inv.id)).toMatchObject({ status: 'PAID' });
      // The system context carries the webhook request's id onto its audit rows.
      const audits = await ctx.owner.auditLog.findMany({ where: { companyId, action: { in: ['PAYMENT_RECORDED', 'INVOICE_PAID', 'SUBSCRIPTION_RENEWED'] } } });
      expect(audits).toHaveLength(3);
      expect(audits.map((a) => [a.action, a.requestId, a.actorId])).toEqual(
        expect.arrayContaining([
          ['PAYMENT_RECORDED', requestId, null],
          ['INVOICE_PAID', requestId, null],
          ['SUBSCRIPTION_RENEWED', requestId, null],
        ]),
      );
    });

    it('the same signed body twice: one payment; the replay leaves the event APPLIED', async () => {
      const inv = await checkout();
      await pay(inv.id).expect(200);
      const id = randomUUID();
      const raw = webhookBody({ id, reference: refOf(inv.id, 1), amountKes: inv.amountKes });
      await postWebhook(raw).expect(200);
      const first = await event(id);
      expect(first).toMatchObject({ outcome: 'APPLIED' });
      await postWebhook(raw).expect(200);
      expect(await payments()).toHaveLength(1);
      // DUPLICATE is the replay's own outcome (returned and logged); the row keeps what happened.
      expect(await event(id)).toMatchObject({ outcome: 'APPLIED', updatedAt: first!.updatedAt });
    });

    it('a replay after a lost outcome update (row still RECEIVED) writes the original outcome', async () => {
      const inv = await checkout();
      await pay(inv.id).expect(200);
      ctx.clock.advance(PAYMENT_HOLD_MS); // past the 3-minute hold (C14)
      await pay(inv.id, { method: 'MPESA' }).expect(200);
      const a = randomUUID();
      const b = randomUUID();
      const rawA = webhookBody({ id: a, reference: refOf(inv.id, 1), amountKes: inv.amountKes, method: 'CARD' });
      const rawB = webhookBody({ id: b, reference: refOf(inv.id, 2), amountKes: inv.amountKes });
      await postWebhook(rawA).expect(200);
      await postWebhook(rawB).expect(200);
      // Simulate a crash between the tenant commit and the outcome update.
      await ctx.owner.$executeRaw`UPDATE payment_events SET outcome = 'RECEIVED' WHERE provider = 'fake' AND "eventId" IN (${a}, ${b})`;
      expect(await event(a)).toMatchObject({ outcome: 'RECEIVED' });

      await postWebhook(rawA).expect(200);
      await postWebhook(rawB).expect(200);
      expect(await payments()).toHaveLength(2);
      expect(await event(a)).toMatchObject({ outcome: 'APPLIED' });
      expect(await event(b)).toMatchObject({ outcome: 'UNAPPLIED' });
    });

    it('two attempts both paid (two event ids): one applied, the other recorded UNAPPLIED', async () => {
      const inv = await checkout();
      await pay(inv.id).expect(200);
      ctx.clock.advance(PAYMENT_HOLD_MS); // past the 3-minute hold (C14)
      await pay(inv.id, { method: 'MPESA' }).expect(200);
      const a = randomUUID();
      const b = randomUUID();
      await postWebhook(webhookBody({ id: a, reference: refOf(inv.id, 1), amountKes: inv.amountKes, method: 'CARD' })).expect(200);
      await postWebhook(webhookBody({ id: b, reference: refOf(inv.id, 2), amountKes: inv.amountKes })).expect(200);
      expect(await payments()).toHaveLength(2);
      expect(await event(a)).toMatchObject({ outcome: 'APPLIED' });
      expect(await event(b)).toMatchObject({ outcome: 'UNAPPLIED' });
      expect(await invoice(inv.id)).toMatchObject({ status: 'PAID' });
    });

    it('an unknown reference is 200 and recorded UNMATCHED', async () => {
      const id = randomUUID();
      await postWebhook(webhookBody({ id, reference: 'rsd_unknown_1', amountKes: 10_000 })).expect(200);
      expect(await event(id)).toMatchObject({ reference: 'rsd_unknown_1', outcome: 'UNMATCHED' });
      expect(await ctx.owner.payment.count()).toBe(0);
    });

    it('a bad, missing or malformed signature is 401 WEBHOOK_SIGNATURE_INVALID and records nothing', async () => {
      const inv = await checkout();
      await pay(inv.id).expect(200);
      const raw = webhookBody({ reference: refOf(inv.id, 1), amountKes: inv.amountKes });
      const wrong = await postWebhook(raw, sign(raw, 'not-the-secret-not-the-secret')).expect(401);
      expect(wrong.body.code).toBe(ERROR_CODES.WEBHOOK_SIGNATURE_INVALID);
      await postWebhook(raw, 'abc').expect(401); // wrong length: 401, not a 500 from timingSafeEqual
      await http().post('/billing/webhooks/fake').set('content-type', 'application/json').send(raw).expect(401);
      // One byte changed after signing.
      await postWebhook(raw.replace('"paid"', '"paiD"'), sign(raw)).expect(401);
      expect(await ctx.owner.paymentEvent.count()).toBe(0);
      expect(await ctx.owner.payment.count()).toBe(0);
    });

    it('currency other than KES, or a non-paid event, is 200 and IGNORED', async () => {
      const inv = await checkout();
      await pay(inv.id).expect(200);
      const usd = randomUUID();
      const pending = randomUUID();
      await postWebhook(webhookBody({ id: usd, reference: refOf(inv.id, 1), amountKes: inv.amountKes, currency: 'USD' })).expect(200);
      await postWebhook(webhookBody({ id: pending, reference: refOf(inv.id, 1), amountKes: inv.amountKes, status: 'pending' })).expect(200);
      expect(await event(usd)).toMatchObject({ outcome: 'IGNORED' });
      expect(await event(pending)).toMatchObject({ outcome: 'IGNORED' });
      expect(await ctx.owner.payment.count()).toBe(0);
      expect(await invoice(inv.id)).toMatchObject({ status: 'OPEN' });
    });

    it('a verified event the provider parses to null (not a payment event) is 200 and recorded IGNORED once', async () => {
      const raw = '{"type":"something.else","data":{}}';
      await postWebhook(raw).expect(200);
      await postWebhook(raw).expect(200);
      const rows = await ctx.owner.paymentEvent.findMany();
      expect(rows).toEqual([expect.objectContaining({ provider: 'fake', reference: null, outcome: 'IGNORED' })]);
      expect(rows[0]!.eventId).toMatch(/^ignored:[0-9a-f]{48}$/);
    });

    it('a webhook for a provider that is not the configured one is 404', async () => {
      await http().post('/billing/webhooks/paystack').set('content-type', 'application/json').send('{}').expect(404);
    });

    it('A1: a failure inside applyPayment is 500 and leaves RECEIVED; the same webhook again applies once', async () => {
      const inv = await checkout();
      await pay(inv.id).expect(200);
      const id = randomUUID();
      const raw = webhookBody({ id, reference: refOf(inv.id, 1), amountKes: inv.amountKes });

      const audit = ctx.app.get(AuditService);
      const original = audit.record.bind(audit);
      let injected = false;
      const spy = jest.spyOn(audit, 'record').mockImplementation(async (entry) => {
        if (entry.action === 'INVOICE_PAID' && !injected) {
          injected = true;
          throw new Error('injected failure inside applyPayment');
        }
        return original(entry);
      });
      try {
        await postWebhook(raw).expect(500);
        expect(injected).toBe(true);
        expect(await event(id)).toMatchObject({ outcome: 'RECEIVED' });
        expect(await ctx.owner.payment.count()).toBe(0); // rolled back with the effect
        await postWebhook(raw).expect(200);
      } finally {
        spy.mockRestore();
      }
      expect(await payments()).toHaveLength(1);
      expect(await event(id)).toMatchObject({ outcome: 'APPLIED' });
      expect(await invoice(inv.id)).toMatchObject({ status: 'PAID' });
    });

    it('a boundary-crossing write racing a webhook does not deadlock (subscription row, then company lock)', async () => {
      // ACTIVE until P; an early-renewal invoice; then the clock passes P, so the next write-through
      // moves the row to GRACE and takes its row lock.
      const periodEndsAt = new Date(T0.getTime() + 10 * DAY_MS);
      await ctx.owner.subscription.update({
        where: { companyId },
        data: { status: 'ACTIVE', planId: 'BASIC', interval: 'MONTHLY', periodEndsAt, trialEndsAt: null, graceEndsAt: null },
      });
      const inv = await checkout();
      await pay(inv.id).expect(200);
      ctx.clock.set(new Date(periodEndsAt.getTime() + DAY_MS));
      const raw = webhookBody({ reference: refOf(inv.id, 1), amountKes: inv.amountKes });

      const warn = jest.spyOn(Logger.prototype, 'warn');
      try {
        const [hook, write] = await raceOnCompanyLock({
          owner: ctx.owner,
          companyId,
          waiters: 2,
          // The webhook queues on the company lock FIRST; then the write request's gate writes the
          // subscription row through and queues behind it. With applyPayment resolving the
          // subscription only after the company lock, the webhook would then wait on the row the
          // write holds, while the write waits on the company lock the webhook holds: 40P01.
          fire: async () => {
            const hookP = postWebhook(raw).then((r) => r);
            await waitForLockWaiters(1);
            const writeP = auth(http().post('/projects')).send({ name: 'Racing site' }).then((r) => r);
            return Promise.all([hookP, writeP]);
          },
        });
        expect(hook.status).toBe(200);
        expect(write.status).toBe(201);
        const retried = warn.mock.calls.some((call) => /deadlock/i.test(String(call[0])));
        expect(retried).toBe(false);
      } finally {
        warn.mockRestore();
      }
      expect(await invoice(inv.id)).toMatchObject({ status: 'PAID' });
      expect(await sub()).toMatchObject({ status: 'ACTIVE' });
    });
  });

  /** Polls pg_stat_activity until `n` backends are blocked on a lock (see helpers/company-lock.ts). */
  async function waitForLockWaiters(n: number): Promise<void> {
    const start = Date.now();
    for (;;) {
      const rows = await ctx.owner.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock' AND query NOT LIKE '%pg_stat_activity%'`;
      if ((rows[0]?.n ?? 0n) >= BigInt(n)) return;
      if (Date.now() - start > 5_000) throw new Error(`no ${n} lock waiters`);
      await new Promise((r) => setTimeout(r, 20));
    }
  }
});

describe('payments with no fake provider (D-052)', () => {
  let ctx: TestApp;
  let saved: string | undefined;

  beforeAll(async () => {
    // Jest shares one process across spec files: restore the provider afterwards.
    saved = process.env.PAYMENT_PROVIDER;
    delete process.env.PAYMENT_PROVIDER;
    resetEnvCache();
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.close();
    if (saved === undefined) delete process.env.PAYMENT_PROVIDER;
    else process.env.PAYMENT_PROVIDER = saved;
    resetEnvCache();
  });

  it('POST /billing/fake/complete is 404 and the pay endpoint is PAYMENT_PROVIDER_UNAVAILABLE', async () => {
    await resetDb(ctx);
    const http = () => request(ctx.app.getHttpServer());
    await http().post('/billing/fake/complete').send({ ref: 'rsd_x_1' }).expect(404);
    await http().post('/billing/webhooks/fake').set('content-type', 'application/json').send('{}').expect(404);

    const email = 'founder@nopay.test';
    await http().post('/auth/signup').send({ companyName: 'No Pay Co', name: 'Founder', email, password: PASSWORD, locale: 'en' }).expect(201);
    const login = await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: DEVICE }).expect(200);
    const token: string = login.body.accessToken;
    const inv = await http().post('/billing/checkout').set('Authorization', `Bearer ${token}`).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201);
    const res = await http().post(`/billing/invoices/${inv.body.id}/pay`).set('Authorization', `Bearer ${token}`).send({ method: 'CARD' }).expect(503);
    expect(res.body.code).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
  });
});
