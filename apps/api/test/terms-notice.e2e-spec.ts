import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { DAY_MS, dayInZone, jobRunResultSchema } from '@raseed/shared';
import type { SubscriptionStatus } from '@prisma/client';
import { getEnv, resetEnvCache } from '../src/config/env';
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
const VERSION = '2027-03-01';
const EFFECTIVE = at(30 * DAY_MS);
const SUMMARY_EN = 'Section 4 now covers data exports.';
const SUMMARY_AR = 'يغطي البند 4 الآن تصدير البيانات.';

interface Person {
  locale: 'en' | 'ar';
  email: string | null;
  role?: 'MANAGEMENT' | 'STOREKEEPER';
  active?: boolean;
}

/**
 * M17 (O2) and M17c (T3, C4; controller ruling c1, review M5): `POST /jobs/terms-notice`. From the latest version's
 * publishedAt until max(effectiveAt, publishedAt + 14 days) (final review I2) it reserves one `billing_notices` row per ACTIVE, TRIALING or GRACE company (kind
 * TERMS_CHANGE, key = the version, exempt from the daily cap) and, each run, emails every active MANAGEMENT user with no
 * SENT `terms_email_sends` row for the version, in their own language (effectiveAt, the summary, the link to
 * `/terms/{version}`); a FAILED (or lost PENDING) send is retried at most 3 times, at least an hour apart. While no
 * version is published it sends nothing.
 */
