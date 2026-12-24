import { createHmac, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import { addInterval, DAY_MS, dayInZone, invoiceSchema, jobRunResultSchema, Role } from '@raseed/shared';
import { PrismaClient, type SubscriptionStatus } from '@prisma/client';
import { BillingNoticesService } from '../src/billing/billing-notices.service';
import { BillingService } from '../src/billing/billing.service';
import { PlanPricesService } from '../src/billing/plan-prices.service';
import { PaymentProviderRegistry } from '../src/billing/providers/provider.registry';
import { resetEnvCache } from '../src/config/env';
import { EmailRegistry } from '../src/email/email.registry';
import { EmailSendError, type EmailMessage } from '../src/email/email-provider';
import { FakeEmailProvider } from '../src/email/fake.provider';
import { cardFailedEmail, cardRenewalEmail, graceDayEmail, maintenanceEmail, readOnlyEmail, renewalDueEmail, trialEndingEmail } from '../src/email/templates';
import { PrismaService } from '../src/prisma/prisma.service';
import { systemTenantContext } from '../src/tenancy/tenant-context';
import { createTestApp, resetDb, type TestApp } from './helpers/app';

const TOKEN = `jobs-${'s'.repeat(40)}`;
/** 11:00 in Nairobi (UTC+3), the companies' zone: the company-zone day is 2027-03-01 until 21:00 UTC. */
const T0 = new Date('2027-03-01T08:00:00.000Z');
const HOUR_MS = 3_600_000;
/** Every company here existed before every price row the tests write, so a rise needs its 30-day notice (A4). */
const BORN = new Date(T0.getTime() - 120 * DAY_MS);
const at = (ms: number) => new Date(T0.getTime() + ms);

interface Person {
  locale: 'en' | 'ar';
  email: string | null;
  role?: 'MANAGEMENT' | 'STOREKEEPER';
  active?: boolean;
}

/**
 * M15 Task 9 (O4, O6, C20, A1, A4, P-a, P-c, P-g, D-125): the billing sweep (`POST /jobs/billing-sweep`) and the
 * receipt. Every email goes to each active MANAGEMENT user with an email, in their own language, reserved in the
 * `billing_notices` sent-log before it is sent; at most one capped reminder per company per company-zone day.
 */
describe('billing emails: POST /jobs/billing-sweep and the receipt (D-125)', () => {
  let ctx: TestApp;
  let fake: FakeEmailProvider;
  const saved = { token: process.env.JOBS_TOKEN, skip: process.env.JOBS_SKIP_COMPANY_IDS };
  const http = () => request(ctx.app.getHttpServer());
  const setEnv = (skip?: string) => {
    process.env.JOBS_TOKEN = TOKEN;
    if (skip === undefined) delete process.env.JOBS_SKIP_COMPANY_IDS;
    else process.env.JOBS_SKIP_COMPANY_IDS = skip;
    resetEnvCache();
  };
  /** One full run of the sweep (every page). */
  const sweep = async () => {
    let cursor: string | null = null;
    let calls = 0;
    do {
      const res = await http()
        .post('/jobs/billing-sweep')
        .set('authorization', `Bearer ${TOKEN}`)
        .send(cursor === null ? {} : { cursor })
        .expect(200);
      const body = jobRunResultSchema.parse(res.body);
      expect(body.findings).toBe(0);
      cursor = body.nextCursor;
      calls += 1;
    } while (cursor !== null && calls < 10);
  };
  const sent = () => fake.sent.map((m) => ({ to: m.to, subject: m.subject }));
  const notices = (companyId: string) => ctx.owner.billingNotice.findMany({ where: { companyId }, orderBy: { reservedAt: 'asc' } });

  /** A company in the Nairobi zone with a subscription and the given people (email addresses unique per slug). */
  const company = async (
    slug: string,
    sub: { status: SubscriptionStatus; trialEndsAt?: Date; periodEndsAt?: Date; graceEndsAt?: Date; cancelsAt?: Date; interval?: 'MONTHLY' | 'ANNUAL' },
    people: Person[],
  ) => {
    const c = await ctx.owner.company.create({ data: { name: `Company ${slug}`, defaultLocale: 'en', createdAt: BORN } });
    await ctx.owner.subscription.create({
      data: {
        companyId: c.id,
        planId: 'BASIC',
        interval: sub.interval ?? 'MONTHLY',
        status: sub.status,
        trialEndsAt: sub.trialEndsAt ?? null,
        periodEndsAt: sub.periodEndsAt ?? null,
        graceEndsAt: sub.graceEndsAt ?? null,
        cancelsAt: sub.cancelsAt ?? null,
      },
    });
    for (const [i, p] of people.entries()) {
      await ctx.owner.user.create({
        data: {
          companyId: c.id,
          role: p.role ?? 'MANAGEMENT',
          name: `${slug} ${i}`,
          email: p.email,
          locale: p.locale,
          active: p.active ?? true,
          passwordHash: 'not-a-real-hash',
        },
      });
    }
    return c.id;
  };
  /** A BASIC price row written after the companies were created (the CLI's shape). */
  const addPrice = (effectiveFrom: Date, monthly: number, over: { extraSeatPriceKes?: number } = {}) =>
    ctx.owner.planPrice.create({
      data: {
        planId: 'BASIC',
        effectiveFrom,
        monthlyPriceKes: monthly,
        annualPriceKes: monthly * 10,
        extraSeatPriceKes: 2_000,
        extraProjectPriceKes: 5_000,
        monthlyPriceUsd: 90,
        annualPriceUsd: 900,
        extraSeatPriceUsd: 15,
        extraProjectPriceUsd: 40,
        createdAt: new Date(BORN.getTime() + DAY_MS),
        createdBy: 'cli:ops@sweep.test',
        ...over,
      },
    });
  const priceAt = (companyId: string, when: Date) =>
    ctx.app
      .get(PrismaService)
      .runInTenant(systemTenantContext(companyId), () => ctx.app.get(PlanPricesService).priceAt('BASIC', 'MONTHLY', when))
      .then((p) => p.monthlyPriceKes);

  beforeAll(async () => {
    ctx = await createTestApp();
    const provider = ctx.app.get(EmailRegistry).provider();
    if (!(provider instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
    fake = provider;
  });
  afterAll(async () => {
    if (saved.token === undefined) delete process.env.JOBS_TOKEN;
    else process.env.JOBS_TOKEN = saved.token;
    if (saved.skip === undefined) delete process.env.JOBS_SKIP_COMPANY_IDS;
    else process.env.JOBS_SKIP_COMPANY_IDS = saved.skip;
    resetEnvCache();
    await ctx.close();
  });
  beforeEach(async () => {
    jest.restoreAllMocks();
    await resetDb(ctx);
    setEnv();
    ctx.clock.set(T0);
    fake.sent.length = 0;
  });

  it('Review Focus 5: two MANAGEMENT users (ar, en) and one without email, trial ending the day a price notice goes out', async () => {
    const trialEndsAt = at(36 * HOUR_MS);
    const id = await company('rf5', { status: 'TRIALING', trialEndsAt }, [
      { locale: 'ar', email: 'ar@rf5.test' },
      { locale: 'en', email: 'en@rf5.test' },
      { locale: 'en', email: null },
      // Controls: not MANAGEMENT, and not active.
      { locale: 'en', email: 'storekeeper@rf5.test', role: 'STOREKEEPER' },
      { locale: 'en', email: 'gone@rf5.test', active: false },
    ]);
    const rise = await addPrice(at(40 * DAY_MS), 12_000);

    await sweep();
    const endsOn = dayInZone(trialEndsAt, 'Africa/Nairobi');
    const reachesOn = dayInZone(at(40 * DAY_MS), 'Africa/Nairobi');
    expect(sent()).toHaveLength(4);
    expect(sent()).toEqual(
      expect.arrayContaining([
        { to: 'ar@rf5.test', subject: trialEndingEmail('ar', { endsOn }).subject },
        { to: 'en@rf5.test', subject: trialEndingEmail('en', { endsOn }).subject },
        { to: 'ar@rf5.test', subject: 'تغيير في سعر اشتراكك في رصيد ستوك' },
        { to: 'en@rf5.test', subject: 'A change to your Raseed Stock price' },
      ]),
    );
    const enNotice = fake.sent.find((m) => m.to === 'en@rf5.test' && m.subject.includes('price'))!;
    expect(enNotice.text).toContain('KES 10,000');
    expect(enNotice.text).toContain('KES 12,000');
    expect(enNotice.text).toContain(reachesOn);
    expect(fake.sent.find((m) => m.to === 'ar@rf5.test' && m.text.includes('شلن'))!.text).toContain('12,000 شلن كيني');

    expect(await notices(id)).toHaveLength(2);
    expect(await notices(id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'TRIAL_ENDING', key: trialEndsAt.toISOString(), capDay: new Date('2027-03-01'), sentAt: T0, recipients: 2 }),
        expect.objectContaining({ kind: 'PRICE_CHANGE', key: rise.id, planPriceId: rise.id, capDay: null, sentAt: T0, recipients: 2 }),
      ]),
    );

    // A second run, the same instant and six hours later, sends nothing.
    fake.sent.length = 0;
    await sweep();
    ctx.clock.advance(6 * HOUR_MS);
    await sweep();
    expect(sent()).toEqual([]);
    expect(await notices(id)).toHaveLength(2);
  });

  describe('one email per kind, once, in the user language', () => {
    const cases: { kind: string; sub: Parameters<typeof company>[1]; subject: (locale: 'en' | 'ar') => string }[] = [
      { kind: 'TRIAL_ENDING', sub: { status: 'TRIALING', trialEndsAt: at(2 * DAY_MS) }, subject: (l) => trialEndingEmail(l, { endsOn: '' }).subject },
      { kind: 'RENEWAL_DUE_7', sub: { status: 'ACTIVE', periodEndsAt: at(7 * DAY_MS) }, subject: (l) => renewalDueEmail(l, 7, { endsOn: '' }).subject },
      { kind: 'RENEWAL_DUE_1', sub: { status: 'ACTIVE', periodEndsAt: at(DAY_MS) }, subject: (l) => renewalDueEmail(l, 1, { endsOn: '' }).subject },
      // Stored ACTIVE past its period end: the sweep's current() writes GRACE through, then the grace email goes.
      { kind: 'GRACE_DAY', sub: { status: 'ACTIVE', periodEndsAt: at(-DAY_MS) }, subject: (l) => graceDayEmail(l, { readOnlyOn: '' }).subject },
      // Grace ended a day ago (period end 6 days ago, 5 days of grace).
      { kind: 'READ_ONLY', sub: { status: 'ACTIVE', periodEndsAt: at(-6 * DAY_MS) }, subject: (l) => readOnlyEmail(l).subject },
      // A trial that ran out a day ago: read-only with no grace end, keyed by the trial end.
      { kind: 'READ_ONLY', sub: { status: 'TRIALING', trialEndsAt: at(-DAY_MS) }, subject: (l) => readOnlyEmail(l).subject },
    ];
    for (const c of cases) {
      it(`${c.kind} (${c.sub.status})`, async () => {
        const id = await company('kind', c.sub, [
          { locale: 'ar', email: 'ar@kind.test' },
          { locale: 'en', email: 'en@kind.test' },
        ]);
        await sweep();
        expect(sent()).toEqual(
          expect.arrayContaining([
            { to: 'ar@kind.test', subject: c.subject('ar') },
            { to: 'en@kind.test', subject: c.subject('en') },
          ]),
        );
        expect(sent()).toHaveLength(2);
        expect(await notices(id)).toEqual([expect.objectContaining({ kind: c.kind, capDay: new Date('2027-03-01'), sentAt: T0, recipients: 2 })]);
        if (c.kind === 'GRACE_DAY' || c.kind === 'READ_ONLY') {
          expect((await ctx.owner.subscription.findFirstOrThrow({ where: { companyId: id } })).status).toBe(c.kind === 'GRACE_DAY' ? 'GRACE' : 'READ_ONLY');
        }
        fake.sent.length = 0;
        await sweep();
        expect(sent()).toEqual([]);
      });
    }

    it('no reminder outside the windows (trial 2 d + 1 ms, renewal 7 d + 1 ms, read-only 3 d ago) and none when cancelled', async () => {
      await company('a', { status: 'TRIALING', trialEndsAt: at(2 * DAY_MS + 1) }, [{ locale: 'en', email: 'a@none.test' }]);
      await company('b', { status: 'ACTIVE', periodEndsAt: at(7 * DAY_MS + 1) }, [{ locale: 'en', email: 'b@none.test' }]);
      await company('c', { status: 'READ_ONLY', graceEndsAt: at(-3 * DAY_MS) }, [{ locale: 'en', email: 'c@none.test' }]);
      await company('d', { status: 'CANCELLED', periodEndsAt: at(DAY_MS) }, [{ locale: 'en', email: 'd@none.test' }]);
      await sweep();
      expect(sent()).toEqual([]);
      expect(await ctx.owner.billingNotice.count()).toBe(0);
    });
  });

  describe('M17-q: a scheduled cancel', () => {
    it('gets no renewal reminder at 7 or 1 days; the same company without the schedule does (positive control)', async () => {
      const seven = await company('s7', { status: 'ACTIVE', periodEndsAt: at(7 * DAY_MS), cancelsAt: at(7 * DAY_MS) }, [{ locale: 'en', email: 'm@s7.test' }]);
      const one = await company('s1', { status: 'ACTIVE', periodEndsAt: at(DAY_MS), cancelsAt: at(DAY_MS) }, [{ locale: 'en', email: 'm@s1.test' }]);
      await sweep();
      expect(sent()).toEqual([]);
      expect(await ctx.owner.billingNotice.count()).toBe(0);
      await ctx.owner.subscription.updateMany({ where: { companyId: { in: [seven, one] } }, data: { cancelsAt: null } });
      ctx.clock.set(at(HOUR_MS));
      await sweep();
      expect(sent().map((m) => m.to).sort()).toEqual(['m@s1.test', 'm@s7.test']);
    });

    it('a renewal reminder reserved before the cancel is not sent after it', async () => {
      const id = await company('late', { status: 'ACTIVE', periodEndsAt: at(DAY_MS) }, [{ locale: 'en', email: 'm@late.test' }]);
      const failing = jest.spyOn(fake, 'send').mockRejectedValue(new Error('provider down'));
      await sweep();
      failing.mockRestore();
      const [reserved] = await notices(id);
      expect(reserved).toMatchObject({ kind: 'RENEWAL_DUE_1', sentAt: null });
      await ctx.owner.subscription.update({ where: { companyId: id }, data: { cancelsAt: at(DAY_MS), cancelledAt: T0 } });
      await ctx.app.get(BillingNoticesService).deliver(id, [reserved!.id]);
      expect(sent()).toEqual([]);
    });

    describe('M18 (audit-carry B1; owner ruling 2026-12-17, D-166): a scheduled cancel still gets the price notice, without the renewal date', () => {
      /** The routes' service calls, as the company's manager makes them (POST /billing/cancel, /billing/checkout, pay). */
      const asManager = async <T>(companyId: string, fn: () => Promise<T>) => {
        const manager = await ctx.owner.user.findFirstOrThrow({ where: { companyId, role: 'MANAGEMENT' } });
        return ctx.app.get(PrismaService).runInTenant({ companyId, userId: manager.id, role: Role.MANAGEMENT, homeProjectId: null }, fn);
      };
      const billing = () => ctx.app.get(BillingService);
      /** Effective 30 days and 30 minutes from T0: a notice sent at T0 lets it reach the company on its own date. */
      const RISE_FROM = at(30 * DAY_MS + 30 * 60_000);
      const RENEW_LINE = 'Your subscription is set to end; if you renew, the new price applies.';

      it('the notice goes out while scheduled, with the renewal line and no expected date; a renewal paid during the cancel for a period after the 30 days pays the new price', async () => {
        // The paid period ends after the rise's date, so the renewal's period starts where the new price applies.
        const id = await company('sched', { status: 'ACTIVE', periodEndsAt: at(35 * DAY_MS) }, [{ locale: 'en', email: 'm@sched.test' }]);
        await asManager(id, () => billing().cancel());
        expect(await ctx.owner.subscription.findFirstOrThrow({ where: { companyId: id } })).toMatchObject({ cancelsAt: at(35 * DAY_MS) });
        const rise = await addPrice(RISE_FROM, 12_000);
        await sweep();
        const [mail, ...more] = fake.sent;
        expect(more).toEqual([]);
        expect(mail).toMatchObject({ to: 'm@sched.test', subject: 'A change to your Raseed Stock price' });
        expect(mail!.text).toContain(RENEW_LINE);
        expect(mail!.text).not.toContain('expected to be');
        expect(await notices(id)).toEqual([expect.objectContaining({ kind: 'PRICE_CHANGE', planPriceId: rise.id, sentAt: T0, recipients: 1 })]);
        expect(await priceAt(id, RISE_FROM)).toBe(12_000);

        // The customer renews instead of leaving: the new period starts at 35 days, past the rise, at the new price.
        ctx.clock.set(at(HOUR_MS));
        const inv = await asManager(id, () => billing().checkout({ planId: 'BASIC', interval: 'MONTHLY' }));
        expect(inv.amountKes).toBe(12_000);
        const paid = await asManager(id, () => billing().applyPayment(inv.id, { amountKes: inv.amountKes, method: 'BANK_TRANSFER', paidAt: at(HOUR_MS) }));
        expect(paid.outcome).toBe('APPLIED');
        expect(await ctx.owner.subscription.findFirstOrThrow({ where: { companyId: id } })).toMatchObject({ cancelsAt: null, cancelledAt: null, periodEndsAt: addInterval(at(35 * DAY_MS), 'MONTHLY') });
      });

      it('a notice reserved before the cancel and not yet sent is retried while scheduled, and the retry drops the date (positive control: the unscheduled copy names it)', async () => {
        const id = await company('retrysched', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [{ locale: 'en', email: 'm@retrysched.test' }]);
        const plain = await company('plain', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [{ locale: 'en', email: 'm@plain.test' }]);
        const rise = await addPrice(RISE_FROM, 12_000);
        const failing = jest.spyOn(fake, 'send').mockRejectedValue(new Error('provider down'));
        await sweep();
        failing.mockRestore();
        expect(await notices(id)).toEqual([expect.objectContaining({ kind: 'PRICE_CHANGE', planPriceId: rise.id, sentAt: null })]);
        await asManager(id, () => billing().cancel());
        ctx.clock.set(at(2 * HOUR_MS));
        await sweep();
        const to = (addr: string) => fake.sent.find((m) => m.to === addr)!;
        expect(to('m@retrysched.test').text).toContain(RENEW_LINE);
        expect(to('m@retrysched.test').text).not.toContain('expected to be');
        expect(to('m@plain.test').text).toContain("For you, that's expected to be ");
        expect(to('m@plain.test').text).not.toContain(RENEW_LINE);
        expect(await notices(id)).toEqual([expect.objectContaining({ kind: 'PRICE_CHANGE', sentAt: at(2 * HOUR_MS), recipients: 1 })]);
        expect(await notices(plain)).toEqual([expect.objectContaining({ kind: 'PRICE_CHANGE', sentAt: at(2 * HOUR_MS), recipients: 1 })]);
        // The rise reaches the company 30 days after this send, as for any company.
        expect(await priceAt(id, at(30 * DAY_MS + 2 * HOUR_MS - 1))).toBe(10_000);
        expect(await priceAt(id, at(30 * DAY_MS + 2 * HOUR_MS))).toBe(12_000);
      });
    });

    it('after cancelsAt the company is CANCELLED: no grace-day or read-only email, ever', async () => {
      // Stored ACTIVE (never opened): period and schedule ended 1 day ago, and 6 days ago (past where grace would end).
      const a = await company('g', { status: 'ACTIVE', periodEndsAt: at(-DAY_MS), cancelsAt: at(-DAY_MS) }, [{ locale: 'en', email: 'm@g.test' }]);
      const b = await company('r', { status: 'ACTIVE', periodEndsAt: at(-6 * DAY_MS), cancelsAt: at(-6 * DAY_MS) }, [{ locale: 'en', email: 'm@r.test' }]);
      await sweep();
      ctx.clock.set(at(DAY_MS));
      await sweep();
      expect(sent()).toEqual([]);
      expect(await ctx.owner.billingNotice.count()).toBe(0);
      for (const id of [a, b]) expect((await ctx.owner.subscription.findFirstOrThrow({ where: { companyId: id } })).status).toBe('CANCELLED');
    });
  });

  describe('M31 (D-202): a company whose card Paddle charges', () => {
    const paddle = (companyId: string, cancelsAt: Date | null = null, status = 'active') =>
      ctx.owner.providerSubscription.create({
        data: { companyId, provider: 'paddle', subscriptionId: `sub_${companyId}`, customerId: 'ctm_1', status, items: [], cancelsAt, lastEventAt: T0 },
      });

    it('is told once, at 7 days, that the card will be charged; never the day before, in grace, or about a KES price', async () => {
      const week = at(6 * DAY_MS);
      await paddle(await company('week', { status: 'ACTIVE', periodEndsAt: week }, [{ locale: 'en', email: 'week@paddle.test' }]));
      await paddle(await company('day', { status: 'ACTIVE', periodEndsAt: at(HOUR_MS) }, [{ locale: 'en', email: 'day@paddle.test' }]));
      await paddle(await company('grace', { status: 'ACTIVE', periodEndsAt: at(-HOUR_MS) }, [{ locale: 'en', email: 'grace@paddle.test' }]));
      await paddle(await company('leaving', { status: 'ACTIVE', periodEndsAt: week }, [{ locale: 'en', email: 'leaving@paddle.test' }]), week);
      await addPrice(at(40 * DAY_MS), 99_000);
      await sweep();
      expect(sent()).toEqual([{ to: 'week@paddle.test', subject: cardRenewalEmail('en', { renewsOn: dayInZone(week, 'Africa/Nairobi') }).subject }]);
      expect(fake.sent[0]!.text).toContain('will charge your saved card');
    });

    it('D-208: a failed charge is mailed once per grace period, in each manager\'s language; a lost send is retried', async () => {
      const id = await company('failed', { status: 'ACTIVE', periodEndsAt: at(-HOUR_MS) }, [
        { locale: 'en', email: 'en@failed.test' },
        { locale: 'ar', email: 'ar@failed.test' },
      ]);
      await paddle(id, null, 'past_due');
      const failing = jest.spyOn(fake, 'send').mockRejectedValue(new Error('provider down'));
      await sweep();
      failing.mockRestore();
      expect(await notices(id)).toEqual([expect.objectContaining({ kind: 'GRACE_DAY', sentAt: null })]);
      ctx.clock.set(at(2 * HOUR_MS));
      await sweep();
      const readOnlyOn = dayInZone(at(-HOUR_MS + 5 * DAY_MS), 'Africa/Nairobi');
      expect(sent()).toHaveLength(2);
      expect(sent()).toEqual(
        expect.arrayContaining([
          { to: 'en@failed.test', subject: cardFailedEmail('en', { readOnlyOn }).subject },
          { to: 'ar@failed.test', subject: cardFailedEmail('ar', { readOnlyOn }).subject },
        ]),
      );
      expect(fake.sent.every((m) => m.text.includes(readOnlyOn))).toBe(true);
      // Not again on the next days of the same grace period.
      ctx.clock.set(at(DAY_MS));
      await sweep();
      ctx.clock.set(at(2 * DAY_MS));
      await sweep();
      expect(sent()).toHaveLength(2);
      expect(await notices(id)).toHaveLength(1);
    });

    it('D-208: a lost failed-card email is not sent once the card was charged after all', async () => {
      const id = await company('paid', { status: 'ACTIVE', periodEndsAt: at(-HOUR_MS) }, [{ locale: 'en', email: 'm@paid.test' }]);
      await paddle(id, null, 'past_due');
      const failing = jest.spyOn(fake, 'send').mockRejectedValue(new Error('provider down'));
      await sweep();
      failing.mockRestore();
      await ctx.owner.providerSubscription.updateMany({ where: { companyId: id }, data: { status: 'active' } });
      await ctx.owner.subscription.updateMany({ where: { companyId: id }, data: { status: 'ACTIVE', periodEndsAt: at(30 * DAY_MS), graceEndsAt: null } });
      ctx.clock.set(at(2 * HOUR_MS));
      await sweep();
      expect(sent()).toEqual([]);
    });
  });

  it('a second run the same day sends nothing; grace sends again the next company-zone day', async () => {
    const id = await company('grace', { status: 'GRACE', periodEndsAt: at(-HOUR_MS) }, [{ locale: 'en', email: 'm@grace.test' }]);
    await sweep();
    expect(sent()).toHaveLength(1);
    // 20:59 in Nairobi: still 2027-03-01.
    ctx.clock.set(new Date('2027-03-01T17:59:00.000Z'));
    await sweep();
    expect(sent()).toHaveLength(1);
    // 00:01 the next Nairobi day (21:01 UTC the same UTC day): grace's daily email.
    ctx.clock.set(new Date('2027-03-01T21:01:00.000Z'));
    await sweep();
    expect(sent()).toHaveLength(2);
    expect((await notices(id)).map((n) => n.key)).toEqual(['2027-03-01', '2027-03-02']);
  });

  it('two concurrent runs send each email once', async () => {
    const id = await company('race', { status: 'ACTIVE', periodEndsAt: at(12 * HOUR_MS) }, [{ locale: 'en', email: 'm@race.test' }]);
    await addPrice(at(40 * DAY_MS), 12_000);
    // The first send waits until a second send starts or 1 s passes, so a run that sends what another run reserved
    // would send while the first is still in flight (sentAt still null).
    const send = fake.send.bind(fake);
    let waiting: (() => void) | null = null;
    jest.spyOn(fake, 'send').mockImplementation(async (msg: EmailMessage) => {
      if (waiting) {
        waiting();
        waiting = null;
      } else if (fake.sent.length === 0) {
        await new Promise<void>((resolve) => {
          waiting = resolve;
          setTimeout(resolve, 1_000);
        });
      }
      return send(msg);
    });
    await Promise.all([sweep(), sweep()]);
    expect(sent().map((m) => m.subject).sort()).toEqual(['A change to your Raseed Stock price', 'Your Raseed Stock subscription renews tomorrow']);
    expect((await notices(id)).map((n) => [n.kind, n.recipients])).toEqual(
      expect.arrayContaining([
        ['RENEWAL_DUE_1', 1],
        ['PRICE_CHANGE', 1],
      ]),
    );
  });

  it('the cap: grace day and renewal due the same day send one; read-only waits for the next day', async () => {
    // The period ends at 18:00 Nairobi: renewal due at 11:00, grace from 18:00, both on 2027-03-01.
    const id = await company('cap', { status: 'ACTIVE', periodEndsAt: at(7 * HOUR_MS) }, [{ locale: 'en', email: 'm@cap.test' }]);
    await sweep();
    expect(sent().map((m) => m.subject)).toEqual(['Your Raseed Stock subscription renews tomorrow']);
    ctx.clock.set(at(8 * HOUR_MS));
    await sweep();
    expect(sent()).toHaveLength(1);
    expect((await ctx.owner.subscription.findFirstOrThrow({ where: { companyId: id } })).status).toBe('GRACE');
    expect((await notices(id)).map((n) => n.kind)).toEqual(['RENEWAL_DUE_1']);
    // The next day: grace's email.
    ctx.clock.set(at(DAY_MS));
    await sweep();
    expect(sent().map((m) => m.subject)).toEqual(['Your Raseed Stock subscription renews tomorrow', 'Your Raseed Stock subscription has not been renewed']);

    // Grace ends at 18:00 Nairobi on 2027-03-06 (period end + 5 days). That morning's grace email takes the day's cap, so
    // the read-only email goes the next day (inside its 3-day window), once.
    fake.sent.length = 0;
    ctx.clock.set(at(5 * DAY_MS));
    await sweep();
    ctx.clock.set(at(5 * DAY_MS + 8 * HOUR_MS));
    await sweep();
    expect(sent().map((m) => m.subject)).toEqual(['Your Raseed Stock subscription has not been renewed']);
    ctx.clock.set(at(6 * DAY_MS));
    await sweep();
    ctx.clock.set(at(7 * DAY_MS));
    await sweep();
    expect(sent().map((m) => m.subject)).toEqual(['Your Raseed Stock subscription has not been renewed', 'Your Raseed Stock account is now read-only']);
  });

  it('M17c (P2, C2): the price notice gives the price date and the expected renewal, projected from periodEndsAt by the interval', async () => {
    // Monthly, renewing in 20 days: renewals at 20 d, 50 d, ...; the rise takes effect at 40 d, so 50 d is the expected renewal.
    await company('p2', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [
      { locale: 'en', email: 'en@p2.test' },
      { locale: 'ar', email: 'ar@p2.test' },
    ]);
    await addPrice(at(40 * DAY_MS), 12_000);
    await sweep();
    const zone = (d: Date) => dayInZone(d, 'Africa/Nairobi');
    const priceDate = zone(at(40 * DAY_MS));
    const renewal = zone(addInterval(at(20 * DAY_MS), 'MONTHLY'));
    expect(priceDate).not.toBe(renewal);
    const notice = (to: string) => fake.sent.find((m) => m.to === to && (m.subject.includes('price') || m.subject.includes('سعر')))!;
    expect(notice('en@p2.test').text).toContain(
      `The new price applies from your first renewal on or after ${priceDate}. For you, that's expected to be ${renewal}. The app will always show your exact date.`,
    );
    expect(notice('ar@p2.test').text).toContain(`يسري السعر الجديد من أول تجديد لاشتراكك في ${priceDate} أو بعده. ومن المتوقع أن يكون ذلك بالنسبة لك في ${renewal}.`);
  });

  it('a price notice is sent beside a capped reminder (exempt from the cap)', async () => {
    const id = await company('beside', { status: 'GRACE', periodEndsAt: at(-HOUR_MS) }, [{ locale: 'ar', email: 'm@beside.test' }]);
    const rise = await addPrice(at(40 * DAY_MS), 12_000);
    await sweep();
    expect(sent().map((m) => m.subject).sort()).toEqual([graceDayEmail('ar', { readOnlyOn: '' }).subject, 'تغيير في سعر اشتراكك في رصيد ستوك'].sort());
    expect((await notices(id)).find((n) => n.kind === 'PRICE_CHANGE')).toMatchObject({ planPriceId: rise.id, capDay: null, recipients: 1 });
  });

  it('a failed price-notice send is retried and the rise slides to 30 days after the retry', async () => {
    const id = await company('retry', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [{ locale: 'en', email: 'm@retry.test' }]);
    // Effective 30 days and 30 minutes from now: a notice sent now would just make it.
    const RISE_FROM = at(30 * DAY_MS + 30 * 60_000);
    const rise = await addPrice(RISE_FROM, 12_000);
    const failing = jest.spyOn(fake, 'send').mockRejectedValue(new Error('provider down'));
    await sweep();
    expect(failing).toHaveBeenCalledTimes(1);
    expect(await notices(id)).toEqual([expect.objectContaining({ kind: 'PRICE_CHANGE', key: rise.id, sentAt: null, recipients: null })]);
    // Unsent: the rise never reaches the company.
    expect(await priceAt(id, at(60 * DAY_MS))).toBe(10_000);

    failing.mockRestore();
    // Not retried before an hour has passed since the reservation.
    ctx.clock.set(at(59 * 60_000));
    await sweep();
    expect(sent()).toEqual([]);
    ctx.clock.set(at(HOUR_MS));
    await sweep();
    expect(sent().map((m) => m.subject)).toEqual(['A change to your Raseed Stock price']);
    expect(await notices(id)).toEqual([expect.objectContaining({ kind: 'PRICE_CHANGE', sentAt: at(HOUR_MS), recipients: 1 })]);
    // The rise slid: not at its own date, only 30 days after the retry sent it.
    expect(await priceAt(id, RISE_FROM)).toBe(10_000);
    expect(await priceAt(id, at(30 * DAY_MS + HOUR_MS - 1))).toBe(10_000);
    expect(await priceAt(id, at(30 * DAY_MS + HOUR_MS))).toBe(12_000);
    // And it goes once.
    await sweep();
    expect(sent()).toHaveLength(1);
  });

  it('a failed capped reminder is not retried (at most once)', async () => {
    const id = await company('once', { status: 'ACTIVE', periodEndsAt: at(5 * DAY_MS) }, [{ locale: 'en', email: 'm@once.test' }]);
    const failing = jest.spyOn(fake, 'send').mockRejectedValue(new Error('provider down'));
    await sweep();
    failing.mockRestore();
    ctx.clock.set(at(2 * HOUR_MS));
    await sweep();
    ctx.clock.set(at(DAY_MS));
    await sweep();
    expect(sent()).toEqual([]);
    expect(await notices(id)).toEqual([expect.objectContaining({ kind: 'RENEWAL_DUE_7', sentAt: null })]);
  });

  it('P-g: with no MANAGEMENT email the price notice counts as sent with 0 recipients, and the rise applies 30 days later', async () => {
    const id = await company('nobody', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [
      { locale: 'en', email: null },
      { locale: 'en', email: 'sk@nobody.test', role: 'STOREKEEPER' },
    ]);
    const rise = await addPrice(at(10 * DAY_MS), 12_000);
    await sweep();
    expect(sent()).toEqual([]);
    expect((await notices(id)).find((n) => n.kind === 'PRICE_CHANGE')).toMatchObject({ planPriceId: rise.id, sentAt: T0, recipients: 0 });
    expect(await priceAt(id, at(30 * DAY_MS - 1))).toBe(10_000);
    expect(await priceAt(id, at(30 * DAY_MS))).toBe(12_000);
  });

  it('FR-I2: no email provider configured: a capped reminder counts as sent with 0 recipients, but a price notice stays unsent and the rise slides until it is really sent', async () => {
    const id = await company('noprov', { status: 'ACTIVE', periodEndsAt: at(5 * DAY_MS) }, [{ locale: 'en', email: 'm@noprov.test' }]);
    // No MANAGEMENT email either: with no provider, P-g is not decided yet, so it stays unsent too.
    const nobody = await company('noprov-nobody', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [{ locale: 'en', email: null }]);
    const rise = await addPrice(at(10 * DAY_MS), 12_000);
    const none = jest.spyOn(ctx.app.get(EmailRegistry), 'provider').mockReturnValue(null);
    await sweep();
    const reminder = (await notices(id)).find((n) => n.kind === 'RENEWAL_DUE_7');
    expect(reminder).toMatchObject({ sentAt: T0, recipients: 0 });
    expect((await notices(id)).find((n) => n.kind === 'PRICE_CHANGE')).toMatchObject({ planPriceId: rise.id, sentAt: null, recipients: null });
    expect((await notices(nobody)).find((n) => n.kind === 'PRICE_CHANGE')).toMatchObject({ sentAt: null, recipients: null });
    expect(await priceAt(id, at(90 * DAY_MS))).toBe(10_000);
    // Still none at the retry: still unsent.
    ctx.clock.set(at(HOUR_MS));
    await sweep();
    expect((await notices(id)).find((n) => n.kind === 'PRICE_CHANGE')).toMatchObject({ sentAt: null });

    none.mockRestore();
    ctx.clock.set(at(2 * HOUR_MS));
    await sweep();
    expect(sent()).toEqual([{ to: 'm@noprov.test', subject: 'A change to your Raseed Stock price' }]);
    expect((await notices(id)).find((n) => n.kind === 'PRICE_CHANGE')).toMatchObject({ sentAt: at(2 * HOUR_MS), recipients: 1 });
    // P-g once a provider exists: no MANAGEMENT email counts as sent with 0 recipients.
    expect((await notices(nobody)).find((n) => n.kind === 'PRICE_CHANGE')).toMatchObject({ sentAt: at(2 * HOUR_MS), recipients: 0 });
    expect(await priceAt(id, at(30 * DAY_MS + 2 * HOUR_MS - 1))).toBe(10_000);
    expect(await priceAt(id, at(30 * DAY_MS + 2 * HOUR_MS))).toBe(12_000);
    // The capped reminder was not sent again.
    expect(sent()).toHaveLength(1);
  });

  // Re-review N1: the notice exemption is keyed on the later of effectiveFrom and the trigger-stamped createdAt, so a
  // rise back-dated by a raw platform-role insert (no constraint refuses a past effectiveFrom) neither prices anyone at
  // once nor skips anyone's notice. The trigger stamps createdAt with the database's real now(), not the test clock.
  it('N1: a rise inserted raw by the platform role with effectiveFrom in 2001 is noticed to every existing company and charged to none at once', async () => {
    const platform = new PrismaClient({ datasourceUrl: process.env.TEST_PLATFORM_DATABASE_URL as string });
    try {
      const a = await company('n1a', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [{ locale: 'en', email: 'a@n1.test' }]);
      const b = await company('n1b', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [{ locale: 'ar', email: 'b@n1.test' }]);
      await platform.$executeRawUnsafe(
        `INSERT INTO plan_prices (id, "planId", "effectiveFrom", "monthlyPriceKes", "annualPriceKes", "extraSeatPriceKes",
           "extraProjectPriceKes", "monthlyPriceUsd", "annualPriceUsd", "extraSeatPriceUsd", "extraProjectPriceUsd", "createdBy", "createdAt")
         VALUES (gen_random_uuid(), 'BASIC', '2001-01-01T00:00:00Z', 12000, 120000, 2000, 5000, 90, 900, 15, 40, 'cli:stolen@n1.test', '2000-01-01T00:00:00Z')`,
      );
      const back = await ctx.owner.planPrice.findFirstOrThrow({ where: { effectiveFrom: new Date('2001-01-01T00:00:00Z') } });
      expect(back.createdAt.getTime()).toBeGreaterThan(Date.now() - 60_000); // the trigger's now(), not the supplied 2000
      // A company created at the insert signed up on the new price: the control.
      const c = await company('n1c', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [{ locale: 'en', email: 'c@n1.test' }]);
      await ctx.owner.company.update({ where: { id: c }, data: { createdAt: back.createdAt } });

      // No existing company pays the new price at once.
      for (const id of [a, b]) expect(await priceAt(id, T0)).toBe(10_000);
      expect(await priceAt(c, T0)).toBe(12_000);

      await sweep();
      for (const id of [a, b]) {
        expect(await notices(id)).toEqual([expect.objectContaining({ kind: 'PRICE_CHANGE', planPriceId: back.id, sentAt: T0, recipients: 1 })]);
        expect(await priceAt(id, at(30 * DAY_MS - 1))).toBe(10_000);
        expect(await priceAt(id, at(30 * DAY_MS))).toBe(12_000);
      }
      expect(await notices(c)).toEqual([]);
      expect(sent().map((m) => m.to).sort()).toEqual(['a@n1.test', 'b@n1.test']);
    } finally {
      await platform.$disconnect();
    }
  });

  describe('FR-M3: one retry on a 429 or 5xx from the email provider', () => {
    const pauses: number[] = [];
    beforeEach(() => {
      pauses.length = 0;
      jest.spyOn(ctx.app.get(BillingNoticesService), 'retryPause').mockImplementation(async (ms: number) => void pauses.push(ms));
    });

    it('a 429 is retried once after its Retry-After (at most 2 s), and the notice is sent', async () => {
      const id = await company('limited', { status: 'ACTIVE', periodEndsAt: at(5 * DAY_MS) }, [{ locale: 'en', email: 'm@limited.test' }]);
      const send = fake.send.bind(fake);
      const calls = jest.spyOn(fake, 'send').mockRejectedValueOnce(new EmailSendError('resend: send refused (http 429)', 429, 1_000)).mockImplementation(send);
      await sweep();
      expect(calls).toHaveBeenCalledTimes(2);
      expect(pauses).toEqual([1_000]);
      const [notice] = await notices(id);
      expect(notice).toEqual(expect.objectContaining({ kind: 'RENEWAL_DUE_7', sentAt: T0, recipients: 1 }));
      // N3: the retry carries the first attempt's idempotency key, one per notice, recipient and delivery.
      const key = `billing-notice/${notice!.id}/m@limited.test/${T0.toISOString()}`;
      expect(calls.mock.calls.map(([m]) => m.idempotencyKey)).toEqual([key, key]);
    });

    it('a 503 is retried once with the default pause; a long Retry-After is capped at 2 s; a 422 is not retried', async () => {
      await company('flaky', { status: 'ACTIVE', periodEndsAt: at(5 * DAY_MS) }, [
        { locale: 'en', email: 'a@flaky.test' },
        { locale: 'en', email: 'b@flaky.test' },
        { locale: 'en', email: 'c@flaky.test' },
      ]);
      const send = fake.send.bind(fake);
      // Per recipient, the refusals its sends meet in turn (recipients go in user-id order, which is random here).
      const refusals: Record<string, EmailSendError[]> = {
        'a@flaky.test': [new EmailSendError('resend: send refused (http 503)', 503, null)],
        'b@flaky.test': [new EmailSendError('resend: send refused (http 429)', 429, 60_000), new EmailSendError('resend: send refused (http 429)', 429, 60_000)],
        'c@flaky.test': [new EmailSendError('resend: send refused (http 422)', 422, null)],
      };
      const calls = jest.spyOn(fake, 'send').mockImplementation(async (msg: EmailMessage) => {
        const refusal = refusals[msg.to]?.shift();
        if (refusal) throw refusal;
        return send(msg);
      });
      await sweep();
      // a: 503 then sent; b: 429 twice, given up; c: 422, not retried.
      const tally = (to: string) => calls.mock.calls.filter(([m]) => m.to === to).length;
      expect([tally('a@flaky.test'), tally('b@flaky.test'), tally('c@flaky.test')]).toEqual([2, 2, 1]);
      expect([...pauses].sort()).toEqual([1_000, 2_000]);
      expect(sent().map((m) => m.to)).toEqual(['a@flaky.test']);
    });

    it('a capped reminder whose every send failed, retry included, is not stamped as sent (and never retried)', async () => {
      const id = await company('allfail', { status: 'ACTIVE', periodEndsAt: at(5 * DAY_MS) }, [
        { locale: 'en', email: 'a@allfail.test' },
        { locale: 'ar', email: 'b@allfail.test' },
      ]);
      const calls = jest.spyOn(fake, 'send').mockRejectedValue(new EmailSendError('resend: send refused (http 429)', 429, null));
      await sweep();
      expect(calls).toHaveBeenCalledTimes(4);
      expect(await notices(id)).toEqual([expect.objectContaining({ kind: 'RENEWAL_DUE_7', sentAt: null, recipients: null })]);
      calls.mockRestore();
      ctx.clock.set(at(2 * HOUR_MS));
      await sweep();
      expect(sent()).toEqual([]);
    });
  });

  it('the synthetic company id is skipped (P-c)', async () => {
    const skipped = await company('synthetic', { status: 'ACTIVE', periodEndsAt: at(-HOUR_MS) }, [{ locale: 'en', email: 'm@synthetic.test' }]);
    await addPrice(at(40 * DAY_MS), 12_000);
    const other = await company('real', { status: 'ACTIVE', periodEndsAt: at(5 * DAY_MS) }, [{ locale: 'en', email: 'm@real.test' }]);
    setEnv(` ${skipped.toUpperCase()} `);
    await sweep();
    expect(sent().map((m) => m.to).sort()).toEqual(['m@real.test', 'm@real.test']);
    expect(await notices(skipped)).toEqual([]);
    expect(await notices(other)).toHaveLength(2);
    // Never read: its stored status is not even written through.
    expect((await ctx.owner.subscription.findFirstOrThrow({ where: { companyId: skipped } })).status).toBe('ACTIVE');
  });

  describe('fix round 1', () => {
    it('a seat-only rise: the notice lists the seat price and says the plan price stays', async () => {
      await company('seat', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [
        { locale: 'en', email: 'en@seat.test' },
        { locale: 'ar', email: 'ar@seat.test' },
      ]);
      await addPrice(at(40 * DAY_MS), 10_000, { extraSeatPriceKes: 2_500 });
      await sweep();
      const en = fake.sent.find((m) => m.to === 'en@seat.test')!;
      expect(en.text).toContain('Your plan (monthly billing) stays at KES 10,000 a month.');
      expect(en.text).toContain('An extra seat: from KES 2,000 to KES 2,500 a month.');
      expect(en.text).not.toContain('from KES 10,000');
      const ar = fake.sent.find((m) => m.to === 'ar@seat.test')!;
      expect(ar.text).toContain('المقعد الإضافي: من 2,000 شلن كيني إلى 2,500 شلن كيني شهريًا.');
    });

    it('a past unsent 12k superseded by an 11k under 30 days ahead: one notice, for the 11k', async () => {
      const id = await company('superseded', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [{ locale: 'en', email: 'm@superseded.test' }]);
      await addPrice(at(-DAY_MS), 12_000);
      const back = await addPrice(at(20 * DAY_MS), 11_000);
      await sweep();
      expect(sent()).toHaveLength(1);
      expect(fake.sent[0]!.text).toContain('from KES 10,000 to KES 11,000');
      expect((await notices(id)).map((n) => n.key)).toEqual([back.id]);
    });

    it('a failed price notice is not retried after a plan change, a cancellation, or the price row deleted', async () => {
      const failing = jest.spyOn(fake, 'send').mockRejectedValue(new Error('provider down'));
      const moved = await company('moved', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [{ locale: 'en', email: 'm@moved.test' }]);
      const cancelled = await company('cancelled', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [{ locale: 'en', email: 'm@cancelled.test' }]);
      await addPrice(at(40 * DAY_MS), 12_000);
      await sweep();
      failing.mockRestore();
      expect(await ctx.owner.billingNotice.count({ where: { kind: 'PRICE_CHANGE', sentAt: null } })).toBe(2);
      await ctx.owner.subscription.update({ where: { companyId: moved }, data: { planId: 'PROFESSIONAL' } });
      await ctx.owner.subscription.update({ where: { companyId: cancelled }, data: { status: 'CANCELLED', cancelledAt: T0 } });
      ctx.clock.set(at(2 * HOUR_MS));
      await sweep();
      expect(sent()).toEqual([]);

      // The row deleted by owner SQL (P-e runbook): planPriceId goes null; one warning, then never selected again.
      const third = await company('deleted', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [{ locale: 'en', email: 'm@deleted.test' }]);
      const failing2 = jest.spyOn(fake, 'send').mockRejectedValue(new Error('provider down'));
      await sweep();
      failing2.mockRestore();
      const pending = await ctx.owner.billingNotice.findFirstOrThrow({ where: { companyId: third, kind: 'PRICE_CHANGE' } });
      expect(pending.sentAt).toBeNull();
      await ctx.owner.planPrice.delete({ where: { id: pending.planPriceId! } });
      const warn = jest.spyOn(Logger.prototype, 'warn');
      ctx.clock.set(at(4 * HOUR_MS));
      await sweep();
      ctx.clock.set(at(6 * HOUR_MS));
      await sweep();
      expect(sent()).toEqual([]);
      expect(await ctx.owner.billingNotice.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({ planPriceId: null, sentAt: null });
      // Not even built for a retry: excluded before delivery, so no "left unsent" warning repeats run after run.
      expect(warn.mock.calls.filter(([msg]) => String(msg).includes(`notice=${pending.id}`))).toHaveLength(0);
    });

    it('a delivery that rejects is logged, not counted, and the next company still gets its own emails', async () => {
      const a = await company('one', { status: 'ACTIVE', periodEndsAt: at(5 * DAY_MS) }, [
        { locale: 'en', email: 'a1@one.test' },
        { locale: 'ar', email: 'a2@one.test' },
      ]);
      const b = await company('two', { status: 'GRACE', periodEndsAt: at(-HOUR_MS) }, [{ locale: 'ar', email: 'b1@two.test' }]);
      const [first, second] = [a, b].sort() as [string, string];
      const deliver = jest.spyOn(ctx.app.get(BillingNoticesService), 'deliver');
      deliver.mockRejectedValueOnce(new Error('deliver blew up'));
      await sweep(); // asserts findings 0
      expect(deliver).toHaveBeenCalledTimes(2);
      expect(deliver.mock.calls.map((c) => c[0])).toEqual([first, second]);
      // Only the second company's managers got mail, and only their own reminder.
      const expected =
        second === a
          ? [
              { to: 'a1@one.test', subject: renewalDueEmail('en', 7, { endsOn: '' }).subject },
              { to: 'a2@one.test', subject: renewalDueEmail('ar', 7, { endsOn: '' }).subject },
            ]
          : [{ to: 'b1@two.test', subject: graceDayEmail('ar', { readOnlyOn: '' }).subject }];
      expect(sent().sort((x, y) => x.to.localeCompare(y.to))).toEqual(expected);
      expect((await notices(first))[0]).toMatchObject({ sentAt: null });
    });

    it('two companies with due notices: each manager gets only their own company email', async () => {
      const a = await company('own-a', { status: 'ACTIVE', periodEndsAt: at(DAY_MS) }, [{ locale: 'en', email: 'm@own-a.test' }]);
      const b = await company('own-b', { status: 'TRIALING', trialEndsAt: at(DAY_MS) }, [{ locale: 'ar', email: 'm@own-b.test' }]);
      await sweep();
      expect(sent().sort((x, y) => x.to.localeCompare(y.to))).toEqual([
        { to: 'm@own-a.test', subject: renewalDueEmail('en', 1, { endsOn: '' }).subject },
        { to: 'm@own-b.test', subject: trialEndingEmail('ar', { endsOn: '' }).subject },
      ]);
      expect((await notices(a)).map((n) => [n.kind, n.recipients])).toEqual([['RENEWAL_DUE_1', 1]]);
      expect((await notices(b)).map((n) => [n.kind, n.recipients])).toEqual([['TRIAL_ENDING', 1]]);
    });
  });

  describe('the receipt (C20, P-a)', () => {
    const PASSWORD = 'correct horse battery';
    const sign = (raw: string) => createHmac('sha256', process.env.FAKE_PAYMENT_SECRET as string).update(raw).digest('hex');
    /** Posts a signed fake webhook; answers the outcome its `payment_events` row records. */
    const webhook = async (raw: string) => {
      await http().post('/billing/webhooks/fake').set('content-type', 'application/json').set('x-fake-signature', sign(raw)).send(raw).expect(200);
      const eventId = (JSON.parse(raw) as { id: string }).id;
      return (await ctx.owner.paymentEvent.findUniqueOrThrow({ where: { provider_eventId: { provider: 'fake', eventId } } })).outcome;
    };
    const body = (eventId: string, reference: string, amountKes: number) =>
      JSON.stringify({ id: eventId, reference, amountKes, currency: 'KES', status: 'paid', method: 'CARD', paidAt: ctx.clock.now().toISOString() });

    /** A signed-up company (an en MANAGEMENT founder) with an ar MANAGEMENT colleague, an open renewal and a card attempt. */
    const arrange = async () => {
      const signup = await http()
        .post('/auth/signup')
        .send({ companyName: 'Receipt Co', name: 'Founder', email: 'founder@receipt.test', password: PASSWORD, locale: 'en' })
        .expect(201);
      const companyId: string = signup.body.company.id;
      await ctx.owner.user.create({ data: { companyId, role: 'MANAGEMENT', name: 'Colleague', email: 'ar@receipt.test', locale: 'ar', passwordHash: 'x' } });
      const login = await http().post('/auth/login').send({ identifier: 'founder@receipt.test', password: PASSWORD, deviceId: 'd-receipt' }).expect(200);
      const auth = (r: request.Test) => r.set('Authorization', `Bearer ${login.body.accessToken as string}`);
      const inv = invoiceSchema.parse((await auth(http().post('/billing/checkout')).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);
      await auth(http().post(`/billing/invoices/${inv.id}/pay`)).send({ method: 'CARD' }).expect(200);
      const ref = (await ctx.owner.invoice.findUniqueOrThrow({ where: { id: inv.id } })).providerRef!;
      fake.sent.length = 0;
      return { companyId, inv, ref };
    };

    it('a payment applied sends one receipt; UNAPPLIED and DUPLICATE send none', async () => {
      const { companyId, inv, ref } = await arrange();
      const first = body(randomUUID(), ref, inv.amountKes);
      expect(await webhook(first)).toBe('APPLIED');
      expect(sent()).toEqual(
        expect.arrayContaining([
          { to: 'founder@receipt.test', subject: `Payment received for INV-${String(inv.number).padStart(6, '0')}` },
          { to: 'ar@receipt.test', subject: `تم استلام الدفعة للفاتورة INV-${String(inv.number).padStart(6, '0')}` },
        ]),
      );
      expect(sent()).toHaveLength(2);
      expect(fake.sent[0]!.text).toContain('10,000');
      const receipts = await ctx.owner.billingNotice.findMany({ where: { companyId, kind: 'PAYMENT_RECEIVED' } });
      expect(receipts).toEqual([expect.objectContaining({ capDay: null, sentAt: T0, recipients: 2 })]);

      // The same event again: DUPLICATE, nothing sent. Another event for the paid invoice: UNAPPLIED, nothing sent.
      // A replay keeps its row's first outcome (APPLIED); the delivery itself answered DUPLICATE (payment-webhook.service).
      expect(await webhook(first)).toBe('APPLIED');
      expect(await ctx.owner.payment.count({ where: { companyId } })).toBe(1);
      expect(await webhook(body(randomUUID(), ref, inv.amountKes))).toBe('UNAPPLIED');
      expect(sent()).toHaveLength(2);
      expect(await ctx.owner.billingNotice.count({ where: { companyId, kind: 'PAYMENT_RECEIVED' } })).toBe(1);
      // The sweep has nothing to re-send.
      ctx.clock.advance(2 * HOUR_MS);
      await sweep();
      expect(sent().filter((m) => m.subject.includes('INV-'))).toHaveLength(2);
    });

    it('the receipt is sent after the webhook recorded its outcome (fix round 1)', async () => {
      const { inv, ref } = await arrange();
      const eventId = randomUUID();
      const seen: (string | undefined)[] = [];
      const send = fake.send.bind(fake);
      jest.spyOn(fake, 'send').mockImplementation(async (msg: EmailMessage) => {
        seen.push((await ctx.owner.paymentEvent.findUnique({ where: { provider_eventId: { provider: 'fake', eventId } } }))?.outcome);
        return send(msg);
      });
      expect(await webhook(body(eventId, ref, inv.amountKes))).toBe('APPLIED');
      expect(seen).toEqual(['APPLIED', 'APPLIED']);
    });

    it('a receipt whose send failed is sent by the sweep an hour later, beside a capped reminder the same day', async () => {
      const { companyId, inv, ref } = await arrange();
      const failing = jest.spyOn(fake, 'send').mockRejectedValue(new Error('provider down'));
      expect(await webhook(body(randomUUID(), ref, inv.amountKes))).toBe('APPLIED');
      failing.mockRestore();
      expect(await ctx.owner.billingNotice.findMany({ where: { companyId } })).toEqual([expect.objectContaining({ kind: 'PAYMENT_RECEIVED', sentAt: null })]);
      // The paid period ends in 30 days; move to its last day, an hour on: the renewal reminder and the retried receipt.
      const periodEndsAt = (await ctx.owner.subscription.findFirstOrThrow({ where: { companyId } })).periodEndsAt!;
      ctx.clock.set(new Date(periodEndsAt.getTime() - 12 * HOUR_MS));
      await sweep();
      expect(sent().filter((m) => m.to === 'founder@receipt.test').map((m) => m.subject).sort()).toEqual(
        [`Payment received for INV-${String(inv.number).padStart(6, '0')}`, 'Your Raseed Stock subscription renews tomorrow'].sort(),
      );
    });

    it('FR-I2: with no email provider the receipt stays unsent, and the sweep sends it once a provider is back', async () => {
      const { companyId, inv, ref } = await arrange();
      const none = jest.spyOn(ctx.app.get(EmailRegistry), 'provider').mockReturnValue(null);
      expect(await webhook(body(randomUUID(), ref, inv.amountKes))).toBe('APPLIED');
      expect(await ctx.owner.billingNotice.findMany({ where: { companyId } })).toEqual([
        expect.objectContaining({ kind: 'PAYMENT_RECEIVED', sentAt: null, recipients: null }),
      ]);
      none.mockRestore();
      ctx.clock.advance(2 * HOUR_MS);
      await sweep();
      expect(sent().filter((m) => m.subject.includes('INV-'))).toHaveLength(2);
      expect(await ctx.owner.billingNotice.findMany({ where: { companyId, kind: 'PAYMENT_RECEIVED' } })).toEqual([
        expect.objectContaining({ sentAt: at(2 * HOUR_MS), recipients: 2 }),
      ]);
    });

    it('applyPayment only reserves the receipt; sendReceipt after the commit sends it once', async () => {
      const { companyId, inv } = await arrange();
      const recorded = await ctx.app
        .get(PrismaService)
        .runInTenant(systemTenantContext(companyId), () =>
          ctx.app.get(BillingService).applyPayment(inv.id, { amountKes: inv.amountKes, method: 'BANK_TRANSFER', paidAt: T0 }),
        );
      if (recorded.outcome !== 'APPLIED') throw new Error(`expected APPLIED, got ${recorded.outcome}`);
      // applyPayment only reserves; the caller sends after the commit.
      expect(sent()).toEqual([]);
      await ctx.app.get(BillingNoticesService).sendReceipt(companyId, recorded.paymentId);
      expect(sent()).toHaveLength(2);
      await ctx.app.get(BillingNoticesService).sendReceipt(companyId, recorded.paymentId);
      expect(sent()).toHaveLength(2);
    });
  });
  /**
   * M27 (D-198, plan rulings 4 and 5): one maintenance email per company and announced window, before it starts, to
   * every active user with an email, in their language; a changed end is a new window.
   */
  describe('the maintenance email (M27)', () => {
    const START = new Date(T0.getTime() + 2 * DAY_MS);
    const END = new Date(START.getTime() + 2 * HOUR_MS);
    const announce = (startsAt: Date, endsAt: Date) => {
      process.env.MAINTENANCE_STARTS_AT = startsAt.toISOString();
      process.env.MAINTENANCE_ENDS_AT = endsAt.toISOString();
      resetEnvCache();
    };
    afterEach(() => {
      delete process.env.MAINTENANCE_STARTS_AT;
      delete process.env.MAINTENANCE_ENDS_AT;
      resetEnvCache();
    });

    it('mails every active user with an email once, in their language, with the company-zone times', async () => {
      const id = await company('mw', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [
        { locale: 'en', email: 'boss@mw.test' },
        { locale: 'ar', email: 'keeper@mw.test', role: 'STOREKEEPER' },
        { locale: 'en', email: null, role: 'STOREKEEPER' },
        { locale: 'en', email: 'gone@mw.test', role: 'STOREKEEPER', active: false },
      ]);
      announce(START, END);
      await sweep();
      expect(sent()).toHaveLength(2);
      expect(sent()).toEqual(
        expect.arrayContaining([
          { to: 'boss@mw.test', subject: maintenanceEmail('en', { startsAt: '', endsAt: '', zone: '' }).subject },
          { to: 'keeper@mw.test', subject: maintenanceEmail('ar', { startsAt: '', endsAt: '', zone: '' }).subject },
        ]),
      );
      // 2027-03-03 08:00 UTC is 11:00 in Nairobi.
      expect(fake.sent.find((m) => m.to === 'boss@mw.test')!.text).toContain('from 2027-03-03 11:00 to 2027-03-03 13:00 (Africa/Nairobi time)');
      expect(await ctx.owner.billingNotice.findMany({ where: { companyId: id, kind: 'MAINTENANCE' } })).toEqual([
        expect.objectContaining({ key: `${START.toISOString()}/${END.toISOString()}`, capDay: null, sentAt: T0, recipients: 2 }),
      ]);

      // Again, and six hours later: nothing. A changed end is a new window: mailed once more.
      fake.sent.length = 0;
      await sweep();
      ctx.clock.advance(6 * HOUR_MS);
      await sweep();
      expect(sent()).toEqual([]);
      announce(START, new Date(END.getTime() + HOUR_MS));
      await sweep();
      expect(sent()).toHaveLength(2);
    });

    it('sends nothing once the window has started, nor to a cancelled company, nor with no window', async () => {
      await company('late', { status: 'ACTIVE', periodEndsAt: at(20 * DAY_MS) }, [{ locale: 'en', email: 'boss@late.test' }]);
      await company('gone', { status: 'CANCELLED' }, [{ locale: 'en', email: 'boss@gone.test' }]);
      await sweep();
      expect(sent()).toEqual([]);
      announce(new Date(T0.getTime() - HOUR_MS), END);
      await sweep();
      expect(sent()).toEqual([]);
      announce(START, END);
      await sweep();
      expect(sent()).toEqual([{ to: 'boss@late.test', subject: 'Planned maintenance on Raseed Stock' }]);
    });
  });

  /**
   * M27 (D-198, plan rulings 12 to 15): a failed payment attempt is mailed to the managers once, unless the payer read
   * the refusal on screen at once (INITIATE), the invoice is no longer open, or a newer attempt followed. The sweep also
   * learns, from the provider's list, failures nobody watched.
   */
  describe('the payment-failed email (M27)', () => {
    const PASSWORD = 'correct horse battery';
    const providerFake = () => ctx.app.get(PaymentProviderRegistry).fake()!;
    afterEach(() => providerFake().clearListed());

    /** A signed-up company (an en founder) with an ar colleague, an open renewal and one card attempt. */
    const arrange = async () => {
      const signup = await http()
        .post('/auth/signup')
        .send({ companyName: 'Failed Co', name: 'Founder', email: 'founder@failed.test', password: PASSWORD, locale: 'en' })
        .expect(201);
      const companyId: string = signup.body.company.id;
      await ctx.owner.user.create({ data: { companyId, role: 'MANAGEMENT', name: 'Colleague', email: 'ar@failed.test', locale: 'ar', passwordHash: 'x' } });
      await ctx.owner.user.create({ data: { companyId, role: 'STOREKEEPER', name: 'Keeper', email: 'keeper@failed.test', locale: 'en', passwordHash: 'x' } });
      const login = await http().post('/auth/login').send({ identifier: 'founder@failed.test', password: PASSWORD, deviceId: 'd-failed' }).expect(200);
      const auth = (r: request.Test) => r.set('Authorization', `Bearer ${login.body.accessToken as string}`);
      const inv = invoiceSchema.parse((await auth(http().post('/billing/checkout')).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201)).body);
      await auth(http().post(`/billing/invoices/${inv.id}/pay`)).send({ method: 'CARD' }).expect(200);
      const attempt = await ctx.owner.paymentAttempt.findFirstOrThrow({ where: { invoiceId: inv.id } });
      fake.sent.length = 0;
      const outcome = (source: 'INITIATE' | 'VERIFY' | 'WEBHOOK') =>
        ctx.owner.paymentAttemptOutcome.create({ data: { attemptId: attempt.id, companyId, outcome: 'FAILED', source, reason: 'Declined', recordedAt: ctx.clock.now() } });
      const number = `INV-${String(inv.number).padStart(6, '0')}`;
      return { companyId, inv, attempt, auth, outcome, number };
    };
    const failedMails = () => sent().filter((m) => m.subject.includes('INV-'));

    it('a reference the list shows both failed and paid is never marked failed', async () => {
      const { attempt } = await arrange();
      const listed = { reference: attempt.providerRef, amountKes: 10_000, currency: 'KES', reason: null };
      providerFake().setListed({ ...listed, status: 'FAILED', paidAt: null });
      ctx.clock.advance(25 * HOUR_MS);
      // The fake lists one row per reference; a paid listing of the same reference is the case to exclude.
      const fakeProvider = providerFake();
      const list = fakeProvider.listTransactions.bind(fakeProvider);
      jest.spyOn(fakeProvider, 'listTransactions').mockImplementation(async (from, to) => [
        ...(await list(from, to)),
        { ...listed, status: 'SUCCESS', paidAt: ctx.clock.now() },
      ]);
      await sweep();
      expect(await ctx.owner.paymentAttemptOutcome.count({ where: { attemptId: attempt.id } })).toBe(0);
      expect(failedMails()).toEqual([]);
    });

    it('a VERIFY failure is mailed to each manager once, in their language; never to a storekeeper', async () => {
      const { companyId, attempt, outcome, number } = await arrange();
      await outcome('VERIFY');
      await sweep();
      expect(failedMails()).toEqual(
        expect.arrayContaining([
          { to: 'founder@failed.test', subject: `Payment not completed for ${number}` },
          { to: 'ar@failed.test', subject: `لم تكتمل الدفعة للفاتورة ${number}` },
        ]),
      );
      expect(failedMails()).toHaveLength(2);
      expect(fake.sent.find((m) => m.to === 'founder@failed.test')!.text).toContain('KES 10,000');
      expect(await ctx.owner.billingNotice.findMany({ where: { companyId, kind: 'PAYMENT_FAILED' } })).toEqual([
        expect.objectContaining({ key: attempt.id, capDay: null, sentAt: T0, recipients: 2 }),
      ]);
      fake.sent.length = 0;
      ctx.clock.advance(6 * HOUR_MS);
      await sweep();
      expect(failedMails()).toEqual([]);
    });

    it('a refusal shown at once (INITIATE) is never mailed', async () => {
      const { companyId, outcome } = await arrange();
      await outcome('INITIATE');
      await sweep();
      expect(failedMails()).toEqual([]);
      expect(await ctx.owner.billingNotice.count({ where: { companyId, kind: 'PAYMENT_FAILED' } })).toBe(0);
    });

    it('nothing is mailed once a newer attempt followed the failure', async () => {
      const { inv, auth, outcome } = await arrange();
      await outcome('VERIFY');
      await auth(http().post(`/billing/invoices/${inv.id}/pay`)).send({ method: 'CARD' }).expect(200);
      fake.sent.length = 0;
      await sweep();
      expect(failedMails()).toEqual([]);
    });

    it('a card failure only the provider list shows: nothing at 2 hours, recorded and mailed once at 25 (fix-wave ruling 22)', async () => {
      const { attempt, number } = await arrange();
      providerFake().setListed({ reference: attempt.providerRef, status: 'FAILED', amountKes: 10_000, currency: 'KES', paidAt: null, reason: 'Abandoned' });
      // Too young: a card checkout may still be finished on the same reference.
      await sweep();
      ctx.clock.advance(2 * HOUR_MS);
      await sweep();
      expect(failedMails()).toEqual([]);
      expect(await ctx.owner.paymentAttemptOutcome.count({ where: { attemptId: attempt.id } })).toBe(0);
      ctx.clock.advance(23 * HOUR_MS);
      await sweep();
      expect(await ctx.owner.paymentAttemptOutcome.findUniqueOrThrow({ where: { attemptId: attempt.id } })).toMatchObject({ source: 'VERIFY', reason: 'Abandoned' });
      expect(failedMails()).toEqual(expect.arrayContaining([{ to: 'founder@failed.test', subject: `Payment not completed for ${number}` }]));
      expect(failedMails()).toHaveLength(2);
    });
  });
});
