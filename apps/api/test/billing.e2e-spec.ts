import request from 'supertest';
import { randomUUID } from 'node:crypto';
import {
  addInterval,
  billingPlanSchema,
  billingQuoteSchema,
  billingSummarySchema,
  DAY_MS,
  dayInZone,
  ERROR_CODES,
  invoiceListSchema,
  invoicePageSchema,
  invoiceSchema,
  Role,
  UNVERIFIED_TRIAL_DAYS,
  type RoleValue,
} from '@raseed/shared';
import { BillingService, type PaymentInput } from '../src/billing/billing.service';
import { EmailRegistry } from '../src/email/email.registry';
import { FakeEmailProvider } from '../src/email/fake.provider';
import { cancellationEmail } from '../src/email/templates';
import { PrismaService } from '../src/prisma/prisma.service';
import { systemTenantContext } from '../src/tenancy/tenant-context';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { raceOnCompanyLock } from './helpers/company-lock';
import { withoutRequestId } from './helpers/error-contract';
import { readPdfText } from './helpers/pdf-text';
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
  const setActive = (planId: string, periodEndsAt: Date, interval: 'MONTHLY' | 'ANNUAL' = 'MONTHLY', periodStartsAt: Date | null = null) =>
    ctx.owner.subscription.update({
      where: { companyId },
      data: { status: 'ACTIVE', planId, interval, periodStartsAt, periodEndsAt, trialEndsAt: null, graceEndsAt: null },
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

    describe('opt-in pages (M15 Task 13, C12, D-129)', () => {
      const seed = async (cid: string, n: number) => {
        const data = Array.from({ length: n }, (_, i) => ({
          companyId: cid,
          number: i + 1,
          kind: 'SUBSCRIPTION' as const,
          status: 'VOID' as const,
          amountKes: 1_000,
          effect: {},
          description: `Seeded ${i + 1}`,
          createdAt: T0,
        }));
        await ctx.owner.invoice.createMany({ data });
        return (await ctx.owner.invoice.findMany({ where: { companyId: cid }, select: { id: true } })).map((r) => r.id);
      };

      it('pages through 120 invoices in 3 pages with no gap or repeat, newest first, and never another company\'s', async () => {
        const ids = await seed(companyId, 120);
        const other = await http().post('/auth/signup').send({ companyName: 'Other Co', name: 'Other', email: 'other@billing.test', password: PASSWORD, locale: 'en' }).expect(201);
        const foreign = await seed(other.body.company.id as string, 5);

        const seen: number[] = [];
        const seenIds: string[] = [];
        const sizes: number[] = [];
        let cursor: string | null = null;
        do {
          const path: string = `/billing/invoices?limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
          const page = invoicePageSchema.parse((await auth(http().get(path)).expect(200)).body);
          sizes.push(page.invoices.length);
          seen.push(...page.invoices.map((i) => i.number));
          seenIds.push(...page.invoices.map((i) => i.id));
          cursor = page.nextCursor;
        } while (cursor !== null);

        expect(sizes).toEqual([50, 50, 20]);
        expect(seen).toEqual(Array.from({ length: 120 }, (_, i) => 120 - i));
        expect([...seenIds].sort()).toEqual([...ids].sort());
        expect(seenIds.filter((id) => foreign.includes(id))).toEqual([]);
      });

      it('a cursor alone pages at 50', async () => {
        await seed(companyId, 60);
        const first = invoicePageSchema.parse((await auth(http().get('/billing/invoices?limit=1')).expect(200)).body);
        expect(first.invoices.map((i) => i.number)).toEqual([60]);
        const rest = invoicePageSchema.parse((await auth(http().get(`/billing/invoices?cursor=${encodeURIComponent(first.nextCursor!)}`)).expect(200)).body);
        expect(rest.invoices.map((i) => i.number)).toEqual(Array.from({ length: 50 }, (_, i) => 59 - i));
        expect(rest.nextCursor).not.toBeNull();
      });

      it('limit 101 is 422', async () => {
        const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
        // Fix round 1 (I1): the last two are well formed, but past what the INT4 column or Postgres accepts (a 500 before).
        const forged = [b64([0]), b64([3_000_000_000]), b64(['+275760-09-13T00:00:00.000Z', '00000000-0000-4000-8000-000000000000'])];
        for (const query of ['limit=101', 'limit=0', 'limit=abc', 'cursor=not-a-cursor', ...forged.map((c) => `cursor=${c}`)]) {
          const res = await auth(http().get(`/billing/invoices?${query}`)).expect(422);
          expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
        }
      });

      it('no limit or cursor gives today\'s shape', async () => {
        const first = await checkout('BASIC');
        const second = await checkout('PROFESSIONAL');
        const res = await auth(http().get('/billing/invoices?unrelated=1')).expect(200);
        expect(Object.keys(res.body)).toEqual(['invoices']);
        expect(invoiceListSchema.parse(res.body).invoices.map((i) => i.id)).toEqual([second.id, first.id]);
      });
    });
  });

  // C20 (P-b, D-131): the invoice as a document, MANAGEMENT only, audited.
  describe('GET /billing/invoices/:id.pdf', () => {
    const invoicePdf = async (id: string, token = tokens.MANAGEMENT) => {
      const res = await auth(http().get(`/billing/invoices/${id}.pdf`), token)
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      return { res, body: res.body as Buffer };
    };
    const zoneDay = (iso: string) => dayInZone(iso, 'Africa/Nairobi');

    it('the invoice PDF names company, number, period, amount, status (en and ar)', async () => {
      const inv = await checkout('BASIC');
      const quoted = inv.effect as { periodStartsAt: string; periodEndsAt: string };

      // OPEN: the quoted period, labelled so. The route is reached, not swallowed by `invoices/:id` (a uuid pipe would 400).
      const open = await invoicePdf(inv.id);
      expect(open.res.headers['content-type']).toBe('application/pdf');
      expect(open.res.headers['content-disposition']).toMatch(/^attachment; filename="invoice-INV-000001_\d{4}-\d{2}-\d{2}\.pdf"$/);
      expect(open.res.headers['cache-control']).toBe('no-store');
      expect(open.body.subarray(0, 4).toString('latin1')).toBe('%PDF');
      const openText = readPdfText(open.body).text;
      for (const word of ['Billing Co', 'Invoice', 'INV-000001', 'Subscription', 'KES 10,000', 'Open', 'quoted', 'Generated by']) {
        expect(openText).toContain(word);
      }
      expect(openText).toContain(zoneDay(quoted.periodStartsAt));
      expect(openText).toContain(zoneDay(quoted.periodEndsAt));

      // PAID: the period the payment applied (its SUBSCRIPTION_RENEWED row), the payment's reference and day.
      ctx.clock.set(new Date(T0.getTime() + 2 * DAY_MS));
      await pay(inv.id, inv.amountKes, { providerRef: 'QK7ABC1234' });
      const renewed = (await audits('SUBSCRIPTION_RENEWED'))[0]!.after as { periodStartsAt: string; periodEndsAt: string };
      const paid = readPdfText((await invoicePdf(inv.id)).body).text;
      for (const word of ['INV-000001', 'Paid', 'KES 10,000', 'QK7ABC1234', zoneDay(ctx.clock.now().toISOString())]) expect(paid).toContain(word);
      expect(paid).toContain(zoneDay(renewed.periodStartsAt));
      expect(paid).toContain(zoneDay(renewed.periodEndsAt));
      expect(paid).not.toContain('quoted');

      // O7: each download leaves one INVOICE_DOWNLOADED row.
      const rows = await audits('INVOICE_DOWNLOADED');
      expect(rows).toHaveLength(2);
      expect(rows[1]).toMatchObject({ actorId: founderId, entity: 'Invoice', entityId: inv.id, after: { invoiceId: inv.id, number: 1 } });

      // Arabic: the reader's language, right to left; the number and amount stay as they are.
      await ctx.owner.user.update({ where: { id: founderId }, data: { locale: 'ar' } });
      const ar = readPdfText((await invoicePdf(inv.id)).body);
      expect(ar.rtlRuns).toContain('فاتورة');
      expect(ar.rtlRuns).toContain('مدفوعة');
      expect(ar.rtlRuns).toContain('اشتراك');
      for (const word of ['INV-000001', '10,000', 'QK7ABC1234']) expect(ar.text).toContain(word);
      // T16 minor: the amount in the web's billing:kes wording.
      expect(ar.text).toContain('شلن كيني');
      expect(ar.text).not.toContain('KES 10,000');
    });

    it('a company billed in another currency still reads KES on its invoice', async () => {
      await ctx.owner.company.update({ where: { id: companyId }, data: { currency: 'EGP' } });
      const inv = await checkout('BASIC');
      const text = readPdfText((await invoicePdf(inv.id)).body).text;
      expect(text).toContain('Currency: KES');
      expect(text).not.toContain('EGP');
    });

    it('an invoice whose effect names no period prints none, and an upgrade its quoted end', async () => {
      const bare = await ctx.owner.invoice.create({
        data: { companyId, number: 77, kind: 'SETUP_FEE', status: 'OPEN', amountKes: 5000, effect: {}, description: 'Setup' },
      });
      const text = readPdfText((await invoicePdf(bare.id)).body).text;
      expect(text).toContain('INV-000077');
      expect(text).toContain('KES 5,000');
      const odd = await ctx.owner.invoice.create({
        data: { companyId, number: 78, kind: 'UPGRADE', status: 'PAID', amountKes: 1, effect: { periodEndsAt: 'not a date', planId: 7 }, description: 'Odd' },
      });
      expect(readPdfText((await invoicePdf(odd.id)).body).text).toContain('INV-000078');
    });

    it("another company's invoice id is 404", async () => {
      const theirs = await ctx.owner.company.create({ data: { name: 'Other Co' } });
      const foreign = await ctx.owner.invoice.create({
        data: { companyId: theirs.id, number: 1, kind: 'SUBSCRIPTION', status: 'OPEN', amountKes: 10_000, effect: {}, description: 'Theirs' },
      });
      const a = await auth(http().get(`/billing/invoices/${foreign.id}.pdf`)).expect(404);
      const b = await auth(http().get(`/billing/invoices/${randomUUID()}.pdf`)).expect(404);
      expect(withoutRequestId(a.body)).toEqual(withoutRequestId(b.body));
      expect(a.headers['content-type']).toMatch(/application\/json/);
      expect(await audits('INVOICE_DOWNLOADED')).toHaveLength(0);
      // MANAGEMENT only, like every invoice route.
      const mine = await checkout('BASIC');
      await auth(http().get(`/billing/invoices/${mine.id}.pdf`), tokens.STORES_MANAGER).expect(403);
      await auth(http().get(`/billing/invoices/${mine.id}.pdf`), tokens.ACCOUNTANT).expect(403);
      expect(await audits('INVOICE_DOWNLOADED')).toHaveLength(0);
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

    describe('I3: a repeated checkout for the same renewal is idempotent (D-050)', () => {
      it('READ_ONLY: "Renew now" twice returns the same OPEN invoice, voids nothing, and the first prompt still applies', async () => {
        const missed = new Date(T0.getTime() + 2 * DAY_MS);
        await setActive('BASIC', missed);
        ctx.clock.set(new Date(missed.getTime() + 6 * DAY_MS));
        const first = await checkout('BASIC');
        // The M-Pesa prompt for the first invoice is in flight; the user presses "Renew now" again later.
        ctx.clock.advance(3_600_000);
        const second = await checkout('BASIC');
        expect(second).toMatchObject({ id: first.id, number: first.number, status: 'OPEN', amountKes: first.amountKes });
        expect(await audits('INVOICE_VOIDED')).toHaveLength(0);
        expect(await audits('INVOICE_CREATED')).toHaveLength(1);
        expect(await ctx.owner.company.findUniqueOrThrow({ where: { id: companyId } })).toMatchObject({ nextInvoiceNumber: 2 });
        // The late approval of the first prompt pays an invoice that is still open: applied, not UNAPPLIED.
        expect(await pay(first.id, first.amountKes)).toMatchObject({ outcome: 'APPLIED' });
        expect(await sub()).toMatchObject({ status: 'ACTIVE', periodEndsAt: addInterval(ctx.clock.now(), 'MONTHLY') });
      });

      it('another interval, another plan, or another price still supersedes the open invoice', async () => {
        const missed = new Date(T0.getTime() + 2 * DAY_MS);
        await setActive('BASIC', missed);
        ctx.clock.set(new Date(missed.getTime() + 6 * DAY_MS));
        const monthly = await checkout('BASIC');
        const annual = await checkout('BASIC', 'ANNUAL');
        expect(annual.id).not.toBe(monthly.id);
        expect((await invoice(monthly.id)).status).toBe('VOID');

        const pro = await checkout('PROFESSIONAL', 'ANNUAL');
        expect(pro.id).not.toBe(annual.id);
        expect((await invoice(annual.id)).status).toBe('VOID');

        // A re-priced amount (an extra seat raised by owner SQL, so no void ran) is a new invoice too.
        await makeProject('Site A', { extraSeats: 1 });
        const repriced = await checkout('PROFESSIONAL', 'ANNUAL');
        expect(repriced.id).not.toBe(pro.id);
        expect(repriced.amountKes).toBeGreaterThan(pro.amountKes);
        expect((await invoice(pro.id)).status).toBe('VOID');
      });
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

    describe('L2: the UPGRADE apply paths, each unapplied with its reason', () => {
      const quoteUpgrade = async () => {
        await setActive('PROFESSIONAL', new Date(T0.getTime() + 15 * DAY_MS));
        return invoiceSchema.parse((await auth(http().post('/billing/upgrade')).send({ planId: 'ENTERPRISE' }).expect(201)).body);
      };
      const expectUnapplied = async (invId: string, amountKes: number, reason: string, details: Record<string, unknown>) => {
        expect(await pay(invId, amountKes)).toMatchObject({ outcome: 'UNAPPLIED', reason, details });
        expect((await invoice(invId)).status).toBe('OPEN');
        const [unapplied] = await audits('PAYMENT_UNAPPLIED');
        expect(unapplied!.after).toMatchObject({ reason, ...details });
        expect(await audits('SUBSCRIPTION_PLAN_CHANGED')).toHaveLength(0);
      };

      it('SUBSCRIPTION_CHANGED: the plan changed by owner SQL between quote and payment', async () => {
        const inv = await quoteUpgrade();
        await ctx.owner.subscription.update({ where: { companyId }, data: { planId: 'BASIC' } });
        await expectUnapplied(inv.id, inv.amountKes, 'SUBSCRIPTION_CHANGED', { planId: 'BASIC', fromPlanId: 'PROFESSIONAL' });
        expect((await sub()).planId).toBe('BASIC');
      });

      it('SUBSCRIPTION_CHANGED: the interval changed by owner SQL between quote and payment', async () => {
        const inv = await quoteUpgrade();
        await ctx.owner.subscription.update({ where: { companyId }, data: { interval: 'ANNUAL' } });
        await expectUnapplied(inv.id, inv.amountKes, 'SUBSCRIPTION_CHANGED', { interval: 'ANNUAL', fromPlanId: 'PROFESSIONAL' });
        expect((await sub()).planId).toBe('PROFESSIONAL');
      });

      it('PRICE_CHANGED: the period end moved later (owner SQL), so the rest of the period costs more than was quoted', async () => {
        const inv = await quoteUpgrade();
        await ctx.owner.subscription.update({ where: { companyId }, data: { periodEndsAt: new Date(T0.getTime() + 25 * DAY_MS) } });
        await expectUnapplied(inv.id, inv.amountKes, 'PRICE_CHANGED', { quoted: inv.amountKes, required: expect.any(Number) });
        const [unapplied] = await audits('PAYMENT_UNAPPLIED');
        expect((unapplied!.after as { required: number }).required).toBeGreaterThan(inv.amountKes);
        expect((await sub()).planId).toBe('PROFESSIONAL');
      });

      it('an UPGRADE paid while a cancel is scheduled is applied and keeps the scheduled cancel', async () => {
        const inv = await quoteUpgrade();
        const cancelsAt = new Date(T0.getTime() + 15 * DAY_MS);
        await ctx.owner.subscription.update({ where: { companyId }, data: { cancelsAt } });
        expect(await pay(inv.id, inv.amountKes)).toMatchObject({ outcome: 'APPLIED' });
        expect(await sub()).toMatchObject({ planId: 'ENTERPRISE', cancelsAt });
      });

      it('an UPGRADE paid in GRACE is SUBSCRIPTION_CHANGED with status GRACE', async () => {
        const inv = await quoteUpgrade();
        ctx.clock.set(new Date(T0.getTime() + 16 * DAY_MS));
        await expectUnapplied(inv.id, inv.amountKes, 'SUBSCRIPTION_CHANGED', { status: 'GRACE', fromPlanId: 'PROFESSIONAL' });
        expect((await sub()).planId).toBe('PROFESSIONAL');
      });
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
      expect(grace.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.SUBSCRIPTION_RENEWAL_DUE, details: { status: 'GRACE' } });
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
        requestId: expect.any(String),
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

    describe.each(['READ_ONLY', 'CANCELLED'] as const)('I2: a %s company over the smaller plan\'s project limit (D-049)', (status) => {
      it('archives a project, then checks out on the smaller plan; other writes stay refused', async () => {
        const missed = new Date(T0.getTime() + 2 * DAY_MS);
        await setActive('PROFESSIONAL', missed);
        if (status === 'CANCELLED') {
          await ctx.owner.subscription.update({ where: { companyId }, data: { status: 'CANCELLED', cancelledAt: T0 } });
        }
        ctx.clock.set(new Date(missed.getTime() + 6 * DAY_MS));
        await makeProject('Site A');
        const b = await makeProject('Site B');

        const blocked = await auth(http().post('/billing/checkout')).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(409);
        expect(blocked.body.code).toBe(ERROR_CODES.PLAN_DOWNGRADE_BLOCKED);
        expect((await auth(http().get('/billing/summary')).expect(200)).body.subscription.status).toBe(status);

        // Archiving only reduces usage, so the read-only gate lets it through; it stays MANAGEMENT only.
        expect((await auth(http().post(`/projects/${b.id}/archive`), tokens.STORES_MANAGER)).status).toBe(403);
        await auth(http().post(`/projects/${b.id}/archive`)).expect(201);
        expect((await ctx.owner.project.findUniqueOrThrow({ where: { id: b.id } })).status).toBe('ARCHIVED');
        // Every other project write is still refused.
        const rename = await auth(http().patch(`/projects/${b.id}`)).send({ name: 'Renamed' }).expect(403);
        expect(rename.body.code).toBe(ERROR_CODES.SUBSCRIPTION_READ_ONLY);

        const inv = await checkout('BASIC');
        expect(inv).toMatchObject({ kind: 'SUBSCRIPTION', status: 'OPEN', amountKes: 10_000 });
        expect(await pay(inv.id, 10_000)).toMatchObject({ outcome: 'APPLIED' });
        expect(await sub()).toMatchObject({ status: 'ACTIVE', planId: 'BASIC' });
      });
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

    describe('M3: a seat purchase paid after the subscription changed is unapplied SUBSCRIPTION_CHANGED', () => {
      const quoteSeats = async () => {
        await setActive('PROFESSIONAL', new Date(T0.getTime() + 15 * DAY_MS));
        const p = await makeProject('Site A', { extraSeats: 1 });
        const inv = invoiceSchema.parse((await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 2 }).expect(201)).body);
        return { p, inv };
      };
      const expectChanged = async (p: { id: string }, invId: string, amountKes: number) => {
        const outcome = await pay(invId, amountKes);
        expect(outcome).toMatchObject({ outcome: 'UNAPPLIED', reason: 'SUBSCRIPTION_CHANGED' });
        expect((await ctx.owner.project.findUniqueOrThrow({ where: { id: p.id } })).extraSeats).toBe(1);
        expect((await invoice(invId)).status).toBe('OPEN');
        expect(await audits('EXTRA_SEATS_PURCHASED')).toHaveLength(0);
        const [unapplied] = await audits('PAYMENT_UNAPPLIED');
        expect(unapplied!.after).toMatchObject({ reason: 'SUBSCRIPTION_CHANGED', planId: expect.any(String), interval: expect.any(String) });
      };

      it('the plan changed (owner SQL between quote and payment)', async () => {
        const { p, inv } = await quoteSeats();
        await ctx.owner.subscription.update({ where: { companyId }, data: { planId: 'ENTERPRISE' } });
        await expectChanged(p, inv.id, inv.amountKes);
      });

      it('the interval changed', async () => {
        const { p, inv } = await quoteSeats();
        await ctx.owner.subscription.update({ where: { companyId }, data: { interval: 'ANNUAL' } });
        await expectChanged(p, inv.id, inv.amountKes);
      });

      it('the subscription is no longer ACTIVE (GRACE)', async () => {
        const { p, inv } = await quoteSeats();
        ctx.clock.set(new Date(T0.getTime() + 16 * DAY_MS));
        await expectChanged(p, inv.id, inv.amountKes);
      });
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
    const asService = <T>(fn: () => Promise<T>) =>
      prisma.runInTenant({ companyId, userId: founderId, role: Role.MANAGEMENT, homeProjectId: null }, fn);

    it('O1/M17-d: cancel on ACTIVE schedules the end at periodEndsAt: still ACTIVE and writable, open invoices voided, audited; a second cancel is ALREADY_CANCELLED', async () => {
      const periodEndsAt = new Date(T0.getTime() + 15 * DAY_MS);
      await setActive('BASIC', periodEndsAt);
      const inv = await checkout('BASIC');
      await auth(http().post('/billing/cancel')).send({}).expect(422);
      const res = await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
      expect(billingSummarySchema.parse(res.body).subscription).toMatchObject({
        status: 'ACTIVE',
        writable: true,
        cancelsAt: periodEndsAt.toISOString(),
        cancelledAt: ctx.clock.now().toISOString(),
      });
      expect(await sub()).toMatchObject({ status: 'ACTIVE', cancelsAt: periodEndsAt, cancelledAt: ctx.clock.now() });
      expect((await invoice(inv.id)).status).toBe('VOID');
      const [cancelled, ...more] = await audits('SUBSCRIPTION_CANCELLED');
      expect(more).toEqual([]);
      expect(cancelled!.after).toMatchObject({ status: 'ACTIVE', cancelsAt: periodEndsAt.toISOString(), cancelledAt: ctx.clock.now().toISOString() });

      // Full access until then.
      await auth(http().post('/catalog/categories'), tokens.STORES_MANAGER).send({ nameEn: 'Still writable' }).expect(201);
      const twice = await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(409);
      expect(twice.body).toMatchObject({ code: ERROR_CODES.BILLING_ACTION_UNAVAILABLE, details: { reason: 'ALREADY_CANCELLED' } });
      expect(await audits('SUBSCRIPTION_CANCELLED')).toHaveLength(1);
    });

    it('M17-e: undo before cancelsAt clears cancelsAt and cancelledAt, audited; undo with no schedule is CANCEL_NOT_SCHEDULED', async () => {
      const periodEndsAt = new Date(T0.getTime() + 15 * DAY_MS);
      await setActive('BASIC', periodEndsAt);
      const none = await auth(http().post('/billing/cancel/undo')).send({}).expect(409);
      expect(none.body).toMatchObject({ code: ERROR_CODES.BILLING_ACTION_UNAVAILABLE, details: { reason: 'CANCEL_NOT_SCHEDULED' } });
      await auth(http().post('/billing/cancel/undo')).send({ x: 1 }).expect(422);

      await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
      const cancelledAt = ctx.clock.now();
      ctx.clock.advance(3 * DAY_MS);
      const res = await auth(http().post('/billing/cancel/undo')).send({}).expect(200);
      expect(billingSummarySchema.parse(res.body).subscription).toMatchObject({ status: 'ACTIVE', cancelsAt: null, cancelledAt: null });
      expect(await sub()).toMatchObject({ status: 'ACTIVE', cancelsAt: null, cancelledAt: null, periodEndsAt });
      const [undone, ...more] = await audits('SUBSCRIPTION_CANCEL_UNDONE');
      expect(more).toEqual([]);
      expect(undone!.before).toEqual({ cancelsAt: periodEndsAt.toISOString(), cancelledAt: cancelledAt.toISOString() });
      expect(undone!.after).toEqual({ cancelsAt: null, cancelledAt: null });

      // Undone, the period runs out as any other: GRACE, not CANCELLED.
      ctx.clock.set(periodEndsAt);
      expect((await auth(http().get('/billing/summary')).expect(200)).body.subscription.status).toBe('GRACE');
      // And a cancel can be scheduled again.
      ctx.clock.set(new Date(periodEndsAt.getTime() - DAY_MS));
      await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
      expect((await sub()).cancelsAt).toEqual(periodEndsAt);
    });

    it('Review Focus 1: at cancelsAt the company is CANCELLED with no job running; writes refused, undo refused; a renewal then restores ACTIVE and clears cancelsAt', async () => {
      const periodEndsAt = new Date(T0.getTime() + 15 * DAY_MS);
      await setActive('BASIC', periodEndsAt);
      await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);

      ctx.clock.set(new Date(periodEndsAt.getTime() - 1));
      await auth(http().post('/catalog/categories'), tokens.STORES_MANAGER).send({ nameEn: 'Last minute' }).expect(201);

      ctx.clock.set(periodEndsAt);
      const write = await auth(http().post('/catalog/categories'), tokens.STORES_MANAGER).send({ nameEn: 'Too late' }).expect(403);
      expect(write.body.code).toBe(ERROR_CODES.SUBSCRIPTION_READ_ONLY);
      // Written through by the clock (SubscriptionService.current), never GRACE.
      expect(await sub()).toMatchObject({ status: 'CANCELLED', cancelsAt: periodEndsAt, graceEndsAt: null });
      const changed = await audits('SUBSCRIPTION_STATUS_CHANGED');
      expect(changed.map((a) => (a.after as { status: string }).status)).toEqual(['CANCELLED']);

      // Undo is a write: over HTTP the read-only gate refuses first; the service itself answers CANCEL_NOT_SCHEDULED.
      const undo = await auth(http().post('/billing/cancel/undo')).send({}).expect(403);
      expect(undo.body.code).toBe(ERROR_CODES.SUBSCRIPTION_READ_ONLY);
      await expect(asService(() => billing.undoCancel())).rejects.toMatchObject({
        code: ERROR_CODES.BILLING_ACTION_UNAVAILABLE,
        details: { reason: 'CANCEL_NOT_SCHEDULED' },
      });
      expect(await audits('SUBSCRIPTION_CANCEL_UNDONE')).toHaveLength(0);
      // CANCELLED: the export may be asked for, and a second cancel is ALREADY_CANCELLED.
      await auth(http().post('/billing/export-request')).send({}).expect(200);
      const again = await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(409);
      expect(again.body.details).toMatchObject({ reason: 'ALREADY_CANCELLED' });

      ctx.clock.advance(DAY_MS);
      const renewal = await checkout('BASIC');
      expect(await pay(renewal.id, 10_000)).toMatchObject({ outcome: 'APPLIED' });
      expect(await sub()).toMatchObject({ status: 'ACTIVE', cancelsAt: null, periodEndsAt: addInterval(ctx.clock.now(), 'MONTHLY') });
      await auth(http().post('/catalog/categories'), tokens.STORES_MANAGER).send({ nameEn: 'Back again' }).expect(201);
    });

    it('Review Focus 2: a renewal paid while a cancel is scheduled clears cancelsAt and extends the period', async () => {
      const periodEndsAt = new Date(T0.getTime() + 15 * DAY_MS);
      await setActive('BASIC', periodEndsAt);
      await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
      // M17-q: the renewal checkout is allowed while scheduled.
      const renewal = await checkout('BASIC');
      expect(await pay(renewal.id, 10_000)).toMatchObject({ outcome: 'APPLIED' });
      const extended = addInterval(periodEndsAt, 'MONTHLY');
      // M18 (B2): the renewal clears the cancel's date too, audited as cancelsAt is.
      expect(await sub()).toMatchObject({ status: 'ACTIVE', cancelsAt: null, cancelledAt: null, periodEndsAt: extended });
      const [renewed] = await audits('SUBSCRIPTION_RENEWED');
      expect(renewed!.before).toMatchObject({ cancelsAt: periodEndsAt.toISOString(), cancelledAt: T0.toISOString() });
      expect(renewed!.after).toMatchObject({ cancelsAt: null, cancelledAt: null });
      // Past the old end the company is still ACTIVE.
      ctx.clock.set(new Date(periodEndsAt.getTime() + DAY_MS));
      expect((await auth(http().get('/billing/summary')).expect(200)).body.subscription).toMatchObject({ status: 'ACTIVE', cancelsAt: null });
    });

    it('M17-d: cancel on TRIALING, GRACE or READ_ONLY is CANCELLED at once (no paid time left); a later checkout restores ACTIVE from now', async () => {
      // TRIALING (the fixture's signup).
      const inv = await checkout('BASIC');
      const res = await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
      expect(billingSummarySchema.parse(res.body).subscription).toMatchObject({ status: 'CANCELLED', writable: false, cancelsAt: null });
      expect(await sub()).toMatchObject({ status: 'CANCELLED', cancelledAt: ctx.clock.now(), cancelsAt: null });
      expect((await invoice(inv.id)).status).toBe('VOID');
      expect((await audits('SUBSCRIPTION_CANCELLED'))[0]!.after).toEqual({ status: 'CANCELLED', cancelledAt: ctx.clock.now().toISOString() });
      const write = await auth(http().post('/projects')).send({ name: 'New site' }).expect(403);
      expect(write.body.code).toBe(ERROR_CODES.SUBSCRIPTION_READ_ONLY);
      const again = await checkout('BASIC');
      await pay(again.id, 10_000);
      expect(await sub()).toMatchObject({ status: 'ACTIVE', periodEndsAt: addInterval(ctx.clock.now(), 'MONTHLY') });

      // GRACE (period ended 1 day ago) and READ_ONLY (ended 6 days ago).
      for (const daysAgo of [1, 6]) {
        await setActive('BASIC', new Date(ctx.clock.now().getTime() - daysAgo * DAY_MS));
        await ctx.owner.subscription.update({ where: { companyId }, data: { cancelledAt: null } });
        const out = await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
        expect({ daysAgo, sub: billingSummarySchema.parse(out.body).subscription }).toMatchObject({ daysAgo, sub: { status: 'CANCELLED', cancelsAt: null } });
      }
    });

    describe('M18 churn reasons and the cancellation email (O7, Q1 = A, M18-a, M18-g, D-168)', () => {
      const fake = () => {
        const provider = ctx.app.get(EmailRegistry).provider();
        if (!(provider instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
        return provider;
      };
      const SUBJECTS = new Set(['en', 'ar'].flatMap((l) => [cancellationEmail(l, { endsOn: '2027-01-01' }).subject, cancellationEmail(l, { endsOn: null }).subject]));
      /** The cancellation emails in the fake outbox, by recipient. */
      const cancellationMails = () => fake().sent.filter((m) => SUBJECTS.has(m.subject));

      /** Besides the founder (en): an ar manager; and two who get nothing: an inactive manager and one with no email. */
      const addManagers = async () => {
        const manager = (name: string, data: { email: string | null; locale: string; active: boolean }) =>
          ctx.owner.user.create({ data: { companyId, role: Role.MANAGEMENT, name, passwordHash: 'not-a-real-hash', sessionVersion: 1, ...data } });
        await manager('Arabic manager', { email: 'ar.manager@billing.test', locale: 'ar', active: true });
        await manager('Former manager', { email: 'former.manager@billing.test', locale: 'en', active: false });
        await manager('Phone-only manager', { email: null, locale: 'en', active: true });
      };
      const companyDay = async (at: Date) => dayInZone(at, (await ctx.owner.company.findUniqueOrThrow({ where: { id: companyId } })).timezone);

      it('a scheduled cancel stores the reason and the trimmed note in the audit row, and emails each active manager with an email once, in their own locale, with the end date', async () => {
        const periodEndsAt = new Date(T0.getTime() + 15 * DAY_MS);
        await setActive('BASIC', periodEndsAt);
        await addManagers();
        fake().sent.length = 0;
        const res = await auth(http().post('/billing/cancel')).send({ confirm: true, reason: 'TOO_EXPENSIVE', note: '  Too much for one site.  ' }).expect(200);
        // The answer is the summary, as before (the effect is unwrapped after the commit).
        expect(billingSummarySchema.parse(res.body).subscription).toMatchObject({ status: 'ACTIVE', cancelsAt: periodEndsAt.toISOString() });
        const [cancelled, ...more] = await audits('SUBSCRIPTION_CANCELLED');
        expect(more).toEqual([]);
        expect(cancelled!.after).toEqual({
          status: 'ACTIVE',
          cancelledAt: T0.toISOString(),
          cancelsAt: periodEndsAt.toISOString(),
          reason: 'TOO_EXPENSIVE',
          note: 'Too much for one site.',
        });
        const endsOn = await companyDay(periodEndsAt);
        const mails = cancellationMails().map((m) => ({ to: m.to, subject: m.subject }));
        expect(mails.sort((a, b) => a.to.localeCompare(b.to))).toEqual([
          { to: 'ar.manager@billing.test', subject: cancellationEmail('ar', { endsOn }).subject },
          { to: 'founder@billing.test', subject: cancellationEmail('en', { endsOn }).subject },
        ]);
        expect(cancellationMails().find((m) => m.to === 'founder@billing.test')!.text).toContain(`until ${endsOn}`);
        expect(cancellationMails().find((m) => m.to === 'ar.manager@billing.test')!.html).toContain('lang="ar" dir="rtl"');
        // The note stays in the audit row: no mail carries it.
        expect(fake().sent.length).toBeGreaterThan(0);
        for (const m of fake().sent) expect({ to: m.to, hasNote: `${m.subject}${m.text}${m.html}`.includes('Too much for one site') }).toEqual({ to: m.to, hasNote: false });
      });

      it('an immediate cancel stores the reason and note and emails "today"; a second cancel, refused ALREADY_CANCELLED, sends nothing', async () => {
        // TRIALING (the fixture's signup): no paid time left, so CANCELLED at once.
        await addManagers();
        fake().sent.length = 0;
        await auth(http().post('/billing/cancel')).send({ confirm: true, reason: 'PROJECT_FINISHED', note: 'Site handed over.' }).expect(200);
        expect((await audits('SUBSCRIPTION_CANCELLED'))[0]!.after).toEqual({
          status: 'CANCELLED',
          cancelledAt: T0.toISOString(),
          reason: 'PROJECT_FINISHED',
          note: 'Site handed over.',
        });
        expect(cancellationMails().map((m) => m.subject).sort()).toEqual(
          [cancellationEmail('ar', { endsOn: null }).subject, cancellationEmail('en', { endsOn: null }).subject].sort(),
        );

        fake().sent.length = 0;
        const again = await auth(http().post('/billing/cancel')).send({ confirm: true, reason: 'OTHER', note: 'again' }).expect(409);
        expect(again.body.details).toMatchObject({ reason: 'ALREADY_CANCELLED' });
        expect(fake().sent).toEqual([]);
        expect(await audits('SUBSCRIPTION_CANCELLED')).toHaveLength(1);
      });

      it('an older client\'s { confirm: true } still cancels, with no reason or note keys; an unknown reason, a 301-character note or an extra key is refused before anything is written or sent', async () => {
        await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
        fake().sent.length = 0;
        for (const body of [
          { confirm: true, reason: 'BORED' },
          { confirm: true, note: 'x'.repeat(301) },
          { confirm: true, note: '   ' },
          { confirm: true, why: 'x' },
        ]) {
          await auth(http().post('/billing/cancel')).send(body).expect(422);
        }
        expect(await audits('SUBSCRIPTION_CANCELLED')).toEqual([]);
        expect(fake().sent).toEqual([]);
        expect((await sub()).cancelsAt).toBeNull();

        await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
        const after = (await audits('SUBSCRIPTION_CANCELLED'))[0]!.after as Record<string, unknown>;
        expect(Object.keys(after).sort()).toEqual(['cancelledAt', 'cancelsAt', 'status']);
        expect(cancellationMails().map((m) => m.to)).toEqual(['founder@billing.test']);
      });
    });

    it('M17-q: while a cancel is scheduled, upgrade, extra-seat and extra-project quotes and purchases are CANCEL_SCHEDULED; the renewal quote is allowed', async () => {
      const project = await makeProject('Site A');
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
      await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
      const refused: [string, request.Test][] = [
        ['quote UPGRADE', auth(http().get('/billing/quote?kind=UPGRADE&planId=PROFESSIONAL'))],
        ['quote EXTRA_SEAT', auth(http().get(`/billing/quote?kind=EXTRA_SEAT&projectId=${project.id}&qty=1`))],
        ['quote EXTRA_PROJECT', auth(http().get('/billing/quote?kind=EXTRA_PROJECT&qty=1'))],
        ['POST upgrade', auth(http().post('/billing/upgrade')).send({ planId: 'PROFESSIONAL' })],
        ['POST extra-seats', auth(http().post('/billing/extra-seats')).send({ projectId: project.id, qty: 1 })],
        ['POST extra-projects', auth(http().post('/billing/extra-projects')).send({ qty: 1 })],
      ];
      for (const [label, call] of refused) {
        const res = await call;
        expect({ label, status: res.status, code: res.body.code, reason: res.body.details?.reason }).toEqual({
          label,
          status: 409,
          code: ERROR_CODES.BILLING_ACTION_UNAVAILABLE,
          reason: 'CANCEL_SCHEDULED',
        });
      }
      expect(await ctx.owner.invoice.count({ where: { companyId, status: 'OPEN' } })).toBe(0);
      await auth(http().get('/billing/quote?kind=SUBSCRIPTION&planId=BASIC&interval=MONTHLY')).expect(200);

      // After undo the same quotes price again (positive control).
      await auth(http().post('/billing/cancel/undo')).send({}).expect(200);
      await auth(http().get('/billing/quote?kind=UPGRADE&planId=PROFESSIONAL')).expect(200);
      await auth(http().get(`/billing/quote?kind=EXTRA_SEAT&projectId=${project.id}&qty=1`)).expect(200);
      await auth(http().get('/billing/quote?kind=EXTRA_PROJECT&qty=1')).expect(200);
    });

    it('M17-j: while a paid early renewal has not started, upgrade, extra-seat and extra-project quotes and purchases are RENEWAL_PENDING; they price again once it starts', async () => {
      const project = await makeProject('Site A');
      const end = new Date(T0.getTime() + 15 * DAY_MS);
      await setActive('BASIC', end, 'MONTHLY', new Date(T0.getTime() - 15 * DAY_MS));
      // Positive control: with no renewal paid, the quotes price.
      await auth(http().get('/billing/quote?kind=UPGRADE&planId=PROFESSIONAL')).expect(200);
      // Monthly Basic renews early to annual Basic (an ACTIVE checkout may change the interval, not the plan).
      const renewal = await checkout('BASIC', 'ANNUAL');
      expect(await pay(renewal.id, renewal.amountKes)).toMatchObject({ outcome: 'APPLIED' });
      expect(await sub()).toMatchObject({ periodStartsAt: end, interval: 'ANNUAL' });
      const calls = (): [string, request.Test][] => [
        ['quote UPGRADE', auth(http().get('/billing/quote?kind=UPGRADE&planId=PROFESSIONAL'))],
        ['quote EXTRA_SEAT', auth(http().get(`/billing/quote?kind=EXTRA_SEAT&projectId=${project.id}&qty=1`))],
        ['quote EXTRA_PROJECT', auth(http().get('/billing/quote?kind=EXTRA_PROJECT&qty=1'))],
        ['POST upgrade', auth(http().post('/billing/upgrade')).send({ planId: 'PROFESSIONAL' })],
        ['POST extra-seats', auth(http().post('/billing/extra-seats')).send({ projectId: project.id, qty: 1 })],
        ['POST extra-projects', auth(http().post('/billing/extra-projects')).send({ qty: 1 })],
      ];
      for (const [label, call] of calls()) {
        const res = await call;
        expect({ label, status: res.status, code: res.body.code, reason: res.body.details?.reason }).toEqual({
          label,
          status: 409,
          code: ERROR_CODES.BILLING_ACTION_UNAVAILABLE,
          reason: 'RENEWAL_PENDING',
        });
      }
      expect(await ctx.owner.invoice.count({ where: { companyId, status: 'OPEN' } })).toBe(0);
      // Just before the start it is still pending; at the start the quotes price.
      ctx.clock.set(new Date(end.getTime() - 1));
      expect((await auth(http().get('/billing/quote?kind=UPGRADE&planId=PROFESSIONAL')).expect(409)).body.details.reason).toBe('RENEWAL_PENDING');
      ctx.clock.set(end);
      await auth(http().get('/billing/quote?kind=UPGRADE&planId=PROFESSIONAL')).expect(200);
      await auth(http().get(`/billing/quote?kind=EXTRA_SEAT&projectId=${project.id}&qty=1`)).expect(200);
      await auth(http().get('/billing/quote?kind=EXTRA_PROJECT&qty=1')).expect(200);
    });

    it('M17-j: a same-plan, same-interval early renewal blocks the add-on quotes too', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS), 'MONTHLY', new Date(T0.getTime() - 15 * DAY_MS));
      const renewal = await checkout('BASIC');
      expect(await pay(renewal.id, renewal.amountKes)).toMatchObject({ outcome: 'APPLIED' });
      const res = await auth(http().get('/billing/quote?kind=EXTRA_PROJECT&qty=1')).expect(409);
      expect(res.body).toMatchObject({ code: ERROR_CODES.BILLING_ACTION_UNAVAILABLE, details: { reason: 'RENEWAL_PENDING' } });
    });

    it('M17-j: a trial paid before it ends is a conversion, not a pending renewal: upgrade, seat and project still price', async () => {
      const project = await makeProject('Site A');
      const inv = await checkout('BASIC');
      expect(await pay(inv.id, inv.amountKes)).toMatchObject({ outcome: 'APPLIED' });
      expect(await sub()).toMatchObject({ status: 'ACTIVE', periodStartsAt: trialEndsAt, earlierPeriodStarts: [] });
      expect(ctx.clock.now().getTime()).toBeLessThan(trialEndsAt.getTime());
      await auth(http().get('/billing/quote?kind=UPGRADE&planId=PROFESSIONAL')).expect(200);
      await auth(http().get(`/billing/quote?kind=EXTRA_SEAT&projectId=${project.id}&qty=1`)).expect(200);
      await auth(http().get('/billing/quote?kind=EXTRA_PROJECT&qty=1')).expect(200);
    });

    it('M17-j: CANCEL_SCHEDULED is checked before RENEWAL_PENDING', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS), 'MONTHLY', new Date(T0.getTime() - 15 * DAY_MS));
      const renewal = await checkout('BASIC');
      await pay(renewal.id, renewal.amountKes);
      await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
      const res = await auth(http().get('/billing/quote?kind=EXTRA_PROJECT&qty=1')).expect(409);
      expect(res.body.details.reason).toBe('CANCEL_SCHEDULED');
    });

    it('M1: resubscribing from CANCELLED clears the export request and the used flag, audited; a later cancellation may ask again', async () => {
      const periodEndsAt = new Date(T0.getTime() + 15 * DAY_MS);
      await setActive('BASIC', periodEndsAt);
      await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
      // O1: the cancel takes effect at the period end; the export is for a CANCELLED company.
      ctx.clock.set(periodEndsAt);
      await auth(http().post('/billing/export-request')).send({}).expect(200);
      const requestedAt = ctx.clock.now();
      await ctx.owner.subscription.update({ where: { companyId }, data: { exportUsed: true } });

      ctx.clock.advance(DAY_MS);
      const inv = await checkout('BASIC');
      expect(await pay(inv.id, 10_000)).toMatchObject({ outcome: 'APPLIED' });
      // M18 (B2): a renewal from CANCELLED clears the cancel date as well.
      expect(await sub()).toMatchObject({ status: 'ACTIVE', exportRequestedAt: null, exportUsed: false, cancelledAt: null });
      const [renewed] = await audits('SUBSCRIPTION_RENEWED');
      expect(renewed!.before).toMatchObject({ status: 'CANCELLED', exportRequestedAt: requestedAt.toISOString(), exportUsed: true });
      expect(renewed!.after).toMatchObject({ status: 'ACTIVE', exportRequestedAt: null, exportUsed: false });

      await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
      ctx.clock.set((await sub()).cancelsAt!);
      await auth(http().post('/billing/export-request')).send({}).expect(200);
    });

    it('M1: a renewal that is not from CANCELLED or READ_ONLY (here GRACE) leaves the export columns out of the audit', async () => {
      const missed = new Date(T0.getTime() + 2 * DAY_MS);
      await setActive('BASIC', missed);
      ctx.clock.set(new Date(missed.getTime() + 1 * DAY_MS));
      expect((await auth(http().get('/billing/summary')).expect(200)).body.subscription.status).toBe('GRACE');
      const inv = await checkout('BASIC');
      await pay(inv.id, 10_000);
      const [renewed] = await audits('SUBSCRIPTION_RENEWED');
      expect(renewed!.after).not.toHaveProperty('exportUsed');
      expect(renewed!.after).not.toHaveProperty('exportRequestedAt');
    });

    describe('M17-f: one export for a READ_ONLY company, without cancelling', () => {
      const lapsedPaid = () => setActive('BASIC', new Date(T0.getTime() - 10 * DAY_MS));
      const lapsedTrial = () => ctx.owner.subscription.update({ where: { companyId }, data: { trialEndsAt: new Date(T0.getTime() - 10 * DAY_MS) } });
      const statusNow = async () => (await auth(http().get('/billing/summary')).expect(200)).body.subscription.status as string;

      it.each([
        ['a lapsed paid company', lapsedPaid],
        ['a lapsed never-paid trial', lapsedTrial],
      ])('%s can request once, and the retention clock inputs are untouched', async (_label, lapse) => {
        await lapse();
        expect(await statusNow()).toBe('READ_ONLY');
        const before = await sub();
        const res = await auth(http().post('/billing/export-request')).send({}).expect(200);
        expect(billingSummarySchema.parse(res.body).subscription).toMatchObject({ status: 'READ_ONLY', exportRequestedAt: ctx.clock.now().toISOString() });
        const after = await sub();
        expect({ cancelledAt: after.cancelledAt, cancelsAt: after.cancelsAt, periodEndsAt: after.periodEndsAt, trialEndsAt: after.trialEndsAt }).toEqual({
          cancelledAt: before.cancelledAt,
          cancelsAt: before.cancelsAt,
          periodEndsAt: before.periodEndsAt,
          trialEndsAt: before.trialEndsAt,
        });
        const twice = await auth(http().post('/billing/export-request')).send({}).expect(409);
        expect(twice.body.code).toBe(ERROR_CODES.EXPORT_ALREADY_REQUESTED);
      });

      it('TRIALING, ACTIVE (also with a scheduled cancel) and GRACE still answer BILLING_ACTION_UNAVAILABLE NOT_CANCELLED', async () => {
        const refused = async (status: string) => {
          const res = await auth(http().post('/billing/export-request')).send({}).expect(409);
          expect({ status, code: res.body.code, reason: res.body.details?.reason }).toEqual({
            status,
            code: ERROR_CODES.BILLING_ACTION_UNAVAILABLE,
            reason: 'NOT_CANCELLED',
          });
        };
        await refused('TRIALING');
        await setActive('BASIC', new Date(T0.getTime() + 15 * DAY_MS));
        await refused('ACTIVE');
        await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
        expect(await statusNow()).toBe('ACTIVE');
        await refused('ACTIVE scheduled cancel');
        await setActive('BASIC', new Date(T0.getTime() - 1 * DAY_MS));
        await ctx.owner.subscription.update({ where: { companyId }, data: { cancelsAt: null, cancelledAt: null } });
        expect(await statusNow()).toBe('GRACE');
        await refused('GRACE');
        expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'EXPORT_REQUESTED' } })).toBe(0);
      });

      it('a payment from READ_ONLY resets the export flags (audited); the next lapse gets one again', async () => {
        await lapsedPaid();
        await auth(http().post('/billing/export-request')).send({}).expect(200);
        await ctx.owner.subscription.update({ where: { companyId }, data: { exportUsed: true } });
        const requestedAt = ctx.clock.now();

        const inv = await checkout('BASIC');
        expect(await pay(inv.id, 10_000)).toMatchObject({ outcome: 'APPLIED' });
        expect(await sub()).toMatchObject({ status: 'ACTIVE', exportRequestedAt: null, exportUsed: false });
        const [renewed] = await audits('SUBSCRIPTION_RENEWED');
        expect(renewed!.before).toMatchObject({ status: 'READ_ONLY', exportRequestedAt: requestedAt.toISOString(), exportUsed: true });
        expect(renewed!.after).toMatchObject({ status: 'ACTIVE', exportRequestedAt: null, exportUsed: false });

        ctx.clock.advance(60 * DAY_MS);
        expect(await statusNow()).toBe('READ_ONLY');
        await auth(http().post('/billing/export-request')).send({}).expect(200);
      });

      it('a READ_ONLY company that exported and then cancels has used its export (EXPORT_ALREADY_USED)', async () => {
        await lapsedPaid();
        await auth(http().post('/billing/export-request')).send({}).expect(200);
        await ctx.owner.subscription.update({ where: { companyId }, data: { exportUsed: true } });
        const cancel = await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
        expect(billingSummarySchema.parse(cancel.body).subscription.status).toBe('CANCELLED');
        expect(await sub()).toMatchObject({ exportUsed: true });
        const again = await auth(http().post('/billing/export-request')).send({}).expect(409);
        expect(again.body.code).toBe(ERROR_CODES.EXPORT_ALREADY_USED);
      });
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

  describe('effective-dated prices (M15, O5, A4, D-117)', () => {
    // The company existed before every price row below was written, so a rise reaches it only 30 days after its
    // PRICE_CHANGE notice was sent (A4). Set explicitly: signup stamps the wall clock, not the FakeClock.
    const BORN = new Date(T0.getTime() - 120 * DAY_MS);
    beforeEach(async () => {
      await ctx.owner.company.update({ where: { id: companyId }, data: { createdAt: BORN } });
    });

    /** A price row as the CLI writes it, after the company was created. Annual is 10 x monthly. */
    const addPrice = (planId: string, effectiveFrom: Date, monthly: number, extraSeat = 2_000) =>
      ctx.owner.planPrice.create({
        data: {
          planId,
          effectiveFrom,
          monthlyPriceKes: monthly,
          annualPriceKes: monthly * 10,
          extraSeatPriceKes: extraSeat,
          extraProjectPriceKes: 5_000,
          monthlyPriceUsd: 90,
          annualPriceUsd: 900,
          extraSeatPriceUsd: 15,
          extraProjectPriceUsd: 40,
          createdAt: new Date(BORN.getTime() + DAY_MS),
          createdBy: 'cli:ops@billing.test',
        },
      });
    /** The sweep's sent-log row for a rise (Task 9 writes it; here the fixture does). */
    const sendNotice = (planPriceId: string, sentAt: Date) =>
      ctx.owner.billingNotice.create({
        // Reserved an hour before it was sent: only sentAt starts the 30 days.
        data: { companyId, kind: 'PRICE_CHANGE', key: planPriceId, planPriceId, reservedAt: new Date(sentAt.getTime() - 3_600_000), sentAt, recipients: 1 },
      });
    const quoteNow = async (planId: string, interval = 'MONTHLY') =>
      billingQuoteSchema.parse((await auth(http().get(`/billing/quote?kind=SUBSCRIPTION&planId=${planId}&interval=${interval}`)).expect(200)).body);

    describe('Review Focus 1: a rise during an open prompt', () => {
      // READ_ONLY, so the quoted period starts at the quote (Q). The rise takes effect a day later, its notice sent
      // 40 days before Q: it reaches this company on its own date.
      const missed = new Date(T0.getTime() + 2 * DAY_MS);
      const Q = new Date(missed.getTime() + 6 * DAY_MS);
      const RISE_FROM = new Date(Q.getTime() + DAY_MS);
      const arrange = async () => {
        await setActive('BASIC', missed);
        ctx.clock.set(Q);
        const rise = await addPrice('BASIC', RISE_FROM, 12_000);
        await sendNotice(rise.id, new Date(Q.getTime() - 40 * DAY_MS));
        const inv = await checkout('BASIC');
        expect((await sub()).status).toBe('READ_ONLY');
        expect(inv.amountKes).toBe(10_000);
        return inv;
      };

      it('quoted before the rise, paid 3 days after it took effect: applied at the quoted amount', async () => {
        const inv = await arrange();
        ctx.clock.set(new Date(RISE_FROM.getTime() + 3 * DAY_MS));
        // The rise really reaches the company now: a fresh quote is the new price.
        expect((await quoteNow('BASIC')).amountKes).toBe(12_000);
        expect(await pay(inv.id, 10_000)).toMatchObject({ outcome: 'APPLIED', invoiceId: inv.id });
        expect(await sub()).toMatchObject({
          status: 'ACTIVE',
          periodStartsAt: ctx.clock.now(),
          periodEndsAt: addInterval(ctx.clock.now(), 'MONTHLY'),
        });
      });

      it('the same invoice paid 8 days after quoting, past its period start: PRICE_CHANGED at the new price', async () => {
        const inv = await arrange();
        ctx.clock.set(new Date(Q.getTime() + 8 * DAY_MS));
        expect(await pay(inv.id, 10_000)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'PRICE_CHANGED' });
        expect((await audits('PAYMENT_UNAPPLIED'))[0]!.after).toMatchObject({ reason: 'PRICE_CHANGED', quoted: 10_000, required: 12_000 });
        expect((await invoice(inv.id)).status).toBe('OPEN');
      });

      it('the honour window is inclusive: paid exactly at quote + 7 days applies; 1 ms later is PRICE_CHANGED', async () => {
        const inv = await arrange();
        const until = new Date(Q.getTime() + 7 * DAY_MS);
        ctx.clock.set(new Date(until.getTime() + 1));
        expect(await pay(inv.id, 10_000)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'PRICE_CHANGED' });
        ctx.clock.set(until);
        expect(await pay(inv.id, 10_000)).toMatchObject({ outcome: 'APPLIED' });
      });

      it('a manual payment entered after the window, for money paid inside it, is honoured (judged at paidAt)', async () => {
        const inv = await arrange();
        ctx.clock.set(new Date(Q.getTime() + 10 * DAY_MS));
        const paidAt = new Date(Q.getTime() + 6 * DAY_MS);
        expect(await pay(inv.id, 10_000, { method: 'BANK_TRANSFER', paidAt })).toMatchObject({ outcome: 'APPLIED' });
        // The period still starts at entry (READ_ONLY: now), as before.
        expect(await sub()).toMatchObject({ status: 'ACTIVE', periodStartsAt: ctx.clock.now() });
      });

      it('a second Renew after the rise returns the honoured invoice instead of voiding it; its late approval applies', async () => {
        const inv = await arrange();
        ctx.clock.set(new Date(RISE_FROM.getTime() + 3 * DAY_MS));
        const again = await checkout('BASIC');
        expect(again).toMatchObject({ id: inv.id, status: 'OPEN', amountKes: 10_000 });
        expect(await audits('INVOICE_VOIDED')).toHaveLength(0);
        expect(await pay(inv.id, 10_000)).toMatchObject({ outcome: 'APPLIED' });
      });
    });

    it('a Renew past the honour window supersedes the old invoice at the new price', async () => {
      const missed = new Date(T0.getTime() + 2 * DAY_MS);
      const Q = new Date(missed.getTime() + 6 * DAY_MS);
      await setActive('BASIC', missed);
      ctx.clock.set(Q);
      const rise = await addPrice('BASIC', new Date(Q.getTime() + DAY_MS), 12_000);
      await sendNotice(rise.id, new Date(Q.getTime() - 40 * DAY_MS));
      const old = await checkout('BASIC');
      ctx.clock.set(new Date(Q.getTime() + 8 * DAY_MS));
      const fresh = await checkout('BASIC');
      expect(fresh.id).not.toBe(old.id);
      expect(fresh.amountKes).toBe(12_000);
      expect((await invoice(old.id)).status).toBe('VOID');
    });

    it('a seat purchase spares an honoured renewal; an upgrade still voids it', async () => {
      await setActive('BASIC', new Date(T0.getTime() + 20 * DAY_MS), 'MONTHLY', new Date(T0.getTime() - 10 * DAY_MS));
      const p = await makeProject('Site A');
      const renewal = await checkout('BASIC');
      const seat = invoiceSchema.parse((await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 1 }).expect(201)).body);
      expect((await invoice(renewal.id)).status).toBe('OPEN');
      expect((await invoice(seat.id)).status).toBe('OPEN');
      await auth(http().post('/billing/upgrade')).send({ planId: 'PROFESSIONAL' }).expect(201);
      expect((await invoice(renewal.id)).status).toBe('VOID');
      expect((await invoice(seat.id)).status).toBe('VOID');
    });

    it('after an early renewal, a seat is refused until the new period starts (M17-j), then uses that period\'s price', async () => {
      // The running period started 10 days ago at the old seat price; the seat price rises 5 days from now.
      const start = new Date(T0.getTime() - 10 * DAY_MS);
      const end = new Date(T0.getTime() + 20 * DAY_MS);
      await setActive('BASIC', end, 'MONTHLY', start);
      const p = await makeProject('Site A');
      const rise = await addPrice('BASIC', new Date(T0.getTime() + 5 * DAY_MS), 10_000, 3_000);
      await sendNotice(rise.id, new Date(T0.getTime() - 40 * DAY_MS));
      // A second rise, after the new period starts: today's seat price then differs from the running period's 3,000.
      const rise2 = await addPrice('BASIC', new Date(end.getTime() + 5 * DAY_MS), 10_000, 4_000);
      await sendNotice(rise2.id, new Date(T0.getTime() - 40 * DAY_MS));
      const renewal = await checkout('BASIC');
      expect(await pay(renewal.id, renewal.amountKes)).toMatchObject({ outcome: 'APPLIED' });
      const newEnd = addInterval(end, 'MONTHLY');
      expect(await sub()).toMatchObject({ periodStartsAt: end, earlierPeriodStarts: [start], periodEndsAt: newEnd });
      ctx.clock.set(new Date(T0.getTime() + 6 * DAY_MS));
      const early = await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 1 }).expect(409);
      expect(early.body).toMatchObject({ code: ERROR_CODES.BILLING_ACTION_UNAVAILABLE, details: { reason: 'RENEWAL_PENDING' } });
      // From the new period's start it is the running period: its seat price (3,000, not today's 4,000) x 15 days left / 30 = 1,500.
      ctx.clock.set(new Date(newEnd.getTime() - 15 * DAY_MS));
      const seat = invoiceSchema.parse((await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 1 }).expect(201)).body);
      expect(seat.amountKes).toBe(1_500);
      expect(await pay(seat.id, 1_500)).toMatchObject({ outcome: 'APPLIED' });
    });

    it('two early renewals in a row: a seat is refused while one is pending; with one paid, prorations follow the period in progress (fix round 2, M17-j)', async () => {
      // S0..E1 is running. Seat prices: 2,000 now; 3,000 from T0+15d (so for E1..E2); 4,000 from T0+40d (for E2..).
      const S0 = new Date(T0.getTime() - 10 * DAY_MS);
      const E1 = new Date(T0.getTime() + 20 * DAY_MS);
      const E2 = addInterval(E1, 'MONTHLY');
      const E3 = addInterval(E2, 'MONTHLY');
      await setActive('BASIC', E1, 'MONTHLY', S0);
      const p = await makeProject('Site A');
      const r1 = await addPrice('BASIC', new Date(T0.getTime() + 15 * DAY_MS), 10_000, 3_000);
      const r2 = await addPrice('BASIC', new Date(T0.getTime() + 40 * DAY_MS), 10_000, 4_000);
      await sendNotice(r1.id, new Date(T0.getTime() - 40 * DAY_MS));
      await sendNotice(r2.id, new Date(T0.getTime() - 40 * DAY_MS));
      const payRenewal = async () => {
        const renewal = await checkout('BASIC');
        expect(await pay(renewal.id, renewal.amountKes)).toMatchObject({ outcome: 'APPLIED' });
      };
      const seatQuote = async () =>
        invoiceSchema.parse((await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 1 }).expect(201)).body).amountKes;
      const prorated = (price: number, end: Date) => Math.ceil((price * (end.getTime() - ctx.clock.now().getTime())) / (30 * DAY_MS));
      // M17-j: with a renewal paid and not started, a seat is refused (RENEWAL_PENDING), so the in-progress price is
      // quoted only once no paid period lies ahead. Before E1, with none paid, the S0 period is in progress: 2,000.
      ctx.clock.set(new Date(T0.getTime() + DAY_MS));
      expect(await seatQuote()).toBe(prorated(2_000, E1));
      await payRenewal();
      await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 1 }).expect(409);
      // Between E1 and E2, with the second renewal not yet paid. Today's price is already 4,000 (from T0+40d), but the
      // E1 period is in progress: its 3,000 (this step discriminates in-progress-start pricing from today's).
      ctx.clock.set(new Date(T0.getTime() + 45 * DAY_MS));
      expect(await seatQuote()).toBe(prorated(3_000, E2));
      await payRenewal();
      const pending = await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 1 }).expect(409);
      expect(pending.body.details.reason).toBe('RENEWAL_PENDING');
      // From E2: 4,000.
      ctx.clock.set(new Date(E2.getTime() + 4 * DAY_MS));
      expect(await seatQuote()).toBe(prorated(4_000, E3));
      expect(await sub()).toMatchObject({ periodStartsAt: E2, earlierPeriodStarts: [E1], periodEndsAt: E3 });
    });

    describe('a spared renewal and a seat or project quote: whichever is paid first voids the other (fix round 2)', () => {
      const arrange = async () => {
        await setActive('BASIC', new Date(T0.getTime() + 20 * DAY_MS), 'MONTHLY', new Date(T0.getTime() - 10 * DAY_MS));
        const p = await makeProject('Site A');
        const renewal = await checkout('BASIC');
        const seat = invoiceSchema.parse((await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 1 }).expect(201)).body);
        expect((await invoice(renewal.id)).status).toBe('OPEN');
        return { p, renewal, seat };
      };
      const extraSeats = async (id: string) => (await ctx.owner.project.findUniqueOrThrow({ where: { id } })).extraSeats;

      it('the renewal paid first voids the open seat quote; paying the seat later is INVOICE_NOT_OPEN', async () => {
        const { p, renewal, seat } = await arrange();
        expect(await pay(renewal.id, renewal.amountKes)).toMatchObject({ outcome: 'APPLIED' });
        const before = await sub();
        // Without the void the seat would now be PRICE_CHANGED: it prorates over the period the renewal extended.
        expect(await pay(seat.id, seat.amountKes)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'INVOICE_NOT_OPEN' });
        expect((await invoice(seat.id)).status).toBe('VOID');
        expect((await audits('INVOICE_VOIDED')).map((a) => a.after)).toEqual([expect.objectContaining({ kind: 'EXTRA_SEAT', reason: 'SUPERSEDED' })]);
        expect(await extraSeats(p.id)).toBe(0);
        expect(await audits('EXTRA_SEATS_PURCHASED')).toHaveLength(0);
        expect(await audits('SUBSCRIPTION_RENEWED')).toHaveLength(1);
        expect(await sub()).toEqual(before);
      });

      it('a platform-recorded payment: the sibling INVOICE_VOIDED names the platform admin, like INVOICE_PAID (D-053)', async () => {
        const { seat, renewal } = await arrange();
        const admin = await ctx.owner.platformAdmin.create({ data: { email: 'ops@sibling.test', name: 'Ops', passwordHash: 'x' } });
        // The platform path runs in a system context: no tenant user.
        const outcome = await prisma.runInTenant(systemTenantContext(companyId), () =>
          billing.applyPayment(renewal.id, { amountKes: renewal.amountKes, method: 'BANK_TRANSFER', paidAt: ctx.clock.now(), platformAdminId: admin.id }),
        );
        expect(outcome).toMatchObject({ outcome: 'APPLIED' });
        const [paid] = await audits('INVOICE_PAID');
        const [voided] = await audits('INVOICE_VOIDED');
        expect(paid).toMatchObject({ actorId: null, after: expect.objectContaining({ platformAdminId: admin.id }) });
        expect(voided).toMatchObject({ entityId: seat.id, actorId: null, after: expect.objectContaining({ reason: 'SUPERSEDED', platformAdminId: admin.id }) });
      });

      it('the seat paid first voids the open renewal; paying the renewal later is INVOICE_NOT_OPEN', async () => {
        const { p, renewal, seat } = await arrange();
        const before = await sub();
        expect(await pay(seat.id, seat.amountKes)).toMatchObject({ outcome: 'APPLIED' });
        // Without the void the renewal would now be PRICE_CHANGED: its live seats went up.
        expect(await pay(renewal.id, renewal.amountKes)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'INVOICE_NOT_OPEN' });
        expect((await invoice(renewal.id)).status).toBe('VOID');
        expect((await audits('INVOICE_VOIDED')).map((a) => a.after)).toEqual([expect.objectContaining({ kind: 'SUBSCRIPTION', reason: 'SUPERSEDED' })]);
        expect(await audits('SUBSCRIPTION_RENEWED')).toHaveLength(0);
        expect(await audits('EXTRA_SEATS_PURCHASED')).toHaveLength(1);
        expect(await extraSeats(p.id)).toBe(1);
        expect(await sub()).toMatchObject({ periodStartsAt: before.periodStartsAt, periodEndsAt: before.periodEndsAt });
      });

      it('an extra-project quote spares the renewal too; paying it voids the renewal', async () => {
        await setActive('BASIC', new Date(T0.getTime() + 20 * DAY_MS), 'MONTHLY', new Date(T0.getTime() - 10 * DAY_MS));
        const renewal = await checkout('BASIC');
        const project = invoiceSchema.parse((await auth(http().post('/billing/extra-projects')).send({ qty: 1 }).expect(201)).body);
        expect((await invoice(renewal.id)).status).toBe('OPEN');
        expect((await invoice(project.id)).status).toBe('OPEN');
        expect(await pay(project.id, project.amountKes)).toMatchObject({ outcome: 'APPLIED' });
        expect((await invoice(renewal.id)).status).toBe('VOID');
        expect(await pay(renewal.id, renewal.amountKes)).toMatchObject({ outcome: 'UNAPPLIED', reason: 'INVOICE_NOT_OPEN' });
        expect(await sub()).toMatchObject({ extraProjects: 1 });
      });

      it('a seat quote voids a renewal past its honour window', async () => {
        // Quoted in GRACE: the period starts at the missed end, so the renewal is honoured for 7 days from the quote.
        await setActive('BASIC', new Date(T0.getTime() - DAY_MS), 'MONTHLY', new Date(T0.getTime() - 31 * DAY_MS));
        const p = await makeProject('Site A');
        const renewal = await checkout('BASIC');
        // Eight days on the subscription is ACTIVE again (owner SQL), and a seat is quoted.
        ctx.clock.set(new Date(T0.getTime() + 8 * DAY_MS));
        await setActive('BASIC', new Date(T0.getTime() + 30 * DAY_MS), 'MONTHLY', new Date(T0.getTime()));
        await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 1 }).expect(201);
        expect((await invoice(renewal.id)).status).toBe('VOID');
      });
    });

    describe('add-on quotes are honoured for 7 days at the row they quoted (fix round 1)', () => {
      it('an extra seat quoted before a seat-price rise, paid 2 days after it, applies', async () => {
        await setActive('BASIC', new Date(T0.getTime() + 20 * DAY_MS));
        const p = await makeProject('Site A');
        const rise = await addPrice('BASIC', new Date(T0.getTime() + DAY_MS), 10_000, 3_000);
        await sendNotice(rise.id, new Date(T0.getTime() - 40 * DAY_MS));
        const seat = invoiceSchema.parse((await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 1 }).expect(201)).body);
        expect(seat.amountKes).toBe(1_334);
        ctx.clock.set(new Date(T0.getTime() + 2 * DAY_MS));
        // Re-quoted at today's 3,000 it would need 1,800; honoured at its row it needs 1,200.
        expect(await pay(seat.id, 1_334)).toMatchObject({ outcome: 'APPLIED' });
      });

      it('an upgrade quoted before the target plan rose, paid 2 days after, applies', async () => {
        await setActive('BASIC', new Date(T0.getTime() + 20 * DAY_MS));
        const rise = await addPrice('PROFESSIONAL', new Date(T0.getTime() + DAY_MS), 20_000);
        await sendNotice(rise.id, new Date(T0.getTime() - 40 * DAY_MS));
        const up = invoiceSchema.parse((await auth(http().post('/billing/upgrade')).send({ planId: 'PROFESSIONAL' }).expect(201)).body);
        expect(up.amountKes).toBe(5_334);
        ctx.clock.set(new Date(T0.getTime() + 2 * DAY_MS));
        // Re-quoted at the new 20,000 it would need 6,000; honoured at its rows it needs 4,800.
        expect(await pay(up.id, 5_334)).toMatchObject({ outcome: 'APPLIED' });
        expect((await sub()).planId).toBe('PROFESSIONAL');
      });
    });

    it("a rise whose notice was never sent does not reach the company: the quote stays at today's price", async () => {
      await addPrice('BASIC', new Date(T0.getTime() + DAY_MS), 12_000);
      ctx.clock.set(new Date(T0.getTime() + 60 * DAY_MS));
      expect((await quoteNow('BASIC')).amountKes).toBe(10_000);
      const plans = (await auth(http().get('/billing/plans')).expect(200)).body.plans.map((p: unknown) => billingPlanSchema.parse(p));
      expect(plans[0]).toMatchObject({ id: 'BASIC', monthlyPriceKes: 10_000 });
      // The public list has no company: it shows the new price.
      const pub = (await http().get('/public/plans').expect(200)).body.plans.map((p: unknown) => billingPlanSchema.parse(p));
      expect(pub[0]).toMatchObject({ id: 'BASIC', monthlyPriceKes: 12_000, annualPriceKes: 120_000, monthlyPriceUsd: 90 });
    });

    it('an annual period keeps its price to its end; the renewal pays the new price', async () => {
      const start = new Date(T0.getTime() - 100 * DAY_MS);
      const end = new Date(T0.getTime() + 265 * DAY_MS);
      await setActive('BASIC', end, 'ANNUAL', start);
      const p = await makeProject('Site A');
      // Plan and seat prices rise 10 days from now, notice sent 30 days ago.
      const rise = await addPrice('BASIC', new Date(T0.getTime() + 10 * DAY_MS), 12_000, 3_000);
      await sendNotice(rise.id, new Date(T0.getTime() - 30 * DAY_MS));
      ctx.clock.set(new Date(T0.getTime() + 20 * DAY_MS));
      // A seat bought now prorates at the period's own (old) price: ceil(2,000 x 12 x 245 / 365) = 16,110, not the
      // 24,165 the new 3,000 would give.
      const seat = invoiceSchema.parse((await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 1 }).expect(201)).body);
      expect(seat.amountKes).toBe(16_110);
      expect(await pay(seat.id, 16_110)).toMatchObject({ outcome: 'APPLIED' });
      // The renewal starts at the period end, after the rise: the new plan and seat prices.
      const renewal = await checkout('BASIC', 'ANNUAL');
      expect(renewal.amountKes).toBe(120_000 + 3_000 * 12);
    });

    it("an extra seat mid-period uses the current period's price after a rise", async () => {
      // The period started 10 days ago; the seat price rose 5 days ago (notice sent well before).
      await setActive('BASIC', new Date(T0.getTime() + 20 * DAY_MS), 'MONTHLY', new Date(T0.getTime() - 10 * DAY_MS));
      const p = await makeProject('Site A');
      const rise = await addPrice('BASIC', new Date(T0.getTime() - 5 * DAY_MS), 10_000, 3_000);
      await sendNotice(rise.id, new Date(T0.getTime() - 40 * DAY_MS));
      const inv = invoiceSchema.parse((await auth(http().post('/billing/extra-seats')).send({ projectId: p.id, qty: 1 }).expect(201)).body);
      // ceil(2,000 x 20 / 30) = 1,334 at the period's price, not 2,000 at today's 3,000.
      expect(inv.amountKes).toBe(1_334);
      expect(await pay(inv.id, 1_334)).toMatchObject({ outcome: 'APPLIED' });
      expect((await ctx.owner.project.findUniqueOrThrow({ where: { id: p.id } })).extraSeats).toBe(1);
    });

    it('an open invoice created before this release keeps its amount', async () => {
      // An M14 invoice: no priceId in its effect. READ_ONLY company, quoted at Q; a rise reaches it a day later.
      const missed = new Date(T0.getTime() + 2 * DAY_MS);
      const Q = new Date(missed.getTime() + 6 * DAY_MS);
      await setActive('BASIC', missed);
      ctx.clock.set(Q);
      const legacy = await ctx.owner.invoice.create({
        data: {
          companyId,
          number: 1,
          kind: 'SUBSCRIPTION',
          status: 'OPEN',
          amountKes: 10_000,
          effect: {
            planId: 'BASIC',
            interval: 'MONTHLY',
            periodStartsAt: Q.toISOString(),
            periodEndsAt: addInterval(Q, 'MONTHLY').toISOString(),
            activeExtraSeats: 0,
          },
          description: 'BASIC plan, monthly',
          createdAt: Q,
        },
      });
      await ctx.owner.company.update({ where: { id: companyId }, data: { nextInvoiceNumber: 2 } });
      const rise = await addPrice('BASIC', new Date(Q.getTime() + DAY_MS), 12_000);
      await sendNotice(rise.id, new Date(Q.getTime() - 40 * DAY_MS));
      ctx.clock.set(new Date(Q.getTime() + 4 * DAY_MS));
      expect((await quoteNow('BASIC')).amountKes).toBe(12_000);
      expect(await pay(legacy.id, 10_000)).toMatchObject({ outcome: 'APPLIED' });
      expect((await sub()).status).toBe('ACTIVE');
    });

    describe('O5: a new period pays the price in effect on its start date, not on the quote date', () => {
      it('ACTIVE early renewal: the period starts after the rise reaches the company, so the quote is the new price', async () => {
        await setActive('BASIC', new Date(T0.getTime() + 20 * DAY_MS));
        const rise = await addPrice('BASIC', new Date(T0.getTime() + 10 * DAY_MS), 12_000);
        await sendNotice(rise.id, new Date(T0.getTime() - 30 * DAY_MS));
        expect((await checkout('BASIC')).amountKes).toBe(12_000);
      });

      it('GRACE: the period starts at the missed end, before the rise, so the quote is the old price', async () => {
        const missed = new Date(T0.getTime() + 2 * DAY_MS);
        await setActive('BASIC', missed);
        const rise = await addPrice('BASIC', new Date(T0.getTime() + 3 * DAY_MS), 12_000);
        await sendNotice(rise.id, new Date(T0.getTime() - 40 * DAY_MS));
        ctx.clock.set(new Date(T0.getTime() + 4 * DAY_MS));
        expect((await sub()).periodEndsAt).toEqual(missed);
        const inv = await checkout('BASIC');
        expect((await sub()).status).toBe('GRACE');
        expect(inv.amountKes).toBe(10_000);
      });
    });

    it('a quote stores the price row it used', async () => {
      const inv = await checkout('BASIC');
      const baseline = await ctx.owner.planPrice.findFirstOrThrow({ where: { planId: 'BASIC', effectiveFrom: new Date(0) } });
      expect(inv.effect).toMatchObject({ priceId: baseline.id });
    });
  });

  it('every billing write is MANAGEMENT only: 403 for the other roles', async () => {
    const writes: [string, object][] = [
      ['/billing/checkout', { planId: 'BASIC', interval: 'MONTHLY' }],
      ['/billing/upgrade', { planId: 'PROFESSIONAL' }],
      ['/billing/extra-seats', { projectId: '00000000-0000-4000-8000-000000000000', qty: 1 }],
      ['/billing/extra-projects', { qty: 1 }],
      ['/billing/plan', { planId: 'PROFESSIONAL' }],
      ['/billing/cancel', { confirm: true }],
      ['/billing/cancel/undo', {}],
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

  // M11 Task 4 (Ruling M11-a): the founder never verifies the signup email here, so the fixture trial is the 3-day one.
  it('trial length sanity: the fixture trial ends 3 days after T0 (unverified signup)', () => {
    expect(trialEndsAt.getTime()).toBe(T0.getTime() + UNVERIFIED_TRIAL_DAYS * DAY_MS);
  });
});
