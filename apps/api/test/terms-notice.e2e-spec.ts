import request from 'supertest';
import { DAY_MS, addInterval, dayInZone, jobRunResultSchema, type LegalVersions } from '@raseed/shared';
import type { SubscriptionStatus } from '@prisma/client';
import { LegalVersionsProvider } from '../src/auth/legal-versions';
import { resetEnvCache } from '../src/config/env';
import { EmailRegistry } from '../src/email/email.registry';
import { FakeEmailProvider } from '../src/email/fake.provider';
import { termsChangeEmail } from '../src/email/templates';
import { createTestApp, resetDb, type TestApp } from './helpers/app';

const TOKEN = `jobs-${'t'.repeat(40)}`;
/** 11:00 in Nairobi (UTC+3), the companies' zone. */
const T0 = new Date('2027-03-01T08:00:00.000Z');
const HOUR_MS = 3_600_000;
const at = (ms: number) => new Date(T0.getTime() + ms);
const NAIROBI = 'Africa/Nairobi';

/** Published at T0, effective 30 days later: the notice window is open from T0. */
const versions: LegalVersions = {
  terms: '2027-03-01',
  privacy: '2027-03-01',
  termsNoticeFrom: T0.toISOString(),
  termsEffectiveFrom: at(30 * DAY_MS).toISOString(),
  material: true,
};

interface Person {
  locale: 'en' | 'ar';
  email: string | null;
  role?: 'MANAGEMENT' | 'STOREKEEPER';
  active?: boolean;
  termsVersion?: string;
}

/**
 * M17 (O2, M17-l, Review Focus 4): `POST /jobs/terms-notice`. At or after `termsNoticeFrom` it reserves one
 * `billing_notices` row per company (kind TERMS_CHANGE, key = the Terms version, exempt from the daily cap) and emails
 * the company's active MANAGEMENT users in their own language. While no version is published it sends nothing.
 */
