import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import request from 'supertest';
import { addCalendarMonths, DAY_MS, jobRunResultSchema, resolveSubscription, UNVERIFIED_TRIAL_DAYS } from '@raseed/shared';
import { AuditService } from '../src/audit/audit.service';
import { resetEnvCache } from '../src/config/env';
import { EmailRegistry } from '../src/email/email.registry';
import { FakeEmailProvider } from '../src/email/fake.provider';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { finish, overrideSubscription, type OverrideArgs, type OverrideDeps } from '../scripts/billing-override';
import { recordRefund } from '../scripts/billing-refund';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { snapshotTenant } from './helpers/tenancy-fixtures';

const TOKEN = `jobs-${'o'.repeat(40)}`;
const REASON = 'pilot extension agreed with the owner';

/**
 * M19 T4 (HANDOVER item 15; rulings M19-e, M19-f; amendment A3; D-180): `billing:override`, the operator's trial, plan and
 * period override. The spawned CLI runs as the operator runs it (tsx, the test database's URLs) and reads the wall
 * clock, so its cases place every date relative to the real now; the in-process cases call the same function with the
 * app's clock. `ctx.owner` (the superuser) only arranges and checks, outside RLS. Each case names the line whose removal
 * turns it red ("RED:").
 */
describe('billing:override (M19 T4)', () => {
  let ctx: TestApp;
  let fake: FakeEmailProvider;
  const saved = { token: process.env.JOBS_TOKEN };
  const apiRoot = join(__dirname, '..');
  const runCli = (args: string[]) =>
    spawnSync(process.execPath, [require.resolve('tsx/cli'), 'scripts/billing-override.ts', ...args], { cwd: apiRoot, env: process.env, encoding: 'utf8', timeout: 120_000 });
  const PASSWORD = 'correct horse battery';
  const email = 'founder@override.test';
  let companyId: string;
  let token: string;
  let nextNumber = 700;
  let nextRef = 1;
  const http = () => request(ctx.app.getHttpServer());
  const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    ctx = await createTestApp();
    const provider = ctx.app.get(EmailRegistry).provider();
    if (!(provider instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
    fake = provider;
  });
  afterAll(async () => {
    if (saved.token === undefined) delete process.env.JOBS_TOKEN;
    else process.env.JOBS_TOKEN = saved.token;
    resetEnvCache();
    await ctx.close();
  });
  beforeEach(async () => {
    await resetDb(ctx);
    fake.sent.length = 0;
    const signup = await http().post('/auth/signup').send({ companyName: 'Override Co', name: 'Founder', email, password: PASSWORD, locale: 'en' }).expect(201);
    companyId = signup.body.company.id;
    token = (await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: 'device-override' }).expect(200)).body.accessToken;
  });

  const sub = () => ctx.owner.subscription.findFirstOrThrow({ where: { companyId } });
  const tenantRows = () => ctx.owner.auditLog.findMany({ where: { companyId, action: 'SUBSCRIPTION_OVERRIDDEN' }, orderBy: { at: 'asc' } });
  const platformRows = () => ctx.owner.platformAuditLog.findMany({ where: { companyId, action: 'SUBSCRIPTION_OVERRIDDEN' }, orderBy: { at: 'asc' } });
  const ok = (run: ReturnType<typeof runCli>) => expect({ status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ status: 0, stderr: '' });
  const refused = (run: ReturnType<typeof runCli>, text: string) => expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 1, stderr: expect.stringContaining(text) });
  const cli = (...args: string[]) => runCli(['--company', companyId, '--reason', REASON, ...args]);

  const deps = (directory?: Pick<PlatformDirectoryService, 'recordPlatformAuditStrict'>): OverrideDeps => {
    const prisma = ctx.app.get(PrismaService);
    return { prisma, audit: new AuditService(prisma), directory: (directory ?? new PlatformDirectoryService(prisma)) as PlatformDirectoryService };
  };
  const override = (args: Partial<OverrideArgs> & Pick<OverrideArgs, 'ops'>, now: Date, directory?: Pick<PlatformDirectoryService, 'recordPlatformAuditStrict'>) =>
    overrideSubscription({ company: companyId, reason: REASON, execute: true, by: 'saif', ...args }, deps(directory), now);

  /** A paid period as a payment leaves it (as billing-refund-cli.e2e-spec.ts): PAID invoice, payment, SUBSCRIPTION_RENEWED. */
  async function paidPeriod(start: Date, interval: 'MONTHLY' | 'ANNUAL', amountKes: number) {
    const end = addCalendarMonths(start, interval === 'ANNUAL' ? 12 : 1);
    const s = await sub();
    const invoice = await ctx.owner.invoice.create({
      data: { companyId, number: nextNumber++, kind: 'SUBSCRIPTION', status: 'PAID', amountKes, paidAt: start, effect: { planId: 'BASIC', interval }, description: 'test period' },
    });
    const payment = await ctx.owner.payment.create({
      data: { companyId, invoiceId: invoice.id, amountKes, method: 'CARD', provider: 'paystack', providerRef: `ovr_${nextRef++}`, paidAt: start },
    });
    await ctx.owner.auditLog.create({
      data: {
        companyId,
        action: 'SUBSCRIPTION_RENEWED',
        entity: 'Subscription',
        entityId: s.id,
        at: start,
        after: { status: 'ACTIVE', planId: 'BASIC', interval, periodStartsAt: start.toISOString(), periodEndsAt: end.toISOString(), invoiceId: invoice.id },
      },
    });
    await ctx.owner.subscription.update({
      where: { companyId },
      data: { status: 'ACTIVE', planId: 'BASIC', interval, trialEndsAt: null, periodStartsAt: start, earlierPeriodStarts: [], periodEndsAt: end, cancelsAt: null, cancelledAt: null },
    });
    return { start, end, paymentId: payment.id };
  }
  const openInvoice = () =>
    ctx.owner.invoice.create({ data: { companyId, number: nextNumber++, kind: 'EXTRA_SEAT', status: 'OPEN', amountKes: 500, effect: {}, description: 'seat' } });

  it('dry run: prints the plan with the local time, and changes nothing, no audit row either', async () => {
    const before = await snapshotTenant(ctx, companyId);
    const run = cli('--trial-days', '7');
    ok(run);
    expect(run.stdout).toContain('DRY RUN');
    expect(run.stdout).toContain('Africa/Nairobi');
    expect(run.stdout).toContain('trialEndsAt:');
    expect(await snapshotTenant(ctx, companyId)).toEqual(before);
    expect(await platformRows()).toEqual([]);
    // RED: `if (!args.execute) return base;` removed in overrideSubscription writes the subscription and both rows.
  });

  it('lapsed trial: --trial-days 7 makes it TRIALING again, one tenant and one platform row, and the next sweep reserves TRIAL_ENDING for the new end', async () => {
    process.env.JOBS_TOKEN = TOKEN;
    resetEnvCache();
    const sweep = async () => {
      const res = await http().post('/jobs/billing-sweep').set('authorization', `Bearer ${TOKEN}`).send({}).expect(200);
      expect(jobRunResultSchema.parse(res.body).nextCursor).toBeNull();
    };
    const firstEnd = (await sub()).trialEndsAt!;
    // The trial lapses, and a sweep writes READ_ONLY through (SubscriptionService.current).
    ctx.clock.set(new Date(firstEnd.getTime() + DAY_MS));
    await sweep();
    expect((await sub()).status).toBe('READ_ONLY');

    const now = ctx.clock.now();
    const done = await override({ ops: [{ kind: 'trialDays', days: 7 }] }, now);
    expect(done).toMatchObject({ executed: true, platformAudit: 'written', after: { status: 'TRIALING' } });
    const newEnd = new Date(now.getTime() + 7 * DAY_MS);
    expect(await sub()).toMatchObject({ status: 'TRIALING', trialEndsAt: newEnd, graceEndsAt: null });
    expect(resolveSubscription(await sub(), now).status).toBe('TRIALING');
    // RED: drop `set.status = 'TRIALING'` in planOverride: the row stays READ_ONLY (only a payment leaves it).
    expect(await tenantRows()).toHaveLength(1);
    expect(await platformRows()).toHaveLength(1);

    // The sent-log key is the trial end (billing-sweep.ts dueReminders), so the new end gets its own reminder.
    ctx.clock.set(new Date(newEnd.getTime() - DAY_MS));
    await sweep();
    const notices = await ctx.owner.billingNotice.findMany({ where: { companyId, kind: 'TRIAL_ENDING' } });
    expect(notices.map((n) => n.key)).toContain(newEnd.toISOString());
  });

  it('fix round 1 (I1): a revival from READ_ONLY resets the export flags (one export per lapse, as a paid renewal does)', async () => {
    const firstEnd = (await sub()).trialEndsAt!;
    const servedAt = new Date(firstEnd.getTime() + DAY_MS);
    // The trial lapsed, the company asked for its export and the platform served it.
    await ctx.owner.subscription.update({ where: { companyId }, data: { status: 'READ_ONLY', exportRequestedAt: servedAt, exportUsed: true } });
    const now = new Date(firstEnd.getTime() + 2 * DAY_MS);
    const done = await override({ ops: [{ kind: 'trialDays', days: 14 }] }, now);
    expect(done).toMatchObject({ resetsExport: true, after: { status: 'TRIALING' } });
    expect(await sub()).toMatchObject({ status: 'TRIALING', exportRequestedAt: null, exportUsed: false });
    const [row] = await tenantRows();
    expect(row).toMatchObject({ before: { status: 'READ_ONLY', exportRequestedAt: servedAt.toISOString(), exportUsed: true }, after: { status: 'TRIALING', exportRequestedAt: null, exportUsed: false } });
    // RED: drop the `set.exportRequestedAt = null; set.exportUsed = false;` block in planOverride: the flags stay
    // set, and the next lapse answers EXPORT_ALREADY_USED.
  });

  it('refuses CANCELLED (stored, or a scheduled cancel past its date): subscription, audit and invoices unchanged', async () => {
    const p = await paidPeriod(new Date(Date.now() - 40 * DAY_MS), 'ANNUAL', 120_000);
    await openInvoice();
    await ctx.owner.subscription.update({ where: { companyId }, data: { status: 'CANCELLED', cancelledAt: new Date(Date.now() - DAY_MS) } });
    const before = await snapshotTenant(ctx, companyId);
    refused(cli('--period-ends', new Date(p.end.getTime() + 30 * DAY_MS).toISOString(), '--execute'), 'refusing: CANCELLED');
    refused(cli('--plan', 'ENTERPRISE', '--execute'), 'refusing: CANCELLED');
    expect(await snapshotTenant(ctx, companyId)).toEqual(before);

    // Stored ACTIVE, but the scheduled cancel took effect yesterday: resolves CANCELLED.
    await ctx.owner.subscription.update({ where: { companyId }, data: { status: 'ACTIVE', periodEndsAt: new Date(Date.now() - DAY_MS), cancelsAt: new Date(Date.now() - DAY_MS) } });
    const before2 = await snapshotTenant(ctx, companyId);
    await expect(override({ ops: [{ kind: 'period', until: new Date(Date.now() + 30 * DAY_MS) }] }, new Date())).rejects.toThrow('refusing: CANCELLED');
    expect(await snapshotTenant(ctx, companyId)).toEqual(before2);
    expect(await platformRows()).toEqual([]);
    // RED: remove rule 3 (the CANCELLED return in planOverride): the period op sets ACTIVE and the rows are written.
  });

  it('refuses NO_SUBSCRIPTION (rule 1): nothing is written', async () => {
    await ctx.owner.subscription.delete({ where: { companyId } });
    const before = await snapshotTenant(ctx, companyId);
    await expect(override({ ops: [{ kind: 'trialDays', days: 3 }] }, new Date())).rejects.toThrow('refusing: NO_SUBSCRIPTION');
    expect(await snapshotTenant(ctx, companyId)).toEqual(before);
    expect(await platformRows()).toEqual([]);
    // RED: drop the `if (!sub) throw refusal('NO_SUBSCRIPTION')` line: planOverride reads a null row and throws a TypeError.
  });

  it('moves a scheduled cancel: POST /billing/cancel, then --period-ends: cancelsAt === periodEndsAt === until', async () => {
    const p = await paidPeriod(new Date(Date.now() - 40 * DAY_MS), 'ANNUAL', 120_000);
    await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
    const scheduled = await sub();
    expect(scheduled.cancelsAt).toEqual(p.end);
    const until = new Date(p.end.getTime() + 45 * DAY_MS);
    await override({ ops: [{ kind: 'period', until }] }, new Date());
    const s = await sub();
    expect(s).toMatchObject({ status: 'ACTIVE', periodEndsAt: until, cancelsAt: until, cancelledAt: scheduled.cancelledAt, periodStartsAt: p.start, interval: 'ANNUAL' });
    // RED: drop `if (row.cancelsAt !== null) set.cancelsAt = op.until;`: cancelsAt stays at p.end, before the new end.
  });

  it('refuses a shorter period (PERIOD_SHORTENS) unless --allow-shorten', async () => {
    const p = await paidPeriod(new Date(Date.now() - 40 * DAY_MS), 'ANNUAL', 120_000);
    const shorter = new Date(p.end.getTime() - 30 * DAY_MS);
    const before = await snapshotTenant(ctx, companyId);
    refused(cli('--period-ends', shorter.toISOString(), '--execute'), 'refusing: PERIOD_SHORTENS');
    expect(await snapshotTenant(ctx, companyId)).toEqual(before);
    ok(cli('--period-ends', shorter.toISOString(), '--allow-shorten', '--execute'));
    expect((await sub()).periodEndsAt).toEqual(shorter);
    // RED: remove the PERIOD_SHORTENS return in planOverride: the first run commits.
  });

  it('a plan downgrade that does not fit is refused with the details; nothing is written; an upgrade goes through (control)', async () => {
    await ctx.owner.subscription.update({ where: { companyId }, data: { planId: 'PROFESSIONAL' } });
    for (const name of ['Site B', 'Site C']) await ctx.owner.project.create({ data: { companyId, name } });
    const before = await snapshotTenant(ctx, companyId);
    const run = cli('--plan', 'BASIC', '--execute');
    refused(run, 'refusing: PLAN_DOES_NOT_FIT');
    expect(run.stderr).toContain('"maxProjects":1');
    expect(await snapshotTenant(ctx, companyId)).toEqual(before);
    expect(await platformRows()).toEqual([]);
    ok(cli('--plan', 'ENTERPRISE', '--execute'));
    expect((await sub()).planId).toBe('ENTERPRISE');
    // RED: remove the `downgradeFit` refusal in overrideSubscription: BASIC is written over two active projects (signup creates none).
  });

  it('a plan op voids the open invoices (reason OVERRIDDEN); the tenant row has no reason or operator, the platform row has both', async () => {
    await paidPeriod(new Date(Date.now() - 40 * DAY_MS), 'ANNUAL', 120_000);
    const open = await openInvoice();
    const done = await override({ ops: [{ kind: 'plan', planId: 'ENTERPRISE' }] }, new Date());
    expect(done).toMatchObject({ voidedInvoices: 1, platformAudit: 'written' });
    expect(await ctx.owner.invoice.findUniqueOrThrow({ where: { id: open.id } })).toMatchObject({ status: 'VOID' });
    const voided = await ctx.owner.auditLog.findFirstOrThrow({ where: { companyId, action: 'INVOICE_VOIDED', entityId: open.id } });
    expect(voided).toMatchObject({ actorId: null, after: { status: 'VOID', reason: 'OVERRIDDEN' } });
    // RED: drop the void loop: the invoice stays OPEN.

    const [row, ...more] = await tenantRows();
    expect(more).toEqual([]);
    expect(row).toMatchObject({ actorId: null, entity: 'Subscription', before: { planId: 'BASIC' }, after: { planId: 'ENTERPRISE', via: 'cli', ops: [{ kind: 'plan', planId: 'ENTERPRISE' }] } });
    expect(row!.after).not.toHaveProperty('reason');
    expect(row!.after).not.toHaveProperty('by');
    expect(JSON.stringify(row)).not.toContain(REASON);
    const [platform] = await platformRows();
    expect(platform).toMatchObject({ platformAdminId: null, details: { via: 'cli', by: 'saif', reason: REASON, voidedInvoices: 1, ops: [{ kind: 'plan', planId: 'ENTERPRISE' }] } });
    // RED: put `by`/`reason` back in the tenant row's `after` (the brief's first draft): the not.toHaveProperty lines fail.
  });

  it('a trial extension voids nothing (A3)', async () => {
    const open = await openInvoice();
    const done = await override({ ops: [{ kind: 'trialDays', days: 5 }] }, new Date());
    expect(done).toMatchObject({ voidedInvoices: 0, openInvoices: 1, voidsInvoices: false });
    expect(await ctx.owner.invoice.findUniqueOrThrow({ where: { id: open.id } })).toMatchObject({ status: 'OPEN' });
    expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'INVOICE_VOIDED' } })).toBe(0);
    // RED: void for every op (`voids` true): the invoice is VOID.
  });

  it('refund after --period-ends (Review Focus 2): the billing:refund amount for the latest payment is the same before and after', async () => {
    const now = new Date();
    const p = await paidPeriod(new Date(now.getTime() - 40 * DAY_MS), 'ANNUAL', 120_000);
    const refundDry = async () =>
      (await recordRefund({ company: companyId, reason: 'FORGOT_TO_CANCEL', execute: false, by: 'test' }, { prisma: ctx.app.get(PrismaService), audit: new AuditService(ctx.app.get(PrismaService)) }, now))
        .defaultKes;
    const before = await refundDry();
    expect(before).toBe(100_000); // 10 of 12 months unused
    // More than a month granted past the paid end.
    await override({ ops: [{ kind: 'period', until: new Date(p.end.getTime() + 45 * DAY_MS) }] }, now);
    expect(await refundDry()).toBe(before);
    // RED: billing-refund.ts counts the months to `current.end` (the end on record) instead of `paidUntil`: 12 of 12
    // months come out unused and the default rises to 120,000.
  });

  it('a lapsed paid period revived by --period-ends still has no refund default (its paid end has passed)', async () => {
    const now = new Date();
    await paidPeriod(new Date(now.getTime() - 50 * DAY_MS), 'MONTHLY', 10_000);
    const refundDry = async () =>
      (await recordRefund({ company: companyId, reason: 'FORGOT_TO_CANCEL', execute: false, by: 'test' }, { prisma: ctx.app.get(PrismaService), audit: new AuditService(ctx.app.get(PrismaService)) }, now))
        .defaultKes;
    expect(await refundDry()).toBeNull();
    await override({ ops: [{ kind: 'period', until: new Date(now.getTime() + 20 * DAY_MS) }] }, now);
    expect((await sub()).status).toBe('ACTIVE');
    expect(await refundDry()).toBeNull();
    // RED: the same `paidUntil` line: the revived period reads IN_PROGRESS to the granted end, 1 of 1 month unused,
    // KES 10,000 offered.
  });

  it('verify after a 30-day grant keeps the grant (auth.service restoreTrial keeps a later trialEndsAt)', async () => {
    const now = new Date();
    const grant = new Date(now.getTime() + 30 * DAY_MS);
    await override({ ops: [{ kind: 'trial', until: grant }] }, now);
    const link = fake.sent.map((m) => /\/verify-email\?token=([A-Za-z0-9_-]+)/.exec(m.text)).find((m) => m !== null);
    expect(link).toBeDefined();
    expect((await http().post('/auth/verify-email').send({ token: link![1] }).expect(200)).body).toMatchObject({ verified: true });
    expect(await sub()).toMatchObject({ status: 'TRIALING', trialEndsAt: grant });
    expect(UNVERIFIED_TRIAL_DAYS).toBeLessThan(30);
    // RED: restoreTrial writing `restored` (creation + 7 days) unconditionally shortens the grant.
  });

  it('platform write fails: the change and the tenant row are committed, and the exit path reports it (M19-f)', async () => {
    const failing = { recordPlatformAuditStrict: () => Promise.reject(new Error('platform store down')) };
    const now = new Date();
    const done = await override({ ops: [{ kind: 'trialDays', days: 3 }] }, now, failing);
    expect(done).toMatchObject({ executed: true, platformAudit: 'failed' });
    expect(await tenantRows()).toHaveLength(1);
    expect(await platformRows()).toEqual([]);
    expect(finish(done, now).error).toContain('committed; platform audit row not written');
    // RED: overrideSubscription swallowing the failure as 'written' (or recordPlatformAudit, the lenient write) leaves
    // `error` null.
  });
});
