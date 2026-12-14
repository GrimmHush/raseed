import request from 'supertest';
import {
  billingQuoteSchema,
  billingSummarySchema,
  DAY_MS,
  ERROR_CODES,
  invoiceSchema,
  Role,
  type RoleValue,
} from '@raseed/shared';
import { BillingService, type PaymentInput } from '../src/billing/billing.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { raceOnCompanyLock } from './helpers/company-lock';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const DEVICE = 'device-extra-projects';
const T0 = new Date('2027-03-01T08:00:00.000Z');

/**
 * M8 Task 4 (R1, R2, R4, R5): extra projects are bought on every plan (`POST /billing/extra-projects`, an
 * EXTRA_PROJECT invoice), set freely in the trial and lowered at any time while they fit
 * (`PUT /billing/extra-projects`), billed in every renewal, and carried across plan changes.
 * Prices come from the seeded `plans` rows: 5,000 KES a month per extra project on every plan.
 */
describe('billing: extra projects (M8 R1-R5)', () => {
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
    const email = 'founder@extra-projects.test';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Extra Projects Co', name: 'Founder', email, password: PASSWORD, locale: 'en' })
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
          email: `${role.toLowerCase()}@extra-projects.test`,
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

  /** A payment through the service, in a tenant transaction (as `billing.e2e-spec.ts`). */
  const payDirect = (invoiceId: string, amountKes: number, extra: Partial<PaymentInput> = {}) =>
    prisma.runInTenant({ companyId, userId: founderId, role: Role.MANAGEMENT, homeProjectId: null }, () =>
      billing.applyPayment(invoiceId, { amountKes, method: 'MPESA', paidAt: ctx.clock.now(), ...extra }),
    );
  /** A payment through the pay endpoint and the fake provider's webhook path (D-052). */
  const payViaFakeWebhook = async (invoiceId: string) => {
    await auth(http().post(`/billing/invoices/${invoiceId}/pay`)).send({ method: 'CARD' }).expect(200);
    const ref = (await ctx.owner.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).providerRef!;
    const res = await http().post('/billing/fake/complete').send({ ref }).expect(200);
    return res.body as { outcome: string };
  };

  const sub = () => ctx.owner.subscription.findFirstOrThrow({ where: { companyId } });
  const invoice = (id: string) => ctx.owner.invoice.findUniqueOrThrow({ where: { id } });
  const audits = (action: string) => ctx.owner.auditLog.findMany({ where: { companyId, action }, orderBy: { at: 'asc' } });
  const setActive = (planId: string, periodEndsAt: Date, interval: 'MONTHLY' | 'ANNUAL' = 'MONTHLY', extraProjects?: number) =>
    ctx.owner.subscription.update({
      where: { companyId },
      data: { status: 'ACTIVE', planId, interval, periodEndsAt, trialEndsAt: null, graceEndsAt: null, ...(extraProjects !== undefined ? { extraProjects } : {}) },
    });
  const setExtraProjects = (extraProjects: number) => ctx.owner.subscription.update({ where: { companyId }, data: { extraProjects } });
  const makeProjects = async (n: number) => {
    const ids: string[] = [];
    for (let i = 0; i < n; i++) ids.push((await ctx.owner.project.create({ data: { companyId, name: `Site ${i + 1}` } })).id);
    return ids;
  };
  const archive = (id: string) => ctx.owner.project.update({ where: { id }, data: { status: 'ARCHIVED' } });
  const quote = async (query: string) => billingQuoteSchema.parse((await auth(http().get(`/billing/quote?${query}`)).expect(200)).body);
  const purchase = (qty: number) => auth(http().post('/billing/extra-projects')).send({ qty });
  const setCount = (extraProjects: number, token = tokens.MANAGEMENT) => auth(http().put('/billing/extra-projects'), token).send({ extraProjects });

  describe('buying extra projects (ACTIVE)', () => {
    it('ENTERPRISE monthly, 15 days left: qty 2 costs 5,000; paid via the fake webhook, extraProjects is 2 and the renewal is 40,000', async () => {
      await setActive('ENTERPRISE', new Date(T0.getTime() + 15 * DAY_MS));
      const q = await quote('kind=EXTRA_PROJECT&qty=2');
      expect(q).toMatchObject({ kind: 'EXTRA_PROJECT', amountKes: 5_000, planId: 'ENTERPRISE', interval: 'MONTHLY', periodStartsAt: null });
      expect(await ctx.owner.invoice.count({ where: { companyId } })).toBe(0);

      const inv = invoiceSchema.parse((await purchase(2).expect(201)).body);
      expect(inv).toMatchObject({ kind: 'EXTRA_PROJECT', status: 'OPEN', amountKes: 5_000 });
      // M15 (D-117): the quote names the plan_prices row it used, the ENTERPRISE baseline.
      const baseline = await ctx.owner.planPrice.findFirstOrThrow({ where: { planId: 'ENTERPRISE', effectiveFrom: new Date(0) } });
      expect(inv.effect).toEqual({ qty: 2, planId: 'ENTERPRISE', interval: 'MONTHLY', periodEndsAt: new Date(T0.getTime() + 15 * DAY_MS).toISOString(), priceId: baseline.id });

      expect(await payViaFakeWebhook(inv.id)).toEqual({ outcome: 'APPLIED' });
      expect(await invoice(inv.id)).toMatchObject({ status: 'PAID' });
      expect((await sub()).extraProjects).toBe(2);
      const [bought] = await audits('EXTRA_PROJECTS_PURCHASED');
      expect(bought!.before).toEqual({ extraProjects: 0 });
      expect(bought!.after).toMatchObject({ extraProjects: 2, qty: 2, invoiceId: inv.id });

      expect((await quote('kind=SUBSCRIPTION&planId=ENTERPRISE&interval=MONTHLY')).amountKes).toBe(40_000);
      const summary = billingSummarySchema.parse((await auth(http().get('/billing/summary')).expect(200)).body);
      expect(summary.subscription.extraProjects).toBe(2);
      expect(summary.usage.projects).toEqual({ used: 0, max: 7 });
    });

    it('BASIC monthly, 15 days left: qty 1 is a 2,500 invoice, and paying it lets the company add a 2nd project', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
      // The founder's home is Site 1, so creating projects reassigns nobody (a fresh login carries it).
      const [site1] = await makeProjects(1);
      await ctx.owner.user.update({ where: { id: founderId }, data: { homeProjectId: site1 } });
      const relogin = await http().post('/auth/login').send({ identifier: 'founder@extra-projects.test', password: PASSWORD, deviceId: DEVICE }).expect(200);
      tokens.MANAGEMENT = relogin.body.accessToken;
      const refused = await auth(http().post('/projects')).send({ name: 'Site 2' }).expect(409);
      expect(refused.body.code).toBe(ERROR_CODES.PLAN_PROJECT_LIMIT);

      const inv = invoiceSchema.parse((await purchase(1).expect(201)).body);
      expect(inv).toMatchObject({ kind: 'EXTRA_PROJECT', amountKes: 2_500 });
      expect(await payViaFakeWebhook(inv.id)).toEqual({ outcome: 'APPLIED' });

      await auth(http().post('/projects')).send({ name: 'Site 2' }).expect(201);
      const third = await auth(http().post('/projects')).send({ name: 'Site 3' }).expect(409);
      expect(third.body.code).toBe(ERROR_CODES.PLAN_PROJECT_LIMIT);
      expect(third.body.details).toMatchObject({ used: 2, max: 2 });
    });

    it('R2: annual is 12 x monthly, prorated over 365 days', async () => {
      // 73 days is 1/5 of 365: 1 x 5,000 x 12 / 5.
      await setActive('PROFESSIONAL', new Date(T0.getTime() + 73 * DAY_MS), 'ANNUAL');
      expect((await quote('kind=EXTRA_PROJECT&qty=1')).amountKes).toBe(12_000);
      await setExtraProjects(1);
      // The renewal: 180,000 + 1 x 5,000 x 12.
      expect((await quote('kind=SUBSCRIPTION&planId=PROFESSIONAL&interval=ANNUAL')).amountKes).toBe(240_000);
    });

    it('the purchase is not the way in the trial (BILLING_ACTION_UNAVAILABLE); GRACE: renewal due', async () => {
      const trial = await purchase(1).expect(409);
      expect(trial.body.code).toBe(ERROR_CODES.BILLING_ACTION_UNAVAILABLE);
      await auth(http().get('/billing/quote?kind=EXTRA_PROJECT&qty=1')).expect(409);

      await setActive('BASIC', new Date(T0.getTime() + DAY_MS));
      ctx.clock.set(new Date(T0.getTime() + 2 * DAY_MS));
      const grace = await purchase(1).expect(409);
      expect(grace.body.code).toBe(ERROR_CODES.SUBSCRIPTION_RENEWAL_DUE);
      expect(await ctx.owner.invoice.count({ where: { companyId } })).toBe(0);
    });

    it('T4-b: the total is capped at 500: 460 + 41 is refused EXTRA_PROJECTS_MAX, 460 + 40 is invoiced', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS), 'MONTHLY', 460);
      const over = await purchase(41).expect(409);
      expect([over.body.code, over.body.details]).toEqual([ERROR_CODES.EXTRA_PROJECTS_MAX, { current: 460, qty: 41, max: 500 }]);
      const overQuote = await auth(http().get('/billing/quote?kind=EXTRA_PROJECT&qty=41')).expect(409);
      expect(overQuote.body.code).toBe(ERROR_CODES.EXTRA_PROJECTS_MAX);
      expect(await ctx.owner.invoice.count({ where: { companyId } })).toBe(0);

      const inv = invoiceSchema.parse((await purchase(40).expect(201)).body);
      expect(inv).toMatchObject({ kind: 'EXTRA_PROJECT', amountKes: 100_000 }); // 40 x 5,000 x 15/30
      // Past the cap at payment (owner SQL): recorded unapplied, nothing changes.
      await setExtraProjects(461);
      expect(await payDirect(inv.id, inv.amountKes)).toMatchObject({
        outcome: 'UNAPPLIED',
        reason: 'EXTRA_PROJECTS_MAX',
        details: { current: 461, qty: 40, max: 500 },
      });
      expect((await sub()).extraProjects).toBe(461);
      await setExtraProjects(460);
      // A fresh quote at the cap exactly applies.
      const fresh = invoiceSchema.parse((await purchase(40).expect(201)).body);
      expect(await payDirect(fresh.id, fresh.amountKes)).toMatchObject({ outcome: 'APPLIED' });
      expect((await sub()).extraProjects).toBe(500);
    });

    it('validates the body and the quote query', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
      await purchase(0).expect(422);
      await purchase(51).expect(422);
      await auth(http().post('/billing/extra-projects')).send({ qty: 1, planId: 'BASIC' }).expect(422);
      await auth(http().get('/billing/quote?kind=EXTRA_PROJECT')).expect(422);
      await setCount(-1).expect(422);
      await setCount(501).expect(422);
      await auth(http().put('/billing/extra-projects')).send({ extraProjects: 1, qty: 1 }).expect(422);
    });
  });

  describe('setting the count (PUT)', () => {
    it('TRIALING: a raise is free, audited, and the first ENTERPRISE checkout is 45,000', async () => {
      const res = await setCount(3).expect(200);
      expect(res.body).toEqual({ extraProjects: 3 });
      expect((await sub()).extraProjects).toBe(3);
      const [changed] = await audits('EXTRA_PROJECTS_CHANGED');
      expect(changed!.before).toEqual({ extraProjects: 0 });
      expect(changed!.after).toEqual({ extraProjects: 3 });
      expect(await ctx.owner.invoice.count({ where: { companyId } })).toBe(0);

      expect((await quote('kind=SUBSCRIPTION&planId=ENTERPRISE&interval=MONTHLY')).amountKes).toBe(45_000);
      const inv = invoiceSchema.parse((await auth(http().post('/billing/checkout')).send({ planId: 'ENTERPRISE', interval: 'MONTHLY' }).expect(201)).body);
      expect(inv.amountKes).toBe(45_000);
      expect(await payDirect(inv.id, 45_000)).toMatchObject({ outcome: 'APPLIED' });
      expect(await sub()).toMatchObject({ status: 'ACTIVE', planId: 'ENTERPRISE', extraProjects: 3 });
    });

    it('A3: a change voids the open SUBSCRIPTION quote, which priced the old count', async () => {
      const inv = invoiceSchema.parse((await auth(http().post('/billing/checkout')).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);
      expect(inv.amountKes).toBe(10_000);
      await setCount(1).expect(200);
      expect(await invoice(inv.id)).toMatchObject({ status: 'VOID' });
      const voided = await audits('INVOICE_VOIDED');
      expect(voided.map((a) => (a.after as { reason: string }).reason)).toEqual(['EXTRA_PROJECTS_CHANGED']);
      // A no-op voids nothing and audits nothing.
      const again = invoiceSchema.parse((await auth(http().post('/billing/checkout')).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);
      expect(again.amountKes).toBe(15_000);
      await setCount(1).expect(200);
      expect(await invoice(again.id)).toMatchObject({ status: 'OPEN' });
      expect(await audits('EXTRA_PROJECTS_CHANGED')).toHaveLength(1);
    });

    it('ACTIVE: a raise is EXTRA_PROJECTS_PAYMENT_REQUIRED; lowering below active - maxProjects is EXTRA_PROJECTS_IN_USE; a fitting lower applies', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS), 'MONTHLY', 2);
      const ids = await makeProjects(3);

      const raise = await setCount(3).expect(409);
      expect(raise.body.code).toBe(ERROR_CODES.EXTRA_PROJECTS_PAYMENT_REQUIRED);
      expect(raise.body.details).toMatchObject({ status: 'ACTIVE' });

      // 3 active, BASIC allows 1: at least 2 extra are in use.
      const lower = await setCount(1).expect(409);
      expect(lower.body.code).toBe(ERROR_CODES.EXTRA_PROJECTS_IN_USE);
      expect(lower.body.details).toEqual({ active: 3, max: 2 });
      expect((await sub()).extraProjects).toBe(2);
      expect(await audits('EXTRA_PROJECTS_CHANGED')).toHaveLength(0);

      await archive(ids[2]!);
      expect((await setCount(1).expect(200)).body).toEqual({ extraProjects: 1 });
      expect((await sub()).extraProjects).toBe(1);
      expect((await audits('EXTRA_PROJECTS_CHANGED'))[0]!.after).toEqual({ extraProjects: 1 });
      // The next renewal bills the lowered count: 10,000 + 5,000.
      expect((await quote('kind=SUBSCRIPTION&planId=BASIC&interval=MONTHLY')).amountKes).toBe(15_000);
    });

    describe('T4-a: a lapsed company may lower (to renew smaller), never raise or buy', () => {
      const checkoutBasic = async () =>
        invoiceSchema.parse((await auth(http().post('/billing/checkout')).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);

      const lapsedCase = async (status: 'READ_ONLY' | 'CANCELLED') => {
        await setExtraProjects(2);
        const [, second] = await makeProjects(2);
        ctx.clock.set(new Date(trialEndsAt.getTime() + DAY_MS));
        if (status === 'CANCELLED') await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
        const renewal = await checkoutBasic();
        expect(renewal.amountKes).toBe(20_000); // 10,000 + 2 x 5,000

        // The purchase and a raise keep the read-only refusal.
        for (const res of [await purchase(1), await setCount(3)]) {
          expect([res.status, res.body.code]).toEqual([403, ERROR_CODES.SUBSCRIPTION_READ_ONLY]);
        }
        expect((await setCount(3)).body.details).toEqual({ status });
        // A lower below ACTIVE usage: 2 active, BASIC allows 1, so at least 1 extra is in use.
        const inUse = await setCount(0).expect(409);
        expect([inUse.body.code, inUse.body.details]).toEqual([ERROR_CODES.EXTRA_PROJECTS_IN_USE, { active: 2, max: 1 }]);
        expect(await invoice(renewal.id)).toMatchObject({ status: 'OPEN' });

        // A fitting lower applies, voids the open renewal, and the next checkout prices the lower count.
        expect((await setCount(1).expect(200)).body).toEqual({ extraProjects: 1 });
        expect(await invoice(renewal.id)).toMatchObject({ status: 'VOID' });
        expect((await audits('INVOICE_VOIDED')).map((a) => (a.after as { reason: string }).reason)).toContain('EXTRA_PROJECTS_CHANGED');
        expect((await quote('kind=SUBSCRIPTION&planId=BASIC&interval=MONTHLY')).amountKes).toBe(15_000);

        // Archive (also exempt, D-049 I2), then lower to 0 and renew at the plan price.
        await auth(http().post(`/projects/${second}/archive`)).send({}).expect(201);
        await setCount(0).expect(200);
        const smaller = await checkoutBasic();
        expect(smaller.amountKes).toBe(10_000);
        expect(await payDirect(smaller.id, 10_000)).toMatchObject({ outcome: 'APPLIED' });
        expect(await sub()).toMatchObject({ status: 'ACTIVE', extraProjects: 0 });
      };

      it('READ_ONLY', () => lapsedCase('READ_ONLY'));
      it('CANCELLED', () => lapsedCase('CANCELLED'));
    });

    it('both routes are MANAGEMENT only', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
      for (const role of [Role.STORES_MANAGER, Role.STOREKEEPER, Role.ACCOUNTANT]) {
        const post = await auth(http().post('/billing/extra-projects'), tokens[role]).send({ qty: 1 });
        expect([post.status, post.body.code]).toEqual([403, ERROR_CODES.FORBIDDEN]);
        const put = await setCount(0, tokens[role]);
        expect([put.status, put.body.code]).toEqual([403, ERROR_CODES.FORBIDDEN]);
      }
      expect(await ctx.owner.invoice.count({ where: { companyId } })).toBe(0);
    });
  });

  describe('R5: extra projects carry across plan changes', () => {
    it('ENTERPRISE (2 extra, 6 active) to PROFESSIONAL is blocked (max 3 + 2); with 5 active it applies, keeps 2, renews at 28,000', async () => {
      await setActive('ENTERPRISE', new Date(T0.getTime() + 15 * DAY_MS), 'MONTHLY', 2);
      const ids = await makeProjects(6);
      const blocked = await auth(http().post('/billing/plan')).send({ planId: 'PROFESSIONAL' }).expect(409);
      expect(blocked.body.code).toBe(ERROR_CODES.PLAN_DOWNGRADE_BLOCKED);
      expect(blocked.body.details).toMatchObject({ activeProjects: 6, maxProjects: 5 });
      expect((await sub()).planId).toBe('ENTERPRISE');

      await archive(ids[5]!);
      await auth(http().post('/billing/plan')).send({ planId: 'PROFESSIONAL' }).expect(200);
      expect(await sub()).toMatchObject({ planId: 'PROFESSIONAL', extraProjects: 2 });
      expect((await quote('kind=SUBSCRIPTION&planId=PROFESSIONAL&interval=MONTHLY')).amountKes).toBe(28_000);
    });

    it('a plan change voids an open EXTRA_PROJECT invoice (it priced the old plan)', async () => {
      await setActive('ENTERPRISE', new Date(T0.getTime() + 15 * DAY_MS));
      const inv = invoiceSchema.parse((await purchase(1).expect(201)).body);
      await auth(http().post('/billing/plan')).send({ planId: 'PROFESSIONAL' }).expect(200);
      expect(await invoice(inv.id)).toMatchObject({ status: 'VOID' });
    });
  });

  describe('Review Focus 4: one open quote at a time; a stale invoice never applies', () => {
    it('an EXTRA_SEAT quote voids the open EXTRA_PROJECT invoice SUPERSEDED; paying the stale one is recorded unapplied', async () => {
      await setActive('PROFESSIONAL', new Date(T0.getTime() + 15 * DAY_MS));
      const [projectId] = await makeProjects(1);
      const stale = invoiceSchema.parse((await purchase(1).expect(201)).body);
      await auth(http().post('/billing/extra-seats')).send({ projectId, qty: 1 }).expect(201);
      expect(await invoice(stale.id)).toMatchObject({ status: 'VOID' });
      const [voided] = await audits('INVOICE_VOIDED');
      expect(voided!.after).toMatchObject({ kind: 'EXTRA_PROJECT', reason: 'SUPERSEDED' });

      expect(await payDirect(stale.id, stale.amountKes)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'INVOICE_NOT_OPEN' });
      expect((await sub()).extraProjects).toBe(0);
      expect(await ctx.owner.payment.count({ where: { companyId, invoiceId: stale.id } })).toBe(1);
      expect(await audits('EXTRA_PROJECTS_PURCHASED')).toHaveLength(0);
    });

    it('an EXTRA_PROJECT purchase voids an open EXTRA_SEAT invoice SUPERSEDED', async () => {
      await setActive('PROFESSIONAL', new Date(T0.getTime() + 15 * DAY_MS));
      const [projectId] = await makeProjects(1);
      const seat = invoiceSchema.parse((await auth(http().post('/billing/extra-seats')).send({ projectId, qty: 1 }).expect(201)).body);
      await purchase(1).expect(201);
      expect(await invoice(seat.id)).toMatchObject({ status: 'VOID' });
    });

    it('PRICE_CHANGED: the period end moved later (owner SQL), so the rest of the period costs more than was quoted', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
      const inv = invoiceSchema.parse((await purchase(1).expect(201)).body);
      await ctx.owner.subscription.update({ where: { companyId }, data: { periodEndsAt: new Date(T0.getTime() + 25 * DAY_MS) } });
      const outcome = await payDirect(inv.id, inv.amountKes);
      expect(outcome).toMatchObject({ outcome: 'UNAPPLIED', reason: 'PRICE_CHANGED', details: { quoted: 2_500 } });
      expect((outcome as unknown as { details: { required: number } }).details.required).toBeGreaterThan(2_500);
      expect(await invoice(inv.id)).toMatchObject({ status: 'OPEN' });
      expect((await sub()).extraProjects).toBe(0);
    });

    it('SHORT_PAYMENT leaves the invoice open and changes nothing', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
      const inv = invoiceSchema.parse((await purchase(1).expect(201)).body);
      expect(await payDirect(inv.id, 2_499)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'SHORT_PAYMENT' });
      expect((await sub()).extraProjects).toBe(0);
    });

    describe('SUBSCRIPTION_CHANGED: priced for one ACTIVE plan and interval', () => {
      const quoted = async () => {
        await setActive('PROFESSIONAL', new Date(T0.getTime() + 15 * DAY_MS));
        return invoiceSchema.parse((await purchase(1).expect(201)).body);
      };
      it('the plan changed (owner SQL between quote and payment)', async () => {
        const inv = await quoted();
        await ctx.owner.subscription.update({ where: { companyId }, data: { planId: 'BASIC' } });
        expect(await payDirect(inv.id, inv.amountKes)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'SUBSCRIPTION_CHANGED' });
        expect((await sub()).extraProjects).toBe(0);
      });
      it('the interval changed', async () => {
        const inv = await quoted();
        await ctx.owner.subscription.update({ where: { companyId }, data: { interval: 'ANNUAL' } });
        expect(await payDirect(inv.id, inv.amountKes)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'SUBSCRIPTION_CHANGED' });
      });
      it('the subscription is no longer ACTIVE (GRACE)', async () => {
        const inv = await quoted();
        ctx.clock.set(new Date(T0.getTime() + 16 * DAY_MS));
        expect(await payDirect(inv.id, inv.amountKes)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'SUBSCRIPTION_CHANGED' });
        expect((await sub()).extraProjects).toBe(0);
      });
    });

    it('two concurrent payments for one EXTRA_PROJECT invoice: one applied, extraProjects goes up once', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
      const inv = invoiceSchema.parse((await purchase(2).expect(201)).body);
      const results = await raceOnCompanyLock({
        owner: ctx.owner,
        companyId,
        waiters: 2,
        fire: () =>
          Promise.all([
            payDirect(inv.id, inv.amountKes, { provider: 'mpesa', providerEventId: 'evt-a' }),
            payDirect(inv.id, inv.amountKes, { provider: 'mpesa', providerEventId: 'evt-b' }),
          ]),
      });
      expect(results.map((r) => r.outcome).sort()).toEqual(['APPLIED', 'UNAPPLIED']);
      expect((await sub()).extraProjects).toBe(2);
      expect(await audits('EXTRA_PROJECTS_PURCHASED')).toHaveLength(1);
    });

    it('a payment racing an archive: both complete, the purchase applies', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
      const [projectId] = await makeProjects(1);
      const inv = invoiceSchema.parse((await purchase(1).expect(201)).body);
      const [paid, archived] = await raceOnCompanyLock({
        owner: ctx.owner,
        companyId,
        waiters: 2,
        fire: () => Promise.all([payDirect(inv.id, inv.amountKes), auth(http().post(`/projects/${projectId}/archive`)).send({}).then((r) => r)]),
      });
      expect(paid).toMatchObject({ outcome: 'APPLIED' });
      expect(archived.status).toBe(201);
      expect((await sub()).extraProjects).toBe(1);
    });

    describe('a lower racing a project creation: both decide under the company lock', () => {
      /** Resolves once `n` backends wait on a lock (the e2e suites run one at a time; see `raceOnCompanyLock`). */
      const parked = async (n: number) => {
        const start = Date.now();
        for (;;) {
          const rows = await ctx.owner.$queryRaw<{ n: bigint }[]>`
            SELECT count(*) AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock' AND query NOT LIKE '%pg_stat_activity%'`;
          if ((rows[0]?.n ?? 0n) >= BigInt(n)) return;
          if (Date.now() - start > 5_000) throw new Error(`fewer than ${n} requests parked on the company lock`);
          await new Promise((r) => setTimeout(r, 20));
        }
      };
      const lower = () => setCount(0).then((r) => r);
      const create = () => auth(http().post('/projects')).send({ name: 'Racer' }).then((r) => r);

      // TRIALING BASIC with 1 extra: 1 active of 2. Lowering to 0 fits only while the 2nd project does not exist.
      // Each request is queued on the held company lock in a fixed order, so the first one in wins and the
      // second must see its write: a lower that counted the projects before the lock would also succeed.
      beforeEach(async () => {
        await setExtraProjects(1);
        await makeProjects(1);
      });

      it('the creation first: the lower is refused EXTRA_PROJECTS_IN_USE', async () => {
        const [created, lowered] = await raceOnCompanyLock({
          owner: ctx.owner,
          companyId,
          waiters: 2,
          fire: () => {
            const first = create();
            return parked(1).then(() => Promise.all([first, lower()]));
          },
        });
        expect(created.status).toBe(201);
        expect([lowered.status, lowered.body.code]).toEqual([409, ERROR_CODES.EXTRA_PROJECTS_IN_USE]);
        expect(lowered.body.details).toEqual({ active: 2, max: 1 });
        expect((await sub()).extraProjects).toBe(1);
      });

      it('the lower first: the creation is refused PLAN_PROJECT_LIMIT', async () => {
        const [lowered, created] = await raceOnCompanyLock({
          owner: ctx.owner,
          companyId,
          waiters: 2,
          fire: () => {
            const first = lower();
            return parked(1).then(() => Promise.all([first, create()]));
          },
        });
        expect(lowered.status).toBe(200);
        expect([created.status, created.body.code]).toEqual([409, ERROR_CODES.PLAN_PROJECT_LIMIT]);
        expect((await sub()).extraProjects).toBe(0);
        expect(await ctx.owner.project.count({ where: { companyId, status: 'ACTIVE' } })).toBe(1);
      });
    });
  });
});