describe('terms notice: POST /jobs/terms-notice (O2, M17-l)', () => {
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
  /** One full run of a job (every page). */
  const run = async (job = 'terms-notice') => {
    let cursor: string | null = null;
    let calls = 0;
    do {
      const res = await http().post(`/jobs/${job}`).set('authorization', `Bearer ${TOKEN}`).send(cursor === null ? {} : { cursor }).expect(200);
      const body = jobRunResultSchema.parse(res.body);
      expect(body.findings).toBe(0);
      cursor = body.nextCursor;
      calls += 1;
    } while (cursor !== null && calls < 10);
  };
  const stub = (v: LegalVersions | null = versions) => jest.spyOn(ctx.app.get(LegalVersionsProvider), 'current').mockResolvedValue(v);
  const sent = () => fake.sent.map((m) => ({ to: m.to, subject: m.subject }));
  const notices = (companyId: string) => ctx.owner.billingNotice.findMany({ where: { companyId }, orderBy: { reservedAt: 'asc' } });

  const company = async (
    slug: string,
    people: Person[],
    sub: {
      status?: SubscriptionStatus;
      interval?: 'MONTHLY' | 'ANNUAL';
      periodStartsAt?: Date;
      earlierPeriodStarts?: Date[];
      periodEndsAt?: Date;
      trialEndsAt?: Date;
      cancelsAt?: Date;
    } = {},
  ) => {
    const c = await ctx.owner.company.create({ data: { name: `Company ${slug}`, defaultLocale: 'en', createdAt: at(-120 * DAY_MS) } });
    await ctx.owner.subscription.create({
      data: {
        companyId: c.id,
        planId: 'BASIC',
        interval: sub.interval ?? 'MONTHLY',
        status: sub.status ?? 'ACTIVE',
        periodStartsAt: sub.periodStartsAt ?? null,
        earlierPeriodStarts: sub.earlierPeriodStarts ?? [],
        periodEndsAt: sub.periodEndsAt ?? at(20 * DAY_MS),
        trialEndsAt: sub.trialEndsAt ?? null,
        cancelsAt: sub.cancelsAt ?? null,
        cancelledAt: sub.status === 'CANCELLED' || sub.cancelsAt ? at(-DAY_MS) : null,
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
          termsVersion: p.termsVersion ?? null,
        },
      });
    }
    return c.id;
  };
  /**
   * A SUBSCRIPTION_RENEWED audit row about `companyId`'s subscription (`entityId`), written at `rowAt` (the column is
   * the database's clock, not ctx.clock), into `intoCompanyId`'s audit log (by default the same company).
   */
  const renewed = async (companyId: string, rowAt: Date, start: Date, end: Date, intoCompanyId = companyId) => {
    const sub = await ctx.owner.subscription.findUniqueOrThrow({ where: { companyId }, select: { id: true, interval: true } });
    await ctx.owner.auditLog.create({
      data: {
        companyId: intoCompanyId,
        action: 'SUBSCRIPTION_RENEWED',
        entity: 'Subscription',
        entityId: sub.id,
        at: rowAt,
        after: { status: 'ACTIVE', planId: 'BASIC', interval: sub.interval, periodStartsAt: start.toISOString(), periodEndsAt: end.toISOString(), invoiceId: 'not-an-invoice' },
      },
    });
  };
  const managers = (slug: string): Person[] => [
    { locale: 'ar', email: `ar@${slug}.test` },
    { locale: 'en', email: `en@${slug}.test` },
  ];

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

  it('dormant (no version published, as shipped): sends nothing and reserves nothing (Review Focus 4)', async () => {
    expect(await ctx.app.get(LegalVersionsProvider).current()).toBeNull();
    const id = await company('dormant', managers('dormant'));
    ctx.clock.set(at(365 * DAY_MS));
    await run();
    expect(sent()).toEqual([]);
    expect(await notices(id)).toEqual([]);
  });

  it('nothing before termsNoticeFrom; at it, one email per active manager in their language, once per company and version', async () => {
    stub();
    const id = await company('one', [
      ...managers('one'),
      // Controls: no email, not MANAGEMENT, not active.
      { locale: 'en', email: null },
      { locale: 'en', email: 'storekeeper@one.test', role: 'STOREKEEPER' },
      { locale: 'en', email: 'gone@one.test', active: false },
    ]);
    const other = await company('two', managers('two'));

    ctx.clock.set(at(-1));
    await run();
    expect(sent()).toEqual([]);
    expect(await notices(id)).toEqual([]);

    ctx.clock.set(T0);
    await run();
    // M17b I1: the month paid to at(20 days) ends before termsEffectiveFrom (at(30 days)), so the email states the
    // projected next renewal, one month on, and says it is the start of the first billing period that begins on or after termsEffectiveFrom and was not paid for before the notice.
    const effectiveOn = dayInZone(addInterval(at(20 * DAY_MS), 'MONTHLY'), NAIROBI);
    const firstPeriodOnOrAfter = dayInZone(versions.termsEffectiveFrom, NAIROBI);
    expect(effectiveOn).not.toBe(firstPeriodOnOrAfter);
    const facts = { effectiveOn, material: true, firstPeriodOnOrAfter };
    expect(sent()).toHaveLength(4);
    expect(sent()).toEqual(
      expect.arrayContaining([
        { to: 'ar@one.test', subject: termsChangeEmail('ar', facts).subject },
        { to: 'en@one.test', subject: termsChangeEmail('en', facts).subject },
        { to: 'ar@two.test', subject: termsChangeEmail('ar', facts).subject },
        { to: 'en@two.test', subject: termsChangeEmail('en', facts).subject },
      ]),
    );
    expect(fake.sent.find((m) => m.to === 'en@one.test')!.text).toBe(termsChangeEmail('en', facts).text);
    expect(fake.sent.find((m) => m.to === 'ar@one.test')!.text).toBe(termsChangeEmail('ar', facts).text);
    expect(fake.sent.find((m) => m.to === 'en@one.test')!.text).toContain(`first billing period that begins on or after ${firstPeriodOnOrAfter} and was not paid for before this notice`);
    for (const companyId of [id, other]) {
      expect(await notices(companyId)).toEqual([expect.objectContaining({ kind: 'TERMS_CHANGE', key: versions.terms, capDay: null, planPriceId: null, sentAt: T0, recipients: 2 })]);
    }

    // A re-run, at once and a day later, sends nothing.
    fake.sent.length = 0;
    await run();
    ctx.clock.advance(DAY_MS);
    await run();
    expect(sent()).toEqual([]);
    expect(await notices(id)).toHaveLength(1);

    // A newer version is a new notice.
    stub({ ...versions, terms: '2027-04-01', material: false });
    await run();
    expect(sent()).toHaveLength(4);
    expect(fake.sent.find((m) => m.to === 'en@one.test')!.text).toContain('There is nothing you need to do');
    expect((await notices(id)).map((n) => n.key).sort()).toEqual([versions.terms, '2027-04-01']);
  });

  it('is exempt from the daily cap: a company that got its capped reminder today still gets the notice', async () => {
    stub();
    const id = await company('cap', managers('cap'), { status: 'TRIALING', trialEndsAt: at(36 * HOUR_MS), periodEndsAt: undefined });
    await run('billing-sweep');
    expect(await notices(id)).toEqual([expect.objectContaining({ kind: 'TRIAL_ENDING', capDay: new Date('2027-03-01') })]);
    fake.sent.length = 0;
    await run();
    expect(sent()).toHaveLength(2);
    // Both reserved at T0, so compared as a set.
    expect((await notices(id)).map((n) => n.kind).sort()).toEqual(['TERMS_CHANGE', 'TRIAL_ENDING']);
  });

  it('passes over JOBS_SKIP_COMPANY_IDS, a company that already accepted the version, and a CANCELLED one', async () => {
    stub();
    const skipped = await company('skip', managers('skip'));
    const accepted = await company('accepted', [...managers('accepted'), { locale: 'en', email: null, active: false, termsVersion: versions.terms }]);
    const cancelled = await company('cancelled', managers('cancelled'), { status: 'CANCELLED', periodEndsAt: at(-DAY_MS) });
    // Scheduled to cancel but not yet: still a customer, still told.
    const scheduled = await company('scheduled', managers('scheduled'), { cancelsAt: at(20 * DAY_MS) });
    setEnv(skipped);
    await run();
    for (const companyId of [skipped, accepted, cancelled]) expect(await notices(companyId)).toEqual([]);
    expect(await notices(scheduled)).toHaveLength(1);
    expect(sent().map((m) => m.to).sort()).toEqual(['ar@scheduled.test', 'en@scheduled.test']);
    // Banner only, never the dialog (M17-r): its email does not ask a manager to accept.
    const effectiveOn = dayInZone(versions.termsEffectiveFrom, NAIROBI);
    expect(fake.sent.find((m) => m.to === 'en@scheduled.test')!.text).toBe(termsChangeEmail('en', { effectiveOn, material: true, cancelScheduled: true }).text);
  });

  it('an ANNUAL company that renewed early after the notice is told the day that renewal starts, not a year later (O3, R1)', async () => {
    stub();
    const renews = at(200 * DAY_MS);
    // The year in progress was paid before the notice (covered to `renews`); the early renewal from `renews` after it.
    const id = await company('annual', managers('annual'), {
      interval: 'ANNUAL',
      earlierPeriodStarts: [at(200 * DAY_MS - 365 * DAY_MS)],
      periodStartsAt: renews,
      periodEndsAt: at(200 * DAY_MS + 365 * DAY_MS),
    });
    await renewed(id, at(-165 * DAY_MS), at(200 * DAY_MS - 365 * DAY_MS), renews);
    await renewed(id, at(HOUR_MS), renews, at(200 * DAY_MS + 365 * DAY_MS));
    ctx.clock.set(at(2 * HOUR_MS));
    await run();
    expect(fake.sent.find((m) => m.to === 'en@annual.test')!.text).toContain(`take effect for your company on ${dayInZone(renews, NAIROBI)}`);
  });

  it('an ANNUAL year paid for before the notice runs on the old terms: the email names its end (O3, R1, as GET /legal/status)', async () => {
    stub();
    // Renewed early, before the notice: the year from at(40 days) to at(405 days) was paid on the old terms. Without
    // that row the date would be at(40 days), the renewal inside it (the first boundary after termsEffectiveFrom).
    const renewal = at(40 * DAY_MS);
    const yearEnd = at(405 * DAY_MS);
    const id = await company('covered', managers('covered'), {
      interval: 'ANNUAL',
      earlierPeriodStarts: [at(40 * DAY_MS - 365 * DAY_MS)],
      periodStartsAt: renewal,
      periodEndsAt: yearEnd,
    });
    await renewed(id, at(-DAY_MS), renewal, yearEnd);
    // Written at the notice instant, so not before it: ignored (else the date would be its end, at(770 days)).
    await renewed(id, T0, yearEnd, at(770 * DAY_MS));
    // Another company's row naming this subscription id, before the notice (m5): only RLS keeps it out of the job's
    // read (else the date would be at(1135 days)).
    const decoy = await company('decoy', []);
    await renewed(id, at(-DAY_MS), yearEnd, at(1135 * DAY_MS), decoy);
    await run();
    expect(fake.sent.find((m) => m.to === 'en@covered.test')!.text).toContain(`take effect for your company on ${dayInZone(yearEnd, NAIROBI)}`);
  });

  it('retries its own unsent notice reserved over an hour ago; the billing sweep never sends it', async () => {
    stub();
    const id = await company('retry', managers('retry'));
    await ctx.owner.billingNotice.create({ data: { companyId: id, kind: 'TERMS_CHANGE', key: versions.terms, capDay: null, reservedAt: at(-2 * HOUR_MS) } });
    await run('billing-sweep');
    expect(sent()).toEqual([]);
    await run();
    expect(sent()).toHaveLength(2);
    expect(await notices(id)).toEqual([expect.objectContaining({ kind: 'TERMS_CHANGE', sentAt: T0, recipients: 2 })]);
  });

  it('an unsent notice of a version no longer published is left unsent', async () => {
    stub({ ...versions, terms: '2027-05-01' });
    const id = await company('stale', managers('stale'), {});
    await ctx.owner.billingNotice.create({ data: { companyId: id, kind: 'TERMS_CHANGE', key: versions.terms, capDay: null, reservedAt: at(-2 * HOUR_MS) } });
    await run();
    // Only the current version's notice went out.
    expect(sent()).toHaveLength(2);
    const rows = await notices(id);
    expect(rows.find((n) => n.key === versions.terms)).toMatchObject({ sentAt: null });
    expect(rows.find((n) => n.key === '2027-05-01')).toMatchObject({ sentAt: T0 });
  });
});
