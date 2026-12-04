import request from 'supertest';
import {
  addInterval,
  billingPlanSchema,
  billingQuoteSchema,
  billingSummarySchema,
  DAY_MS,
  ERROR_CODES,
  invoiceSchema,
  Role,
  TRIAL_DAYS,
  type RoleValue,
} from '@raseed/shared';
import { BillingService, type PaymentInput } from '../src/billing/billing.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { raceOnCompanyLock } from './helpers/company-lock';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const DEVICE = 'device-billing';
const T0 = new Date('2027-03-01T08:00:00.000Z');

describe('billing: quotes, invoices, checkout, upgrade, downgrade, extra seats, cancellation (D-050, D-051)', () => {
  let ctx: TestApp;
  let billing: BillingService;
  let prisma: PrismaService;
  let companyId: string;
  let founderId: string;
  let tokens: Record<RoleValue, string>;
  let trialEndsAt: Date;

  const http = () => request(ctx.app.getHttpServer());
  const auth = (r: request.Test, token = tokens.MANAGEMENT) => r.set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    ctx = await createTestApp();
    billing = ctx.app.get(BillingService);
    prisma = ctx.app.get(PrismaService);
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    ctx.clock.set(T0);
    const email = 'founder@billing.test';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Billing Co', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    companyId = signup.body.company.id;
    founderId = signup.body.user.id;
    const login = await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: DEVICE }).expect(200);
    const founder: string = login.body.accessToken;
    trialEndsAt = (await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } })).trialEndsAt!;

    const userFor = async (role: RoleValue) => {
      const user = await ctx.owner.user.create({
        data: {
          companyId,
          role,
          name: `${role} user`,
          email: `${role.toLowerCase()}@billing.test`,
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

  /** Task 5 wires webhooks and manual payments; until then the e2e calls the service in a tenant transaction. */
  const pay = (invoiceId: string, amountKes: number, extra: Partial<PaymentInput> = {}) =>
    prisma.runInTenant({ companyId, userId: founderId, role: Role.MANAGEMENT, homeProjectId: null }, () =>
      billing.applyPayment(invoiceId, { amountKes, method: 'MPESA', paidAt: ctx.clock.now(), ...extra }),
    );

  const sub = () => ctx.owner.subscription.findFirstOrThrow({ where: { companyId } });
  const invoice = (id: string) => ctx.owner.invoice.findUniqueOrThrow({ where: { id } });
  const audits = (action: string) => ctx.owner.auditLog.findMany({ where: { companyId, action }, orderBy: { at: 'asc' } });
  const setActive = (planId: string, periodEndsAt: Date, interval: 'MONTHLY' | 'ANNUAL' = 'MONTHLY') =>
    ctx.owner.subscription.update({
      where: { companyId },
      data: { status: 'ACTIVE', planId, interval, periodEndsAt, trialEndsAt: null, graceEndsAt: null },
    });
  const makeProject = (name: string, extra: { extraSeats?: number; status?: 'ACTIVE' | 'ARCHIVED' } = {}) =>
    ctx.owner.project.create({ data: { companyId, name, ...extra } });

  const checkout = async (planId: string, interval = 'MONTHLY') => {
    const res = await auth(http().post('/billing/checkout')).send({ planId, interval }).expect(201);
    return invoiceSchema.parse(res.body);
  };

  describe('reading', () => {
    it('GET /billing/plans is open to every role and lists the database price list', async () => {
      for (const role of Object.values(Role)) {
        const res = await auth(http().get('/billing/plans'), tokens[role]).expect(200);
        const plans = res.body.plans.map((p: unknown) => billingPlanSchema.parse(p));
        expect(plans.map((p: { id: string }) => p.id)).toEqual(['BASIC', 'PROFESSIONAL', 'ENTERPRISE']);
        expect(plans[0]).toMatchObject({ monthlyPriceKes: 10_000, annualPriceKes: 100_000, extraSeatPriceKes: 2_000 });
      }
    });

    it('GET /billing/summary gives the resolved status, plan, usage and open invoices; MANAGEMENT only', async () => {
      const p = await makeProject('Site A', { extraSeats: 1 });
      await checkout('BASIC');
      const res = await auth(http().get('/billing/summary')).expect(200);
      const summary = billingSummarySchema.parse(res.body);
      expect(summary.subscription).toMatchObject({ status: 'TRIALING', planId: 'BASIC', writable: true, exportUsed: false });
      expect(summary.usage.projects).toEqual({ used: 1, max: 1 });
      expect(summary.usage.seats).toEqual([{ projectId: p.id, name: 'Site A', used: 0, total: 4, extraSeats: 1 }]);
      expect(summary.openInvoices).toHaveLength(1);
      await auth(http().get('/billing/summary'), tokens.STORES_MANAGER).expect(403);
    });

    it('GET /billing/quote prices without creating an invoice, and agrees with the checkout', async () => {
      await makeProject('Site A', { extraSeats: 2 });
      const res = await auth(http().get('/billing/quote?kind=SUBSCRIPTION&planId=BASIC&interval=ANNUAL')).expect(200);
      const quote = billingQuoteSchema.parse(res.body);
      expect(quote).toMatchObject({ kind: 'SUBSCRIPTION', amountKes: 100_000 + 2 * 2_000 * 12, planId: 'BASIC', interval: 'ANNUAL' });
      expect(quote.periodStartsAt).toBe(trialEndsAt.toISOString());
      expect(await ctx.owner.invoice.count({ where: { companyId } })).toBe(0);
      expect((await checkout('BASIC', 'ANNUAL')).amountKes).toBe(quote.amountKes);
      await auth(http().get('/billing/quote?kind=EXTRA_SEAT')).expect(422);
    });

    it('GET /billing/invoices lists newest first; GET /billing/invoices/:id finds one; a foreign id is 404', async () => {
      const first = await checkout('BASIC');
      const second = await checkout('PROFESSIONAL');
      const list = await auth(http().get('/billing/invoices')).expect(200);
      expect(list.body.invoices.map((i: { id: string }) => i.id)).toEqual([second.id, first.id]);
      expect(list.body.invoices[1]).toMatchObject({ status: 'VOID', displayNumber: 'INV-000001' });
      const one = await auth(http().get(`/billing/invoices/${second.id}`)).expect(200);
      expect(invoiceSchema.parse(one.body)).toMatchObject({ id: second.id, number: 2, displayNumber: 'INV-000002', status: 'OPEN' });
      await auth(http().get('/billing/invoices/00000000-0000-4000-8000-000000000000')).expect(404);
    });
  });

  describe('checkout and applyPayment (SUBSCRIPTION)', () => {
    it('trial day 3: the invoice is BASIC monthly; payment makes it ACTIVE from the trial end + 1 month', async () => {
      ctx.clock.set(new Date(T0.getTime() + 3 * DAY_MS));
      const inv = await checkout('BASIC');
      expect(inv).toMatchObject({ kind: 'SUBSCRIPTION', status: 'OPEN', amountKes: 10_000, number: 1, displayNumber: 'INV-000001' });
      expect(inv.createdAt).toBe(ctx.clock.now().toISOString());

      const outcome = await pay(inv.id, 10_000);
      expect(outcome).toMatchObject({ outcome: 'APPLIED', invoiceId: inv.id });
      expect(await sub()).toMatchObject({
        status: 'ACTIVE',
        planId: 'BASIC',
        interval: 'MONTHLY',
        periodEndsAt: addInterval(trialEndsAt, 'MONTHLY'),
        graceEndsAt: null,
      });
      expect(await invoice(inv.id)).toMatchObject({ status: 'PAID', paidAt: ctx.clock.now() });
      expect(await ctx.owner.payment.count({ where: { companyId, invoiceId: inv.id } })).toBe(1);
      for (const action of ['INVOICE_CREATED', 'PAYMENT_RECORDED', 'INVOICE_PAID', 'SUBSCRIPTION_RENEWED']) {
        expect({ action, n: (await audits(action)).length }).toEqual({ action, n: 1 });
      }
      expect((await audits('PAYMENT_RECORDED'))[0]!.actorId).toBeNull();
      expect(await ctx.owner.company.findUniqueOrThrow({ where: { id: companyId } })).toMatchObject({ nextInvoiceNumber: 2 });
    });

    it('the checkout prices active projects extra seats; archived projects are not billed', async () => {
      await ctx.owner.subscription.update({ where: { companyId }, data: { planId: 'PROFESSIONAL' } });
      await makeProject('Site A', { extraSeats: 2 });
      await makeProject('Site B', { extraSeats: 5, status: 'ARCHIVED' });
      expect((await checkout('PROFESSIONAL')).amountKes).toBe(18_000 + 2 * 2_000);
    });

    it('missed renewal: GRACE, checkout, pay: the period continues from the missed end', async () => {
      const missed = new Date(T0.getTime() + 2 * DAY_MS);
      await setActive('BASIC', missed);
      ctx.clock.set(new Date(missed.getTime() + 2 * DAY_MS));
      const inv = await checkout('BASIC');
      expect((await sub()).status).toBe('GRACE');
      expect(await pay(inv.id, 10_000)).toMatchObject({ outcome: 'APPLIED' });
      expect(await sub()).toMatchObject({ status: 'ACTIVE', periodEndsAt: addInterval(missed, 'MONTHLY'), graceEndsAt: null });
    });

    it('READ_ONLY: the checkout is allowed, and the paid period starts now', async () => {
      const missed = new Date(T0.getTime() + 2 * DAY_MS);
      await setActive('BASIC', missed);
      ctx.clock.set(new Date(missed.getTime() + 6 * DAY_MS));
      const inv = await checkout('BASIC');
      expect((await sub()).status).toBe('READ_ONLY');
      expect(await pay(inv.id, 10_000)).toMatchObject({ outcome: 'APPLIED' });
      expect(await sub()).toMatchObject({ status: 'ACTIVE', periodEndsAt: addInterval(ctx.clock.now(), 'MONTHLY') });
    });

    it('ACTIVE early renewal: the next period starts at the current end; the interval may change; the plan may not', async () => {
      const end = new Date(T0.getTime() + 10 * DAY_MS);
      await setActive('BASIC', end);
      const refused = await auth(http().post('/billing/checkout')).send({ planId: 'PROFESSIONAL', interval: 'MONTHLY' }).expect(409);
      expect(refused.body).toMatchObject({ code: ERROR_CODES.BILLING_ACTION_UNAVAILABLE, details: { status: 'ACTIVE' } });
      const inv = await checkout('BASIC', 'ANNUAL');
      expect(inv.amountKes).toBe(100_000);
      await pay(inv.id, 100_000);
      expect(await sub()).toMatchObject({ status: 'ACTIVE', interval: 'ANNUAL', periodEndsAt: addInterval(end, 'ANNUAL') });
    });

    describe('Review Focus 2: the start is recomputed at payment', () => {
      it('quoted in GRACE, paid after grace ended: the period starts now, not at the missed end', async () => {
        const missed = new Date(T0.getTime() + 2 * DAY_MS);
        await setActive('BASIC', missed);
        ctx.clock.set(new Date(missed.getTime() + 4 * DAY_MS));
        const inv = await checkout('BASIC');
        ctx.clock.set(new Date(missed.getTime() + 6 * DAY_MS));
        await pay(inv.id, 10_000);
        expect(await sub()).toMatchObject({ status: 'ACTIVE', periodEndsAt: addInterval(ctx.clock.now(), 'MONTHLY') });
      });

      it('quoted in the trial, paid after the trial ended: the period starts now', async () => {
        ctx.clock.set(new Date(T0.getTime() + 3 * DAY_MS));
        const inv = await checkout('BASIC');
        ctx.clock.set(new Date(trialEndsAt.getTime() + DAY_MS));
        await pay(inv.id, 10_000);
        expect(await sub()).toMatchObject({ status: 'ACTIVE', periodEndsAt: addInterval(ctx.clock.now(), 'MONTHLY') });
      });
    });

    it('a short payment is recorded and left unapplied; the invoice stays open', async () => {
      const inv = await checkout('BASIC');
      expect(await pay(inv.id, 9_999)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'SHORT_PAYMENT' });
      expect((await invoice(inv.id)).status).toBe('OPEN');
      expect((await sub()).status).toBe('TRIALING');
      expect(await ctx.owner.payment.count({ where: { companyId } })).toBe(1);
      expect(await audits('PAYMENT_UNAPPLIED')).toHaveLength(1);
    });

    it('a smaller plan at checkout must fit (D-051), and is re-checked at payment', async () => {
      await ctx.owner.subscription.update({ where: { companyId }, data: { planId: 'PROFESSIONAL' } });
      await makeProject('Site A');
      await makeProject('Site B');
      const res = await auth(http().post('/billing/checkout')).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(409);
      expect(res.body).toMatchObject({ code: ERROR_CODES.PLAN_DOWNGRADE_BLOCKED, details: { activeProjects: 2, maxProjects: 1 } });

      await ctx.owner.project.updateMany({ where: { companyId, name: 'Site B' }, data: { status: 'ARCHIVED' } });
      const inv = await checkout('BASIC');
      // A project appears between quote and payment (the trial plan still allows it): the payment does not apply.
      await makeProject('Site D');
      expect(await pay(inv.id, 10_000)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'PLAN_DOWNGRADE_BLOCKED' });
      expect((await sub()).planId).toBe('PROFESSIONAL');
    });
  });

  describe('A3: a quote never pays for more than it priced', () => {
    it('trial: checkout, raise seats (voids the invoice), pay the old invoice: unapplied; the new checkout prices the seats', async () => {
      const p = await makeProject('Site A');
      const old = await checkout('BASIC');
      await auth(http().patch(`/projects/${p.id}`)).send({ extraSeats: 2 }).expect(200);
      expect(await invoice(old.id)).toMatchObject({ status: 'VOID' });
      const voided = await audits('INVOICE_VOIDED');
      expect(voided).toHaveLength(1);
      expect(voided[0]!.after).toMatchObject({ reason: 'EXTRA_SEATS_CHANGED' });

      expect(await pay(old.id, 10_000)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'INVOICE_NOT_OPEN' });
      expect((await sub()).status).toBe('TRIALING');
      expect((await checkout('BASIC')).amountKes).toBe(14_000);
    });

    it('archiving a project voids the open SUBSCRIPTION invoice', async () => {
      await ctx.owner.subscription.update({ where: { companyId }, data: { planId: 'PROFESSIONAL' } });
      await makeProject('Site A');
      const b = await makeProject('Site B', { extraSeats: 1 });
      const inv = await checkout('PROFESSIONAL');
      await auth(http().post(`/projects/${b.id}/archive`)).expect(201);
      expect((await invoice(inv.id)).status).toBe('VOID');
      expect((await audits('INVOICE_VOIDED'))[0]!.after).toMatchObject({ reason: 'PROJECT_ARCHIVED' });
    });

    it('a trial plan change voids the open SUBSCRIPTION invoice', async () => {
      const inv = await checkout('BASIC');
      await auth(http().post('/billing/plan')).send({ planId: 'PROFESSIONAL' }).expect(200);
      expect((await invoice(inv.id)).status).toBe('VOID');
    });

    it('an invoice whose price rose under it (seats raised directly) is recorded unapplied with quoted and required', async () => {
      const p = await makeProject('Site A');
      const inv = await checkout('BASIC');
      await ctx.owner.project.update({ where: { id: p.id }, data: { extraSeats: 1 } });
      expect(await pay(inv.id, 10_000)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'PRICE_CHANGED' });
      expect((await audits('PAYMENT_UNAPPLIED'))[0]!.after).toMatchObject({ reason: 'PRICE_CHANGED', quoted: 10_000, required: 12_000 });
    });
  });

  describe('upgrade', () => {
    it('ACTIVE mid-period: the difference for the rest of the period; paying applies the plan', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
      const res = await auth(http().post('/billing/upgrade')).send({ planId: 'PROFESSIONAL' }).expect(201);
      const inv = invoiceSchema.parse(res.body);
      expect(inv).toMatchObject({ kind: 'UPGRADE', amountKes: 4_000 });
      await pay(inv.id, 4_000);
      expect((await sub()).planId).toBe('PROFESSIONAL');
      expect((await audits('SUBSCRIPTION_PLAN_CHANGED'))[0]!.after).toMatchObject({ planId: 'PROFESSIONAL' });
    });

    it('Review Focus 4: a second quote voids the first; paying the first records the payment, changes no plan', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
      const first = invoiceSchema.parse((await auth(http().post('/billing/upgrade')).send({ planId: 'PROFESSIONAL' }).expect(201)).body);
      const second = invoiceSchema.parse((await auth(http().post('/billing/upgrade')).send({ planId: 'ENTERPRISE' }).expect(201)).body);
      expect((await invoice(first.id)).status).toBe('VOID');
      expect(await pay(first.id, first.amountKes)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'INVOICE_NOT_OPEN' });
      expect((await sub()).planId).toBe('BASIC');
      expect(await ctx.owner.payment.count({ where: { companyId, invoiceId: first.id } })).toBe(1);
      expect(await audits('PAYMENT_UNAPPLIED')).toHaveLength(1);
      await pay(second.id, second.amountKes);
      expect((await sub()).planId).toBe('ENTERPRISE');
    });

    it('Review Focus 4: a downgrade between quote and payment leaves the upgrade unapplied', async () => {
      await setActive('PROFESSIONAL', new Date(T0.getTime() + 15 * DAY_MS));
      const inv = invoiceSchema.parse((await auth(http().post('/billing/upgrade')).send({ planId: 'ENTERPRISE' }).expect(201)).body);
      await auth(http().post('/billing/plan')).send({ planId: 'BASIC' }).expect(200);
      expect(await pay(inv.id, inv.amountKes)).toMatchObject({ outcome: 'UNAPPLIED' });
      expect((await sub()).planId).toBe('BASIC');
    });

    it('refuses a plan that is not larger', async () => {
      await setActive('PROFESSIONAL', new Date(T0.getTime() + 15 * DAY_MS));
      const res = await auth(http().post('/billing/upgrade')).send({ planId: 'BASIC' }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.BILLING_ACTION_UNAVAILABLE);
    });

    it('GRACE: refused SUBSCRIPTION_RENEWAL_DUE; READ_ONLY: refused by the read-only gate first', async () => {
      const missed = new Date(T0.getTime() + 2 * DAY_MS);
      await setActive('BASIC', missed);
      ctx.clock.set(new Date(missed.getTime() + DAY_MS));
      const grace = await auth(http().post('/billing/upgrade')).send({ planId: 'PROFESSIONAL' }).expect(409);
      expect(grace.body).toEqual({ code: ERROR_CODES.SUBSCRIPTION_RENEWAL_DUE, details: { status: 'GRACE' } });
      ctx.clock.set(new Date(missed.getTime() + 6 * DAY_MS));
      const ro = await auth(http().post('/billing/upgrade')).send({ planId: 'PROFESSIONAL' }).expect(403);
      expect(ro.body.code).toBe(ERROR_CODES.SUBSCRIPTION_READ_ONLY);
    });
  });

  describe('plan change: trial switch and downgrade (D-051)', () => {
    it('trial: any plan, free, no invoice', async () => {
      const res = await auth(http().post('/billing/plan')).send({ planId: 'ENTERPRISE' }).expect(200);
      expect(billingSummarySchema.parse(res.body).subscription.planId).toBe('ENTERPRISE');
      expect(await ctx.owner.invoice.count({ where: { companyId } })).toBe(0);
      expect((await audits('SUBSCRIPTION_PLAN_CHANGED'))[0]!.after).toMatchObject({ planId: 'ENTERPRISE' });
    });

    it('downgrade is refused with the project list, then allowed after archiving', async () => {
      await setActive('PROFESSIONAL', new Date(T0.getTime() + 15 * DAY_MS));
      const a = await makeProject('Site A');
      const b = await makeProject('Site B');
      const res = await auth(http().post('/billing/plan')).send({ planId: 'BASIC' }).expect(409);
      expect(res.body).toEqual({
        code: ERROR_CODES.PLAN_DOWNGRADE_BLOCKED,
        details: {
          activeProjects: 2,
          maxProjects: 1,
          projects: [
            { id: a.id, name: 'Site A' },
            { id: b.id, name: 'Site B' },
          ],
          seatOverflows: [],
        },
      });
      expect((await sub()).planId).toBe('PROFESSIONAL');

      await auth(http().post(`/projects/${b.id}/archive`)).expect(201);
      await auth(http().post('/billing/plan')).send({ planId: 'BASIC' }).expect(200);
      expect(await sub()).toMatchObject({ planId: 'BASIC', status: 'ACTIVE' });
    });

    it('ACTIVE: a larger plan is an upgrade, not a plan change', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
      const res = await auth(http().post('/billing/plan')).send({ planId: 'PROFESSIONAL' }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.BILLING_ACTION_UNAVAILABLE);
    });
  });

  describe('extra seats', () => {
    it('trial: a PATCH raise is allowed', async () => {
      const p = await makeProject('Site A');
      await auth(http().patch(`/projects/${p.id}`)).send({ extraSeats: 3 }).expect(200);
      expect((await ctx.owner.project.findUniqueOrThrow({ where: { id: p.id } })).extraSeats).toBe(3);
    });

    it('ACTIVE: a PATCH raise is refused EXTRA_SEATS_PAYMENT_REQUIRED; a reduction stays on PATCH', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
      const p = await makeProject('Site A', { extraSeats: 2 });
      const res = await auth(http().patch(`/projects/${p.id}`)).send({ extraSeats: 3 }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.EXTRA_SEATS_PAYMENT_REQUIRED);
      expect((await ctx.owner.project.findUniqueOrThrow({ where: { id: p.id } })).extraSeats).toBe(2);
      await auth(http().patch(`/projects/${p.id}`)).send({ extraSeats: 1 }).expect(200);
    });

    it('ACTIVE: purchase, pay: extraSeats goes up and EXTRA_SEATS_PURCHASED is audited', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
      const p = await makeProject('Site A', { extraSeats: 1 });
      const res = await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 2 }).expect(201);
      const inv = invoiceSchema.parse(res.body);
      expect(inv).toMatchObject({ kind: 'EXTRA_SEAT', amountKes: 2_000 }); // 2 x 2000 x 15/30
      expect(await pay(inv.id, 2_000)).toMatchObject({ outcome: 'APPLIED' });
      expect((await ctx.owner.project.findUniqueOrThrow({ where: { id: p.id } })).extraSeats).toBe(3);
      expect((await audits('EXTRA_SEATS_PURCHASED'))[0]!.after).toMatchObject({ projectId: p.id, extraSeats: 3 });
    });

    it('a purchase for a project archived before payment is unapplied', async () => {
      await setActive('PROFESSIONAL', new Date(T0.getTime() + 15 * DAY_MS));
      const p = await makeProject('Site A');
      const inv = invoiceSchema.parse((await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 1 }).expect(201)).body);
      await ctx.owner.project.update({ where: { id: p.id }, data: { status: 'ARCHIVED' } });
      expect(await pay(inv.id, inv.amountKes)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'PROJECT_NOT_ACTIVE' });
    });

    it('trial: the purchase route is not the way (seats are free); GRACE: renewal due', async () => {
      const p = await makeProject('Site A');
      const trial = await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 1 }).expect(409);
      expect(trial.body.code).toBe(ERROR_CODES.BILLING_ACTION_UNAVAILABLE);
      const missed = new Date(T0.getTime() + DAY_MS);
      await setActive('BASIC', missed);
      ctx.clock.set(new Date(missed.getTime() + DAY_MS));
      const grace = await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 1 }).expect(409);
      expect(grace.body.code).toBe(ERROR_CODES.SUBSCRIPTION_RENEWAL_DUE);
    });
  });

  describe('cancellation and the export request', () => {
    it('cancel: CANCELLED now, open invoices voided, writes refused; a later checkout restores ACTIVE from now', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
      const inv = await checkout('BASIC');
      await auth(http().post('/billing/cancel')).send({}).expect(422);
      const res = await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
      expect(billingSummarySchema.parse(res.body).subscription).toMatchObject({ status: 'CANCELLED', writable: false });
      expect(await sub()).toMatchObject({ status: 'CANCELLED', cancelledAt: ctx.clock.now() });
      expect((await invoice(inv.id)).status).toBe('VOID');
      expect(await audits('SUBSCRIPTION_CANCELLED')).toHaveLength(1);

      const write = await auth(http().post('/projects')).send({ name: 'New site' }).expect(403);
      expect(write.body.code).toBe(ERROR_CODES.SUBSCRIPTION_READ_ONLY);
      await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(409);

      const again = await checkout('BASIC');
      await pay(again.id, 10_000);
      expect(await sub()).toMatchObject({ status: 'ACTIVE', periodEndsAt: addInterval(ctx.clock.now(), 'MONTHLY') });
    });

    it('export request: CANCELLED only, once; refused once the export was used', async () => {
      const notCancelled = await auth(http().post('/billing/export-request')).send({}).expect(409);
      expect(notCancelled.body.code).toBe(ERROR_CODES.BILLING_ACTION_UNAVAILABLE);
      await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);

      const res = await auth(http().post('/billing/export-request')).send({}).expect(200);
      expect(billingSummarySchema.parse(res.body).subscription.exportRequestedAt).toBe(ctx.clock.now().toISOString());
      const twice = await auth(http().post('/billing/export-request')).send({}).expect(409);
      expect(twice.body.code).toBe(ERROR_CODES.EXPORT_ALREADY_REQUESTED);
      expect(await audits('EXPORT_REQUESTED')).toHaveLength(1);

      await ctx.owner.subscription.update({ where: { companyId }, data: { exportUsed: true, exportRequestedAt: null } });
      const used = await auth(http().post('/billing/export-request')).send({}).expect(409);
      expect(used.body.code).toBe(ERROR_CODES.EXPORT_ALREADY_USED);
    });
  });

  it('every billing write is MANAGEMENT only: 403 for the other roles', async () => {
    const writes: [string, object][] = [
      ['/billing/checkout', { planId: 'BASIC', interval: 'MONTHLY' }],
      ['/billing/upgrade', { planId: 'PROFESSIONAL' }],
      ['/billing/extra-seats', { projectId: '00000000-0000-4000-8000-000000000000', qty: 1 }],
      ['/billing/plan', { planId: 'PROFESSIONAL' }],
      ['/billing/cancel', { confirm: true }],
      ['/billing/export-request', {}],
    ];
    const wrong: string[] = [];
    for (const role of [Role.STORES_MANAGER, Role.STOREKEEPER, Role.ACCOUNTANT]) {
      for (const [path, body] of writes) {
        const res = await auth(http().post(path), tokens[role]).send(body);
        if (res.status !== 403 || res.body.code !== ERROR_CODES.FORBIDDEN) wrong.push(`${role} ${path} -> ${res.status}`);
      }
      for (const path of ['/billing/summary', '/billing/invoices', '/billing/quote?kind=UPGRADE&planId=ENTERPRISE']) {
        const res = await auth(http().get(path), tokens[role]);
        if (res.status !== 403) wrong.push(`${role} GET ${path} -> ${res.status}`);
      }
    }
    expect(wrong).toEqual([]);
    expect((await sub()).status).toBe('TRIALING');
  });

  describe('Review Focus 3: replays and races, serialised by the company lock', () => {
    it('the same provider event twice records one payment and applies once', async () => {
      const inv = await checkout('BASIC');
      const event = { provider: 'mpesa', providerEventId: 'evt-1', providerRef: 'ref-1' };
      expect(await pay(inv.id, 10_000, event)).toMatchObject({ outcome: 'APPLIED' });
      expect(await pay(inv.id, 10_000, event)).toMatchObject({ outcome: 'DUPLICATE' });
      expect(await ctx.owner.payment.count({ where: { companyId } })).toBe(1);
      expect(await audits('SUBSCRIPTION_RENEWED')).toHaveLength(1);
    });

    it('two concurrent payments for one invoice: one applied, the other recorded unapplied', async () => {
      const inv = await checkout('BASIC');
      const results = await raceOnCompanyLock({
        owner: ctx.owner,
        companyId,
        waiters: 2,
        fire: () => Promise.all([pay(inv.id, 10_000, { provider: 'mpesa', providerEventId: 'evt-a' }), pay(inv.id, 10_000, { provider: 'mpesa', providerEventId: 'evt-b' })]),
      });
      expect(results.map((r) => r.outcome).sort()).toEqual(['APPLIED', 'UNAPPLIED']);
      expect(await ctx.owner.payment.count({ where: { companyId } })).toBe(2);
      expect(await audits('SUBSCRIPTION_RENEWED')).toHaveLength(1);
      expect((await sub()).periodEndsAt).toEqual(addInterval(trialEndsAt, 'MONTHLY'));
    });

    it('the same event racing itself: one payment row, one applied, one duplicate', async () => {
      const inv = await checkout('BASIC');
      const event = { provider: 'mpesa', providerEventId: 'evt-same' };
      const results = await raceOnCompanyLock({
        owner: ctx.owner,
        companyId,
        waiters: 2,
        fire: () => Promise.all([pay(inv.id, 10_000, event), pay(inv.id, 10_000, event)]),
      });
      expect(results.map((r) => r.outcome).sort()).toEqual(['APPLIED', 'DUPLICATE']);
      expect(await ctx.owner.payment.count({ where: { companyId } })).toBe(1);
    });
  });

  it('trial length sanity: the fixture trial ends 7 days after T0', () => {
    expect(trialEndsAt.getTime()).toBe(T0.getTime() + TRIAL_DAYS * DAY_MS);
  });
});