describe('terms notice: POST /jobs/terms-notice (M17c T3, C4)', () => {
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
  const publish = (version = VERSION, over: { publishedAt?: Date; effectiveAt?: Date; isMaterial?: boolean } = {}) =>
    ctx.owner.termsVersion.create({
      data: {
        version,
        publishedAt: over.publishedAt ?? T0,
        effectiveAt: over.effectiveAt ?? EFFECTIVE,
        isMaterial: over.isMaterial ?? true,
        summaryEn: version === VERSION ? SUMMARY_EN : `en ${version}`,
        summaryAr: version === VERSION ? SUMMARY_AR : `ar ${version}`,
        bodyEn: `# ${version}`,
        bodyAr: `# ع ${version}`,
        createdBy: 'test',
      },
    });
  const link = (version = VERSION) => `${getEnv().PUBLIC_WEB_URL.replace(/\/+$/, '')}/terms/${version}`;
  const facts = (locale: 'en' | 'ar') => ({
    effectiveOn: dayInZone(EFFECTIVE, NAIROBI),
    material: true,
    summary: locale === 'en' ? SUMMARY_EN : SUMMARY_AR,
    link: link(),
  });
  const sent = () => fake.sent.map((m) => ({ to: m.to, subject: m.subject }));
  const notices = (companyId: string) => ctx.owner.billingNotice.findMany({ where: { companyId }, orderBy: { reservedAt: 'asc' } });
  const sends = (companyId: string) =>
    ctx.owner.termsEmailSend.findMany({ where: { companyId }, include: { user: { select: { email: true } } }, orderBy: { createdAt: 'asc' } });

  const company = async (
    slug: string,
    people: Person[],
    sub: { status?: SubscriptionStatus; periodEndsAt?: Date; trialEndsAt?: Date; graceEndsAt?: Date; cancelsAt?: Date } | null = {},
  ) => {
    const c = await ctx.owner.company.create({ data: { name: `Company ${slug}`, defaultLocale: 'en', createdAt: at(-120 * DAY_MS) } });
    if (sub) {
      await ctx.owner.subscription.create({
        data: {
          companyId: c.id,
          planId: 'BASIC',
          interval: 'MONTHLY',
          status: sub.status ?? 'ACTIVE',
          periodEndsAt: sub.periodEndsAt ?? at(20 * DAY_MS),
          trialEndsAt: sub.trialEndsAt ?? null,
          graceEndsAt: sub.graceEndsAt ?? null,
          cancelsAt: sub.cancelsAt ?? null,
          cancelledAt: sub.status === 'CANCELLED' || sub.cancelsAt ? at(-DAY_MS) : null,
        },
      });
    }
    const ids: string[] = [];
    for (const [i, p] of people.entries()) {
      const u = await ctx.owner.user.create({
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
      ids.push(u.id);
    }
    return { id: c.id, users: ids };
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
    fake.ids.clear();
  });

  it('dormant (no version published, as shipped): sends nothing and reserves nothing', async () => {
    const { id } = await company('dormant', managers('dormant'));
    ctx.clock.set(at(365 * DAY_MS));
    await run();
    expect(sent()).toEqual([]);
    expect(await notices(id)).toEqual([]);
    expect(await ctx.owner.termsEmailSend.count()).toBe(0);
  });

  it('nothing before publishedAt; at it, one email per active manager in their language, each logged, once per company and version', async () => {
    await publish();
    const { id, users } = await company('one', [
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
    expect(sent()).toHaveLength(4);
    expect(sent()).toEqual(
      expect.arrayContaining([
        { to: 'ar@one.test', subject: termsChangeEmail('ar', facts('ar')).subject },
        { to: 'en@one.test', subject: termsChangeEmail('en', facts('en')).subject },
        { to: 'ar@two.test', subject: termsChangeEmail('ar', facts('ar')).subject },
        { to: 'en@two.test', subject: termsChangeEmail('en', facts('en')).subject },
      ]),
    );
    const en = fake.sent.find((m) => m.to === 'en@one.test')!;
    const ar = fake.sent.find((m) => m.to === 'ar@one.test')!;
    expect(en.text).toBe(termsChangeEmail('en', facts('en')).text);
    expect(ar.text).toBe(termsChangeEmail('ar', facts('ar')).text);
    // The date is effectiveAt in the company's zone; the summary in the reader's language; the link to the version.
    expect(en.text).toContain(`take effect on ${dayInZone(EFFECTIVE, NAIROBI)}`);
    expect(en.text).toContain(SUMMARY_EN);
    expect(ar.text).toContain(SUMMARY_AR);
    expect(en.text).toContain(`${link()}`);
    expect(en.text).toContain(`If you don't agree, you can cancel before ${dayInZone(EFFECTIVE, NAIROBI)}.`);

    const [notice] = await notices(id);
    for (const companyId of [id, other.id]) {
      expect(await notices(companyId)).toEqual([expect.objectContaining({ kind: 'TERMS_CHANGE', key: VERSION, capDay: null, planPriceId: null, sentAt: T0, recipients: 2 })]);
    }
    // One send row per manager reached: the notice, the version, the locale, SENT and the provider's message id.
    const rows = await sends(id);
    expect(rows.map((r) => ({ email: r.user.email, userId: r.userId, noticeId: r.noticeId, version: r.version, locale: r.locale, sendStatus: r.sendStatus, providerMessageId: r.providerMessageId, deliveryStatus: r.deliveryStatus }))).toEqual(
      expect.arrayContaining([
        { email: 'ar@one.test', userId: users[0], noticeId: notice!.id, version: VERSION, locale: 'ar', sendStatus: 'SENT', providerMessageId: fake.ids.get('ar@one.test'), deliveryStatus: null },
        { email: 'en@one.test', userId: users[1], noticeId: notice!.id, version: VERSION, locale: 'en', sendStatus: 'SENT', providerMessageId: fake.ids.get('en@one.test'), deliveryStatus: null },
      ]),
    );
    expect(rows).toHaveLength(2);

    // A re-run, at once and a day later, sends nothing.
    fake.sent.length = 0;
    await run();
    ctx.clock.advance(DAY_MS);
    await run();
    expect(sent()).toEqual([]);
    expect(await notices(id)).toHaveLength(1);
    expect(await sends(id)).toHaveLength(2);

    // A newer (minor) version is a new notice, with its own rows.
    await publish('2027-03-02', { publishedAt: at(DAY_MS), effectiveAt: at(31 * DAY_MS), isMaterial: false });
    await run();
    expect(sent()).toHaveLength(4);
    const minor = fake.sent.find((m) => m.to === 'en@one.test')!.text;
    expect(minor).toContain('If you keep using Raseed Stock after that day, you accept the updated terms.');
    expect(minor).not.toContain("If you don't agree");
    expect(minor).toContain(link('2027-03-02'));
    expect((await notices(id)).map((n) => n.key).sort()).toEqual([VERSION, '2027-03-02']);
    expect(await sends(id)).toHaveLength(4);
  });

  it('tells ACTIVE, TRIALING and GRACE companies (a scheduled cancel too); never READ_ONLY, CANCELLED, one without a subscription, one that signed up on the version, or a skipped one', async () => {
    await publish();
    const active = await company('active', managers('active'));
    const trialing = await company('trialing', managers('trialing'), { status: 'TRIALING', trialEndsAt: at(5 * DAY_MS) });
    // Stored ACTIVE, its period ended two days ago: GRACE at the run (effective status).
    const grace = await company('grace', managers('grace'), { periodEndsAt: at(-2 * DAY_MS) });
    const scheduled = await company('scheduled', managers('scheduled'), { cancelsAt: at(20 * DAY_MS) });
    const readOnly = await company('readonly', managers('readonly'), { status: 'READ_ONLY', periodEndsAt: at(-30 * DAY_MS) });
    // Stored TRIALING, its trial over: READ_ONLY at the run.
    const lapsed = await company('lapsed', managers('lapsed'), { status: 'TRIALING', trialEndsAt: at(-DAY_MS) });
    const cancelled = await company('cancelled', managers('cancelled'), { status: 'CANCELLED', periodEndsAt: at(-DAY_MS) });
    const none = await company('none', managers('none'), null);
    const signedUp = await company('signedup', managers('signedup'));
    await ctx.owner.termsAcceptance.create({ data: { companyId: signedUp.id, userId: signedUp.users[0]!, version: VERSION, method: 'SIGNUP' } });
    const skipped = await company('skip', managers('skip'));
    setEnv(skipped.id);
    await run();
    for (const c of [active, trialing, grace, scheduled]) expect(await notices(c.id)).toHaveLength(1);
    for (const c of [readOnly, lapsed, cancelled, none, signedUp, skipped]) expect(await notices(c.id)).toEqual([]);
    expect(sent().map((m) => m.to.split('@')[1]).sort()).toEqual(
      ['active', 'active', 'grace', 'grace', 'scheduled', 'scheduled', 'trialing', 'trialing'].map((s) => `${s}.test`),
    );
  });

  it('is exempt from the daily cap: a company that got its capped reminder today still gets the notice', async () => {
    await publish();
    const { id } = await company('cap', managers('cap'), { status: 'TRIALING', trialEndsAt: at(36 * HOUR_MS) });
    await run('billing-sweep');
    expect(await notices(id)).toEqual([expect.objectContaining({ kind: 'TRIAL_ENDING', capDay: new Date('2027-03-01') })]);
    fake.sent.length = 0;
    await run();
    expect(sent()).toHaveLength(2);
    // Both reserved at T0, so compared as a set.
    expect((await notices(id)).map((n) => n.kind).sort()).toEqual(['TERMS_CHANGE', 'TRIAL_ENDING']);
  });

  it('a FAILED send is retried at most 3 times, at least an hour apart, to that manager only; a success on a retry is SENT', async () => {
    await publish();
    const { id, users } = await company('retry', managers('retry'));
    const send = fake.send.bind(fake);
    const refuse = jest.spyOn(fake, 'send').mockImplementation((msg) => (msg.to === 'en@retry.test' ? Promise.reject(new Error('transport')) : send(msg)));
    const tries = () => refuse.mock.calls.filter(([m]) => m.to === 'en@retry.test').length;
    await run();
    // sendWithRetry tries a refused send twice inside one attempt; count attempts by the row instead.
    const perAttempt = tries();
    expect(perAttempt).toBeGreaterThan(0);
    expect(sent().map((m) => m.to)).toEqual(['ar@retry.test']);
    let rows = await sends(id);
    expect(rows.find((r) => r.userId === users[0])).toMatchObject({ sendStatus: 'SENT', attempts: 1, providerMessageId: fake.ids.get('ar@retry.test') });
    expect(rows.find((r) => r.userId === users[1])).toMatchObject({ sendStatus: 'FAILED', attempts: 1, lastAttemptAt: T0, providerMessageId: null });
    expect(await notices(id)).toEqual([expect.objectContaining({ sentAt: T0, recipients: 1 })]);

    // Less than an hour after the last attempt: no retry.
    ctx.clock.set(at(HOUR_MS - 1));
    await run();
    expect(tries()).toBe(perAttempt);
    // Each hour on: one more attempt, three retries in all.
    for (const k of [1, 2, 3]) {
      ctx.clock.set(at(k * HOUR_MS));
      await run();
      expect(tries()).toBe(perAttempt * (k + 1));
      expect((await sends(id)).find((r) => r.userId === users[1])).toMatchObject({ sendStatus: 'FAILED', attempts: k + 1, lastAttemptAt: at(k * HOUR_MS) });
    }
    // The fourth retry never comes, however long after.
    ctx.clock.set(at(10 * HOUR_MS));
    await run();
    expect(tries()).toBe(perAttempt * 4);
    // The manager reached first was never sent again.
    expect(sent().map((m) => m.to)).toEqual(['ar@retry.test']);
    refuse.mockRestore();

    // A second company: one failure, then the retry an hour on succeeds and is SENT.
    const { id: id2, users: users2 } = await company('second', managers('second'));
    fake.sent.length = 0;
    const once = jest.spyOn(fake, 'send').mockImplementation((msg) => (msg.to === 'en@second.test' ? Promise.reject(new Error('transport')) : send(msg)));
    await run();
    once.mockRestore();
    ctx.clock.set(at(11 * HOUR_MS));
    await run();
    expect(fake.sent.filter((m) => m.to.endsWith('@second.test')).map((m) => m.to).sort()).toEqual(['ar@second.test', 'en@second.test']);
    rows = await sends(id2);
    expect(rows.find((r) => r.userId === users2[1])).toMatchObject({ sendStatus: 'SENT', attempts: 2, providerMessageId: fake.ids.get('en@second.test') });
    expect(rows).toHaveLength(2);
  });

  it('a manager added after the first send is emailed on the next run; the others are not emailed again', async () => {
    await publish();
    const { id } = await company('later', managers('later'));
    await run();
    expect(sent()).toHaveLength(2);
    fake.sent.length = 0;
    ctx.clock.set(at(3 * DAY_MS));
    const added = await ctx.owner.user.create({
      data: { companyId: id, role: 'MANAGEMENT', name: 'later 2', email: 'new@later.test', locale: 'en', active: true, passwordHash: 'not-a-real-hash' },
    });
    await run();
    expect(sent()).toEqual([{ to: 'new@later.test', subject: termsChangeEmail('en', facts('en')).subject }]);
    const rows = await sends(id);
    expect(rows).toHaveLength(3);
    const [notice] = await notices(id);
    expect(rows.find((r) => r.userId === added.id)).toMatchObject({ sendStatus: 'SENT', attempts: 1, noticeId: notice!.id });
    // The notice keeps its first delivery stamp.
    expect(await notices(id)).toEqual([expect.objectContaining({ sentAt: T0, recipients: 2 })]);
  });

  it('a PENDING row with no message id counts as failed once an hour old; one with a message id, or younger, is left alone', async () => {
    await publish();
    const { id, users } = await company('pending', [...managers('pending'), { locale: 'en', email: 'third@pending.test' }]);
    const noticeId = (await ctx.owner.billingNotice.create({ data: { companyId: id, kind: 'TERMS_CHANGE', key: VERSION, capDay: null, reservedAt: T0 } })).id;
    const row = (userId: string, lastAttemptAt: Date, providerMessageId: string | null) =>
      ctx.owner.termsEmailSend.create({ data: { companyId: id, noticeId, userId, version: VERSION, locale: 'en', sendStatus: 'PENDING', providerMessageId, attempts: 1, lastAttemptAt } });
    await row(users[0]!, at(-HOUR_MS), null); // lost: an hour old, no message id
    await row(users[1]!, at(-HOUR_MS + 1), null); // not yet an hour old
    await row(users[2]!, at(-2 * HOUR_MS), 'msg-pending'); // the provider took it; the webhook has not answered
    await run();
    expect(sent().map((m) => m.to)).toEqual(['ar@pending.test']);
    const rows = await sends(id);
    expect(rows.find((r) => r.userId === users[0])).toMatchObject({ sendStatus: 'SENT', attempts: 2, lastAttemptAt: T0 });
    expect(rows.find((r) => r.userId === users[1])).toMatchObject({ sendStatus: 'PENDING', attempts: 1 });
    expect(rows.find((r) => r.userId === users[2])).toMatchObject({ sendStatus: 'PENDING', attempts: 1, providerMessageId: 'msg-pending' });
  });

  it('two overlapping runs email each manager once', async () => {
    await publish();
    const { id } = await company('overlap', managers('overlap'));
    await Promise.all([run(), run()]);
    expect(sent().map((m) => m.to).sort()).toEqual(['ar@overlap.test', 'en@overlap.test']);
    expect(await sends(id)).toHaveLength(2);
  });

  it('an old version is not announced once a newer one is the latest', async () => {
    await publish();
    await publish('2027-03-01.1', { publishedAt: T0, effectiveAt: EFFECTIVE });
    const { id } = await company('stale', managers('stale'));
    await ctx.owner.billingNotice.create({ data: { companyId: id, kind: 'TERMS_CHANGE', key: VERSION, capDay: null, reservedAt: at(-2 * HOUR_MS) } });
    await run();
    // Only the latest version's notice went out.
    expect(sent()).toHaveLength(2);
    const rows = await notices(id);
    expect(rows.find((n) => n.key === VERSION)).toMatchObject({ sentAt: null });
    expect(rows.find((n) => n.key === '2027-03-01.1')).toMatchObject({ sentAt: T0 });
    expect((await sends(id)).map((r) => r.version)).toEqual(['2027-03-01.1', '2027-03-01.1']);
  });

  it('sends nothing from effectiveAt on', async () => {
    await publish();
    const { id } = await company('late', managers('late'), { periodEndsAt: at(60 * DAY_MS) });
    ctx.clock.set(EFFECTIVE);
    await run();
    expect(sent()).toEqual([]);
    expect(await notices(id)).toEqual([]);
    ctx.clock.set(new Date(EFFECTIVE.getTime() - 1));
    await run();
    expect(sent()).toHaveLength(2);
  });

  // Controller ruling (final review I2): the send window is [publishedAt, max(effectiveAt, publishedAt + 14 days)), so a
  // version in effect at once (legal:publish --effective-at now: effectiveAt = publishedAt) or within days is still emailed.
  it('a version in effect at once (--effective-at now) is still emailed, from publishedAt until publishedAt + 14 days', async () => {
    await publish(VERSION, { effectiveAt: T0, isMaterial: false });
    const first = await company('now1', managers('now1'), { periodEndsAt: at(60 * DAY_MS) });
    await run();
    expect(sent().map((m) => m.to).sort()).toEqual(['ar@now1.test', 'en@now1.test']);
    expect((await sends(first.id)).map((r) => r.sendStatus)).toEqual(['SENT', 'SENT']);
    // The email names the day it took effect; minor, so no cancel line.
    const en = fake.sent.find((m) => m.to === 'en@now1.test')!.text;
    expect(en).toContain(`take effect on ${dayInZone(T0, NAIROBI)}`);
    expect(en).not.toContain("If you don't agree");

    // A company whose managers the cron reaches on the last moment of the window is told; one a moment later is not.
    const last = await company('now2', managers('now2'), { periodEndsAt: at(60 * DAY_MS) });
    ctx.clock.set(at(14 * DAY_MS - 1));
    await run();
    expect(sent().map((m) => m.to)).toEqual(expect.arrayContaining(['ar@now2.test', 'en@now2.test']));
    expect(await sends(last.id)).toHaveLength(2);
    fake.sent.length = 0;
    const after = await company('now3', managers('now3'), { periodEndsAt: at(60 * DAY_MS) });
    ctx.clock.set(at(14 * DAY_MS));
    await run();
    expect(sent()).toEqual([]);
    expect(await notices(after.id)).toEqual([]);
    expect(await sends(after.id)).toEqual([]);
  });

  it('a minor version effective in 2 days is emailed until publishedAt + 14 days, past its effectiveAt', async () => {
    await publish(VERSION, { effectiveAt: at(2 * DAY_MS), isMaterial: false });
    const late = await company('near1', managers('near1'), { periodEndsAt: at(60 * DAY_MS) });
    ctx.clock.set(at(10 * DAY_MS));
    await run();
    expect(sent().map((m) => m.to).sort()).toEqual(['ar@near1.test', 'en@near1.test']);
    expect(await sends(late.id)).toHaveLength(2);
    fake.sent.length = 0;
    const closed = await company('near2', managers('near2'), { periodEndsAt: at(60 * DAY_MS) });
    ctx.clock.set(at(14 * DAY_MS));
    await run();
    expect(sent()).toEqual([]);
    expect(await notices(closed.id)).toEqual([]);
  });

  // Final review I3: the runbook's delivery check (legal-publish.md, "Delivery status" step 4), run as written. The
  // owner client is the NON-superuser schema owner (MIGRATION_DATABASE_URL = raseed_owner, NOBYPASSRLS, as in
  // production), not ctx.owner (a superuser): only it shows that FORCE RLS needs the set_config line.
  it('legal-publish.md delivery check: its queries find the sends as the platform role and as raseed_owner under FORCE RLS', async () => {
    await publish();
    const { id } = await company('runbook', managers('runbook'));
    await run();
    const messageId = fake.ids.get('en@runbook.test')!;
    expect(messageId).toEqual(expect.any(String));

    const runbook = readFileSync(join(__dirname, '../../../docs/runbooks/legal-publish.md'), 'utf8');
    expect(runbook).not.toContain('as the schema owner or the platform role');
    const blocks = [...runbook.matchAll(/```sql\r?\n([\s\S]*?)```/g)].map((m) =>
      m[1]!.split(/\r?\n/).map((line) => line.trim().replace(/;$/, '')).filter(Boolean),
    );
    const lookup = blocks.find((b) => b.length === 1 && b[0]!.includes('"providerMessageId" ='))!;
    const scoped = blocks.find((b) => b.some((line) => line.includes("set_config('app.current_company_id'")))!;
    expect(lookup).toBeDefined();
    expect(scoped).toBeDefined();
    expect(scoped[0]).toBe('BEGIN');
    expect(scoped.at(-1)).toBe('COMMIT');

    const platform = new PrismaClient({ datasourceUrl: process.env.PLATFORM_DATABASE_URL });
    const owner = new PrismaClient({ datasourceUrl: process.env.MIGRATION_DATABASE_URL });
    try {
      // As the platform role: the company, by the id Resend shows.
      expect(await platform.$queryRawUnsafe(lookup[0]!.replace("'<email_id from Resend>'", `'${messageId}'`))).toEqual([{ companyId: id }]);
      // As the owner, the statements between BEGIN and COMMIT in one transaction.
      const select = scoped.at(-2)!;
      const rows = await owner.$transaction(async (tx) => {
        let last: unknown = null;
        for (const line of scoped.slice(1, -1)) last = await tx.$queryRawUnsafe(line.replace("'<companyId>'", `'${id}'`));
        return last as { providerMessageId: string | null; sendStatus: string; deliveryStatus: string | null }[];
      });
      expect(rows.map((r) => [r.providerMessageId, r.sendStatus, r.deliveryStatus]).sort()).toEqual(
        [[fake.ids.get('ar@runbook.test'), 'SENT', null], [messageId, 'SENT', null]].sort(),
      );
      // Control: the same SELECT without the set_config line is the zero rows the old page led to.
      expect(await owner.$queryRawUnsafe(select)).toEqual([]);
    } finally {
      await platform.$disconnect();
      await owner.$disconnect();
    }
  });

  it('sends nothing and claims nothing while no email provider is configured', async () => {
    await publish();
    const { id } = await company('noprovider', managers('noprovider'));
    jest.spyOn(ctx.app.get(EmailRegistry), 'provider').mockReturnValue(null);
    await run();
    expect(await sends(id)).toEqual([]);
    expect(await notices(id)).toEqual([]);
  });
});
