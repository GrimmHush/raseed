import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import request from 'supertest';
import { addCalendarMonths, DAY_MS, ERROR_CODES, Role, type RefundEndAccess, type RefundReason } from '@raseed/shared';
import { AuditService } from '../src/audit/audit.service';
import { BillingService } from '../src/billing/billing.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { formatRefund, parseArgs, recordRefund, type RefundArgs, type RefundDeps } from '../scripts/billing-refund';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { snapshotTenant } from './helpers/tenancy-fixtures';

/**
 * M17c (P5, P9, T8, C8): `billing:refund`, one refund of one payment as a `payment_refunds` row. The spawned CLI runs
 * as the operator runs it (tsx, the test database's URLs; `@raseed/shared` from its build), so it reads the wall clock:
 * every period is placed relative to the real now. A start 40 days back has always begun two calendar months
 * (31 < 40 < 59). `ctx.owner` (the superuser) only arranges and checks, outside RLS.
 */
describe('billing:refund (M17c)', () => {
  let ctx: TestApp;
  const apiRoot = join(__dirname, '..');
  const runCli = (args: string[]) =>
    spawnSync(process.execPath, [require.resolve('tsx/cli'), 'scripts/billing-refund.ts', ...args], { cwd: apiRoot, env: process.env, encoding: 'utf8', timeout: 120_000 });
  const PASSWORD = 'correct horse battery';
  let companyId: string;
  let token: string;
  let founderId: string;
  let nextNumber = 900;
  let nextRef = 1;

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await resetDb(ctx);
    const email = 'founder@refund.test';
    const http = () => request(ctx.app.getHttpServer());
    const signup = await http().post('/auth/signup').send({ companyName: 'Refund Co', name: 'Founder', email, password: PASSWORD, locale: 'en' }).expect(201);
    companyId = signup.body.company.id;
    founderId = signup.body.user.id;
    token = (await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: 'device-refund' }).expect(200)).body.accessToken;
  });

  const sub = () => ctx.owner.subscription.findFirstOrThrow({ where: { companyId } });
  const refunds = () => ctx.owner.paymentRefund.findMany({ where: { companyId }, orderBy: { at: 'asc' } });
  const auditRows = () => ctx.owner.auditLog.findMany({ where: { companyId, action: 'SUBSCRIPTION_REFUND_RECORDED' }, orderBy: { at: 'asc' } });
  const cli = (reason: string, ...extra: string[]) => runCli(['--company', companyId, '--reason', reason, ...extra]);
  const ok = (run: ReturnType<typeof runCli>) => expect({ status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ status: 0, stderr: '' });
  const refused = (run: ReturnType<typeof runCli>, text: string) => expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 1, stderr: expect.stringContaining(text) });

  /** A paid period as a payment leaves it: a PAID SUBSCRIPTION invoice, its payment, and the SUBSCRIPTION_RENEWED row. */
  async function paidPeriod(start: Date, interval: 'MONTHLY' | 'ANNUAL', amountKes: number, paidKes = amountKes) {
    const end = addCalendarMonths(start, interval === 'ANNUAL' ? 12 : 1);
    const s = await sub();
    const paidAt = start.getTime() <= Date.now() ? start : new Date(Date.now() - 60_000);
    const invoice = await ctx.owner.invoice.create({
      data: { companyId, number: nextNumber++, kind: 'SUBSCRIPTION', status: 'PAID', amountKes, paidAt, effect: { planId: 'BASIC', interval }, description: 'test period' },
    });
    const payment = await ctx.owner.payment.create({
      data: { companyId, invoiceId: invoice.id, amountKes: paidKes, method: 'CARD', provider: 'paystack', providerRef: `ref_${nextRef++}`, paidAt },
    });
    await ctx.owner.auditLog.create({
      data: {
        companyId,
        action: 'SUBSCRIPTION_RENEWED',
        entity: 'Subscription',
        entityId: s.id,
        at: paidAt,
        after: { status: 'ACTIVE', planId: 'BASIC', interval, periodStartsAt: start.toISOString(), periodEndsAt: end.toISOString(), invoiceId: invoice.id },
      },
    });
    return { start, end, invoiceId: invoice.id, paymentId: payment.id };
  }
  /** The subscription row after these periods were paid, in order. */
  const activeOn = (periods: { start: Date; end: Date }[], interval: 'MONTHLY' | 'ANNUAL', cancelledAt: Date | null = null) =>
    ctx.owner.subscription.update({
      where: { companyId },
      data: {
        status: 'ACTIVE',
        planId: 'BASIC',
        interval,
        trialEndsAt: null,
        periodStartsAt: periods[periods.length - 1]!.start,
        earlierPeriodStarts: periods.slice(0, -1).map((p) => p.start),
        periodEndsAt: periods[periods.length - 1]!.end,
        cancelsAt: cancelledAt ? periods[periods.length - 1]!.end : null,
        cancelledAt,
      },
    });
  const fortyDaysAgo = () => new Date(Date.now() - 40 * DAY_MS);
  /** A material version published 10 days ago, in effect `inDays` from now (CHECK: effectiveAt >= publishedAt + 30 d). */
  const publishMaterial = (inDays = 25) => {
    const effectiveAt = new Date(Date.now() + inDays * DAY_MS);
    return ctx.owner.termsVersion.create({
      data: {
        version: '2026-12-01',
        publishedAt: new Date(Math.min(Date.now() - DAY_MS, effectiveAt.getTime() - 30 * DAY_MS)),
        effectiveAt,
        isMaterial: true,
        summaryEn: 'en',
        summaryAr: 'ar',
        bodyEn: '# en',
        bodyAr: '# ar',
        createdBy: 'test',
      },
    });
  };

  describe('the CLI as the operator runs it', () => {
    it('a dry run prints the payment, the unused months and the KES, and writes nothing', async () => {
      await publishMaterial();
      const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
      await activeOn([p], 'ANNUAL', new Date(Date.now() - DAY_MS));
      const before = await snapshotTenant(ctx, companyId);
      const run = cli('TERMS_CHANGE', '--end-access', 'month-end');
      ok(run);
      expect(run.stdout).toContain(`Payment ${p.paymentId}`);
      expect(run.stdout).toContain('CARD paystack ref_');
      expect(run.stdout).toContain('10 of 12 months unused');
      expect(run.stdout).toContain('Refund: KES 100000.');
      expect(run.stdout).toContain('Terms: version 2026-12-01');
      expect(run.stdout).toContain('DRY RUN');
      expect(await snapshotTenant(ctx, companyId)).toEqual(before);
    });

    it('--execute records the refund row and the audit row; a repeat is refused, and --override-note lets a second refund through, capped', async () => {
      await publishMaterial();
      const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
      await activeOn([p], 'ANNUAL', new Date(Date.now() - DAY_MS));
      const s0 = await sub();
      // C1: period-end and none are refused for a refund of unused months; month-end ends access where the months start.
      refused(cli('TERMS_CHANGE', '--end-access', 'period-end', '--execute', '--expect-kes', '100000'), 'use --end-access month-end');
      refused(cli('TERMS_CHANGE', '--end-access', 'none', '--execute', '--expect-kes', '100000'), 'use --end-access month-end');
      ok(cli('TERMS_CHANGE', '--end-access', 'month-end', '--execute', '--expect-kes', '100000', '--paystack-ref', 'rf_test_123', '--by', 'saif'));
      const [row, ...more] = await refunds();
      expect(more).toEqual([]);
      expect(row).toMatchObject({ paymentId: p.paymentId, amountKes: 100_000, reason: 'TERMS_CHANGE', endAccess: 'MONTH_END', providerRef: 'rf_test_123', recordedBy: 'cli:saif', note: null, overrideNote: null });
      // Two months started: the paid time and the cancel move to the end of the second month; the cancel time is kept.
      const cut = addCalendarMonths(p.start, 2);
      expect(await sub()).toMatchObject({ periodEndsAt: cut, cancelsAt: cut, cancelledAt: s0.cancelledAt });
      expect((await auditRows())[0]).toMatchObject({ actorId: null, entityId: s0.id, after: { refundId: row!.id, paymentId: p.paymentId, reason: 'TERMS_CHANGE', amountKes: 100_000, endAccess: 'MONTH_END', termsVersion: '2026-12-01' } });

      // A repeat (any reason) is refused in the dry run and the execute alike.
      const before = await snapshotTenant(ctx, companyId);
      for (const reason of ['TERMS_CHANGE', 'NOT_AS_PROMISED']) {
        refused(cli(reason, '--payment', p.paymentId, '--amount-kes', '100', '--note', 'again', '--end-access', 'none'), 'already has 1 refund(s) totalling KES 100000');
      }
      refused(cli('TERMS_CHANGE', '--end-access', 'none', '--execute', '--expect-kes', '100000'), '--override-note');
      expect(await snapshotTenant(ctx, companyId)).toEqual(before);

      // The override with no amount: the 10 unused months were refunded already, so the rule offers nothing more.
      const again = cli('TERMS_CHANGE', '--override-note', 'second look', '--end-access', 'month-end');
      ok(again);
      expect(again.stdout).toContain('Default: no amount');
      expect(again.stdout).toContain('Left: KES 20000.');
      // The override: the cap still holds (20,000 left), then a second refund within it goes through.
      refused(
        cli('WRONG_PLAN', '--payment', p.paymentId, '--amount-kes', '20001', '--note', 'goodwill', '--override-note', 'second refund agreed', '--end-access', 'none'),
        'more than what is left of payment',
      );
      ok(cli('WRONG_PLAN', '--payment', p.paymentId, '--amount-kes', '20000', '--note', 'goodwill', '--override-note', 'second refund agreed', '--end-access', 'none', '--execute', '--expect-kes', '20000'));
      expect((await refunds()).map((r) => [r.amountKes, r.note, r.overrideNote])).toEqual([
        [100_000, null, null],
        [20_000, 'goodwill', 'second refund agreed'],
      ]);
      refused(cli('WRONG_PLAN', '--payment', p.paymentId, '--amount-kes', '1', '--note', 'x', '--override-note', 'third', '--end-access', 'none'), 'refunded in full');
    });

    it('TERMS_CHANGE reads the latest MATERIAL version: a newer minor version still ahead does not reopen the window', async () => {
      const version = (v: string, publishedDaysAgo: number, effectiveInDays: number, isMaterial: boolean) =>
        ctx.owner.termsVersion.create({
          data: {
            version: v,
            publishedAt: new Date(Date.now() - publishedDaysAgo * DAY_MS),
            effectiveAt: new Date(Date.now() + effectiveInDays * DAY_MS),
            isMaterial,
            summaryEn: 'en',
            summaryAr: 'ar',
            bodyEn: '# en',
            bodyAr: '# ar',
            createdBy: 'test',
          },
        });
      await version('2026-10-01', 60, -20, true); // material, in effect 20 days ago
      await version('2026-12-01', 1, 10, false); // minor, still ahead
      const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
      await activeOn([p], 'ANNUAL', new Date(Date.now() - DAY_MS)); // cancelled yesterday: after the material change
      refused(cli('TERMS_CHANGE', '--end-access', 'none'), 'version 2026-10-01');
    });

    it('a custom amount without --note is refused; --execute needs --end-access and --expect-kes; nothing changes', async () => {
      const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
      await activeOn([p], 'ANNUAL');
      const before = await snapshotTenant(ctx, companyId);
      refused(cli('NOT_AS_PROMISED', '--amount-kes', '5000', '--end-access', 'none'), 'needs --note');
      refused(cli('NOT_AS_PROMISED', '--amount-kes', '5000', '--note', 'app down a week', '--execute', '--expect-kes', '5000'), '--end-access');
      refused(cli('NOT_AS_PROMISED', '--amount-kes', '5000', '--note', 'app down a week', '--end-access', 'none', '--execute'), '--expect-kes');
      refused(cli('NOT_AS_PROMISED', '--amount-kes', '5000', '--note', 'app down a week', '--end-access', 'sometime'), '--end-access must be');
      refused(cli('NOT_AS_PROMISED', '--amount', '5000'), 'unknown argument');
      expect(await snapshotTenant(ctx, companyId)).toEqual(before);
    });
  });

  describe('in-process (the same function the CLI runs)', () => {
    const deps = (material: RefundDeps['material'] = null): RefundDeps => {
      const prisma = ctx.app.get(PrismaService);
      return { prisma, audit: new AuditService(prisma), material };
    };
    const run = (args: Partial<RefundArgs> & { reason: RefundReason }, opts: { now?: Date; material?: RefundDeps['material'] } = {}) =>
      recordRefund({ company: companyId, execute: false, by: 'test', ...args }, deps(opts.material ?? null), opts.now ?? new Date());
    const exec = (args: Partial<RefundArgs> & { reason: RefundReason; endAccess: RefundEndAccess; expectKes: number }, opts: { now?: Date; material?: RefundDeps['material'] } = {}) =>
      run({ ...args, execute: true }, opts);
    const material = (inDays: number) => ({ version: '2026-12-01', effectiveAt: new Date(Date.now() + inDays * DAY_MS) });

    describe('--end-access', () => {
      it('now: the paid time and the cancel become now, open invoices are voided, the company is CANCELLED', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL');
        const open = await ctx.owner.invoice.create({ data: { companyId, number: nextNumber++, kind: 'EXTRA_SEAT', status: 'OPEN', amountKes: 500, effect: {}, description: 'seat' } });
        const now = new Date();
        const done = await exec({ reason: 'NOT_AS_PROMISED', amountKes: 100_000, note: 'never worked', endAccess: 'NOW', expectKes: 100_000 }, { now });
        expect(done).toMatchObject({ executed: true, amountKes: 100_000, voidedInvoices: 1 });
        const s = await sub();
        expect(s).toMatchObject({ periodEndsAt: now, cancelsAt: now, cancelledAt: now, periodStartsAt: p.start, earlierPeriodStarts: [] });
        expect(await ctx.owner.invoice.findUniqueOrThrow({ where: { id: open.id } })).toMatchObject({ status: 'VOID' });
        const summary = await request(ctx.app.getHttpServer()).get('/billing/summary').set('Authorization', `Bearer ${token}`).expect(200);
        expect(summary.body.subscription.status).toBe('CANCELLED');
      });

      it('period-end: a cancel is scheduled at the end of the paid time when none is', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL');
        const now = new Date();
        const done = await exec({ reason: 'NOT_AS_PROMISED', amountKes: 10_000, note: 'outage', endAccess: 'PERIOD_END', expectKes: 10_000 }, { now });
        expect(done.subscription.changed).toBe(true);
        expect(await sub()).toMatchObject({ periodEndsAt: p.end, cancelsAt: p.end, cancelledAt: now });
      });

      it('none: the subscription and the open invoices are left as they are (a goodwill refund)', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL');
        const open = await ctx.owner.invoice.create({ data: { companyId, number: nextNumber++, kind: 'EXTRA_SEAT', status: 'OPEN', amountKes: 500, effect: {}, description: 'seat' } });
        const s0 = await sub();
        const done = await exec({ reason: 'NOT_AS_PROMISED', amountKes: 60_000, note: 'half back', endAccess: 'NONE', expectKes: 60_000 });
        expect(done).toMatchObject({ executed: true, voidedInvoices: 0, subscription: { changed: false } });
        expect(await sub()).toEqual(s0);
        expect(await ctx.owner.invoice.findUniqueOrThrow({ where: { id: open.id } })).toMatchObject({ status: 'OPEN' });
        expect((await refunds())[0]).toMatchObject({ amountKes: 60_000, endAccess: 'NONE', note: 'half back' });
      });

      it.each<RefundEndAccess>(['NONE', 'PERIOD_END', 'NOW', 'MONTH_END'])('%s: a prepaid period refunded in full stops counting as paid', async (endAccess) => {
        const year = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        const next = await paidPeriod(year.end, 'MONTHLY', 10_000);
        await activeOn([year, next], 'MONTHLY');
        const now = new Date();
        const dry = await run({ reason: 'FORGOT_TO_CANCEL', endAccess }, { now });
        expect(dry).toMatchObject({ rule: 'PREPAID_FULL', defaultKes: 10_000, amountKes: 10_000, payment: { id: next.paymentId }, subscription: { droppedPrepaid: true } });
        await exec({ reason: 'FORGOT_TO_CANCEL', endAccess, expectKes: 10_000 }, { now });
        const s = await sub();
        expect(s).toMatchObject({ interval: 'ANNUAL', periodStartsAt: year.start, earlierPeriodStarts: [] });
        if (endAccess === 'NOW') expect(s).toMatchObject({ periodEndsAt: now, cancelsAt: now });
        else if (endAccess === 'MONTH_END') expect(s).toMatchObject({ periodEndsAt: addCalendarMonths(year.start, 2), cancelsAt: addCalendarMonths(year.start, 2) });
        else expect(s).toMatchObject({ periodEndsAt: year.end, cancelsAt: endAccess === 'PERIOD_END' ? year.end : null });
      });

      it('a prepaid period refunded only in part still counts; one with a later prepaid period after it is refused', async () => {
        const year = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        const m1 = await paidPeriod(year.end, 'MONTHLY', 10_000);
        const m2 = await paidPeriod(m1.end, 'MONTHLY', 10_000);
        await activeOn([year, m1, m2], 'MONTHLY');
        await expect(run({ reason: 'FORGOT_TO_CANCEL', payment: m1.paymentId, endAccess: 'NONE' })).rejects.toThrow('refund that later period first');
        const s0 = await sub();
        await exec({ reason: 'WRONG_PLAN', payment: m1.paymentId, amountKes: 4_000, note: 'part', endAccess: 'NONE', expectKes: 4_000 });
        expect(await sub()).toEqual(s0);
      });
    });

    describe('TERMS_CHANGE eligibility (T8)', () => {
      it('an annual customer whose cancel was before effectiveAt: the unused whole months', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL', new Date(Date.now() - DAY_MS));
        const done = await run({ reason: 'TERMS_CHANGE' }, { material: material(20) });
        expect(done).toMatchObject({ rule: 'UNUSED_MONTHS', defaultKes: 100_000, period: { state: 'IN_PROGRESS', unusedMonths: 10, monthsInPeriod: 12 } });
        expect(formatRefund(done)).toContain('10 of 12 months unused');
      });

      it('refused for a MONTHLY period in progress, even with an annual period prepaid after it', async () => {
        const month = await paidPeriod(new Date(Date.now() - 10 * DAY_MS), 'MONTHLY', 10_000);
        await activeOn([month], 'MONTHLY', new Date(Date.now() - DAY_MS));
        await expect(run({ reason: 'TERMS_CHANGE' }, { material: material(20) })).rejects.toThrow('MONTHLY');
        const year = await paidPeriod(month.end, 'ANNUAL', 120_000);
        await activeOn([month, year], 'ANNUAL', new Date(Date.now() - DAY_MS));
        await expect(run({ reason: 'TERMS_CHANGE' }, { material: material(20) })).rejects.toThrow('MONTHLY');
      });

      it('refused once effectiveAt has passed: a cancel at or after it', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        const cancelledAt = new Date(Date.now() - 2 * DAY_MS);
        await activeOn([p], 'ANNUAL', cancelledAt);
        await expect(run({ reason: 'TERMS_CHANGE' }, { material: { version: '2026-12-01', effectiveAt: cancelledAt } })).rejects.toThrow('continued on the new terms');
        // Control: one millisecond later, the same cancel was before it.
        await expect(run({ reason: 'TERMS_CHANGE' }, { material: { version: '2026-12-01', effectiveAt: new Date(cancelledAt.getTime() + 1) } })).resolves.toMatchObject({ defaultKes: 100_000 });
        // A cancel the command would record now, after effectiveAt, is refused too.
        await ctx.owner.subscription.update({ where: { companyId }, data: { cancelsAt: null, cancelledAt: null } });
        await expect(run({ reason: 'TERMS_CHANGE', endAccess: 'MONTH_END' }, { material: material(-1) })).rejects.toThrow('continued on the new terms');
      });

      it('with no cancel scheduled: refused unless this command records it (now or month-end) before effectiveAt', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL');
        await expect(run({ reason: 'TERMS_CHANGE' }, { material: material(20) })).rejects.toThrow('none is scheduled');
        await expect(run({ reason: 'TERMS_CHANGE', endAccess: 'NONE' }, { material: material(20) })).rejects.toThrow('none is scheduled');
        const now = new Date();
        await exec({ reason: 'TERMS_CHANGE', endAccess: 'MONTH_END', expectKes: 100_000 }, { now, material: material(20) });
        expect(await sub()).toMatchObject({ periodEndsAt: addCalendarMonths(p.start, 2), cancelsAt: addCalendarMonths(p.start, 2), cancelledAt: now });
      });

      it('refused with no material version published', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL', new Date(Date.now() - DAY_MS));
        await expect(run({ reason: 'TERMS_CHANGE' }, { material: null })).rejects.toThrow('material terms version');
      });
    });

    describe('defaults and refusals', () => {
      it('FORGOT_TO_CANCEL on the period in progress while a prepaid period follows: no default (refund the prepaid payment)', async () => {
        const year = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        const next = await paidPeriod(year.end, 'ANNUAL', 120_000);
        await activeOn([year, next], 'ANNUAL');
        const dry = await run({ reason: 'FORGOT_TO_CANCEL', payment: year.paymentId });
        expect(dry).toMatchObject({ rule: 'PREPAID_ONLY', defaultKes: null, amountKes: null });
        await expect(exec({ reason: 'FORGOT_TO_CANCEL', payment: year.paymentId, endAccess: 'NONE', expectKes: 1 })).rejects.toThrow('gives no default amount');
        // The latest subscription payment is the prepaid one, refunded in full by default.
        expect(await run({ reason: 'FORGOT_TO_CANCEL' })).toMatchObject({ rule: 'PREPAID_FULL', defaultKes: 120_000, payment: { id: next.paymentId } });
      });

      it('NOT_AS_PROMISED has no default; a monthly month in progress has nothing unused', async () => {
        const month = await paidPeriod(new Date(Date.now() - 10 * DAY_MS), 'MONTHLY', 10_000);
        await activeOn([month], 'MONTHLY');
        expect(await run({ reason: 'NOT_AS_PROMISED' })).toMatchObject({ rule: 'NONE', defaultKes: null, remainingKes: 10_000 });
        expect(await run({ reason: 'FORGOT_TO_CANCEL' })).toMatchObject({ rule: 'UNUSED_MONTHS', defaultKes: null });
      });

      it('--expect-kes must equal the amount; a dry run writes nothing', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL', new Date(Date.now() - DAY_MS));
        const before = await snapshotTenant(ctx, companyId);
        await expect(exec({ reason: 'TERMS_CHANGE', endAccess: 'NOW', expectKes: 110_000 }, { material: material(20) })).rejects.toThrow('does not match the refund KES 100000');
        for (const endAccess of ['NOW', 'MONTH_END'] as const) await run({ reason: 'TERMS_CHANGE', endAccess }, { material: material(20) });
        for (const endAccess of ['PERIOD_END', 'NONE'] as const) await expect(run({ reason: 'TERMS_CHANGE', endAccess }, { material: material(20) })).rejects.toThrow('must stop');
        expect(await snapshotTenant(ctx, companyId)).toEqual(before);
      });

      it('the database trigger holds the cap too (P9), even for a row written past the command', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL');
        await exec({ reason: 'NOT_AS_PROMISED', amountKes: 120_000, note: 'all back', endAccess: 'NONE', expectKes: 120_000 });
        await expect(
          ctx.owner.paymentRefund.create({ data: { companyId, paymentId: p.paymentId, amountKes: 1, reason: 'WRONG_PLAN', endAccess: 'NONE', recordedBy: 'test' } }),
        ).rejects.toThrow(/past its 120000 KES/);
        // The endAccess CHECK (fix round 1 migration): MONTH_END is a value; anything else is refused.
        const other = await ctx.owner.payment.create({ data: { companyId, invoiceId: p.invoiceId, amountKes: 500, method: 'MPESA', paidAt: new Date() } });
        const row = (endAccess: string) => ctx.owner.paymentRefund.create({ data: { companyId, paymentId: other.id, amountKes: 1, reason: 'WRONG_PLAN', endAccess, recordedBy: 'test' } });
        await expect(row('LATER')).rejects.toThrow(/payment_refunds_end_access_check/);
        await expect(row('MONTH_END')).resolves.toMatchObject({ endAccess: 'MONTH_END' });
      });
    });

    describe('fix round 1', () => {
      it('C1: the default unused-months amount of the period in progress takes only month-end or now (FORGOT_TO_CANCEL with nothing prepaid)', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL');
        const dry = await run({ reason: 'FORGOT_TO_CANCEL' });
        expect(dry).toMatchObject({ rule: 'UNUSED_MONTHS', defaultKes: 100_000, mustEnd: { cut: addCalendarMonths(p.start, 2) } });
        expect(formatRefund(dry)).toContain('--end-access month-end');
        for (const endAccess of ['PERIOD_END', 'NONE'] as const) await expect(run({ reason: 'FORGOT_TO_CANCEL', endAccess })).rejects.toThrow('must stop');
        // A custom goodwill amount under the same reason keeps any mode.
        await expect(run({ reason: 'FORGOT_TO_CANCEL', amountKes: 50_000, note: 'goodwill', endAccess: 'NONE' })).resolves.toMatchObject({ mustEnd: null });
        await exec({ reason: 'FORGOT_TO_CANCEL', endAccess: 'MONTH_END', expectKes: 100_000 });
        expect(await sub()).toMatchObject({ periodEndsAt: addCalendarMonths(p.start, 2), cancelsAt: addCalendarMonths(p.start, 2) });
      });

      it('C1 and O4 (M18-i): after a month-end refund the undo is refused REFUND_ENDED_ACCESS, and a renewal cannot bring the refunded months back; a later cancel can be undone (control)', async () => {
        const http = () => request(ctx.app.getHttpServer());
        const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
        const billing = ctx.app.get(BillingService);
        const prisma = ctx.app.get(PrismaService);
        const checkoutAndPay = async () => {
          const inv = (await auth(http().post('/billing/checkout')).send({ planId: 'BASIC', interval: 'ANNUAL' }).expect(201)).body as { id: string; amountKes: number };
          const done = await prisma.runInTenant({ companyId, userId: founderId, role: Role.MANAGEMENT, homeProjectId: null }, () =>
            billing.applyPayment(inv.id, { amountKes: inv.amountKes, method: 'MPESA', paidAt: ctx.clock.now() }),
          );
          expect(done).toMatchObject({ outcome: 'APPLIED' });
          return inv;
        };
        ctx.clock.set(new Date(Date.now() + 10 * DAY_MS));
        const first = await checkoutAndPay();
        const start = (await sub()).periodStartsAt!;
        ctx.clock.set(new Date(start.getTime() + 40 * DAY_MS));
        await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
        const kes = Math.floor((first.amountKes * 10) / 12);
        const terms = { version: '2026-12-01', effectiveAt: new Date(ctx.clock.now().getTime() + 5 * DAY_MS) };
        await recordRefund({ company: companyId, reason: 'TERMS_CHANGE', endAccess: 'MONTH_END', execute: true, expectKes: kes, by: 'test' }, deps(terms), ctx.clock.now());
        const cut = addCalendarMonths(start, 2);
        expect(await sub()).toMatchObject({ periodEndsAt: cut, cancelsAt: cut });

        // O4: the refund ended access, so the cancel stands. The refund row's `at` is the run's clock, the same instant
        // as the cancel it kept (the clock is 50 days ahead of the database's now()).
        expect((await refunds())[0]!.at).toEqual(ctx.clock.now());
        const refusedUndo = await auth(http().post('/billing/cancel/undo')).send({}).expect(409);
        expect(refusedUndo.body).toMatchObject({ code: ERROR_CODES.BILLING_ACTION_UNAVAILABLE, details: { reason: 'REFUND_ENDED_ACCESS' } });
        expect(await sub()).toMatchObject({ periodEndsAt: cut, cancelsAt: cut });
        expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'SUBSCRIPTION_CANCEL_UNDONE' } })).toBe(0);
        // A renewal (open while the cancel is scheduled) is a new paid year that starts at the cut: the refunded months
        // are paid again, never free. It ends the cancel, its date included (B2).
        const second = await checkoutAndPay();
        expect(second.amountKes).toBe(first.amountKes);
        expect(await sub()).toMatchObject({ periodStartsAt: cut, periodEndsAt: addCalendarMonths(cut, 12), cancelsAt: null, cancelledAt: null });
        // Control: a cancel made after the renewal is not the one the refund ended access with; its undo goes through.
        ctx.clock.set(new Date(ctx.clock.now().getTime() + 1000));
        await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
        await auth(http().post('/billing/cancel/undo')).send({}).expect(200);
        expect(await sub()).toMatchObject({ cancelsAt: null, cancelledAt: null, periodEndsAt: addCalendarMonths(cut, 12) });
      });

      it('O4 (M18-i): a month-end refund that records the cancel itself (none was scheduled) refuses the undo too', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL');
        const now = new Date();
        await exec({ reason: 'FORGOT_TO_CANCEL', endAccess: 'MONTH_END', expectKes: 100_000 }, { now });
        const cut = addCalendarMonths(p.start, 2);
        expect(await sub()).toMatchObject({ cancelsAt: cut, cancelledAt: now });
        expect((await refunds())[0]).toMatchObject({ endAccess: 'MONTH_END', at: now });
        const res = await request(ctx.app.getHttpServer()).post('/billing/cancel/undo').set('Authorization', `Bearer ${token}`).send({}).expect(409);
        expect(res.body).toMatchObject({ code: ERROR_CODES.BILLING_ACTION_UNAVAILABLE, details: { reason: 'REFUND_ENDED_ACCESS' } });
        expect(await sub()).toMatchObject({ cancelsAt: cut, cancelledAt: now });
      });

      it('O4 fails closed (owner ruling): a scheduled cancel with no cancel date on record is bound by any month-end refund', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL');
        await exec({ reason: 'FORGOT_TO_CANCEL', endAccess: 'MONTH_END', expectKes: 100_000 });
        // A row the refund CLI never leaves (it always records the date), written by hand: with no cancel date to
        // compare against, the refund binds.
        await ctx.owner.subscription.update({ where: { companyId }, data: { cancelledAt: null } });
        const res = await request(ctx.app.getHttpServer()).post('/billing/cancel/undo').set('Authorization', `Bearer ${token}`).send({}).expect(409);
        expect(res.body).toMatchObject({ code: ERROR_CODES.BILLING_ACTION_UNAVAILABLE, details: { reason: 'REFUND_ENDED_ACCESS' } });
        expect(await sub()).toMatchObject({ cancelsAt: addCalendarMonths(p.start, 2) });
      });

      it.each(['PERIOD_END', 'NONE'] as const)('O4 control: a %s refund does not end access early, so the undo stays open', async (endAccess) => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL', new Date(Date.now() - DAY_MS));
        await exec({ reason: 'NOT_AS_PROMISED', amountKes: 5_000, note: 'outage', endAccess, expectKes: 5_000 });
        await request(ctx.app.getHttpServer()).post('/billing/cancel/undo').set('Authorization', `Bearer ${token}`).send({}).expect(200);
        expect(await sub()).toMatchObject({ cancelsAt: null, cancelledAt: null });
      });

      it('B2 (M18): cancel, renew, then --end-access now stores now as the cancel date, not the date the renewal left behind', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL');
        // A pre-M18 renewal cleared cancelsAt but kept the earlier cancel's date.
        const stale = new Date(Date.now() - 30 * DAY_MS);
        await ctx.owner.subscription.update({ where: { companyId }, data: { cancelsAt: null, cancelledAt: stale } });
        const now = new Date();
        await exec({ reason: 'NOT_AS_PROMISED', amountKes: 100_000, note: 'never worked', endAccess: 'NOW', expectKes: 100_000 }, { now });
        expect(await sub()).toMatchObject({ periodEndsAt: now, cancelsAt: now, cancelledAt: now });
      });

      it('C3 (M18, D-162 N5): the add-on list leaves out payments refunded in full and unapplied ones; one refunded in part stays', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL');
        const addOn = async (kind: 'EXTRA_SEAT' | 'EXTRA_PROJECT', amountKes: number, daysAgo: number) => {
          const paidAt = new Date(Date.now() - daysAgo * DAY_MS);
          const inv = await ctx.owner.invoice.create({ data: { companyId, number: nextNumber++, kind, status: 'PAID', amountKes, paidAt, effect: {}, description: kind } });
          return ctx.owner.payment.create({ data: { companyId, invoiceId: inv.id, amountKes, method: 'MPESA', paidAt } });
        };
        const refundedInFull = await addOn('EXTRA_SEAT', 700, 9);
        const refundedInPart = await addOn('EXTRA_SEAT', 700, 8);
        const unapplied = await addOn('EXTRA_PROJECT', 5_000, 7);
        const live = await addOn('EXTRA_PROJECT', 5_000, 6);
        await ctx.owner.paymentRefund.create({ data: { companyId, paymentId: refundedInFull.id, amountKes: 700, reason: 'WRONG_PLAN', endAccess: 'NONE', recordedBy: 'test' } });
        await ctx.owner.paymentRefund.create({ data: { companyId, paymentId: refundedInPart.id, amountKes: 300, reason: 'WRONG_PLAN', endAccess: 'NONE', recordedBy: 'test' } });
        await ctx.owner.auditLog.create({ data: { companyId, action: 'PAYMENT_UNAPPLIED', entity: 'Payment', entityId: unapplied.id, after: { reason: 'SUBSCRIPTION_CHANGED' } } });
        const dry = await run({ reason: 'FORGOT_TO_CANCEL' });
        expect(dry.notIncluded.map((x) => x.paymentId)).toEqual([refundedInPart.id, live.id]);
      });

      it('I1: with a year prepaid after the year in progress, now and month-end on the year in progress wait for the prepaid refund (both orders)', async () => {
        const a = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        const b = await paidPeriod(a.end, 'ANNUAL', 120_000);
        await activeOn([a, b], 'ANNUAL', new Date(Date.now() - DAY_MS));
        const terms = material(20);
        // Order 1: the year in progress first is refused, naming the prepaid payment; nothing is written.
        const before = await snapshotTenant(ctx, companyId);
        for (const endAccess of ['MONTH_END', 'NOW'] as const) {
          await expect(run({ reason: 'TERMS_CHANGE', payment: a.paymentId, endAccess }, { material: terms })).rejects.toThrow(`by payment ${b.paymentId} and not refunded in full`);
        }
        expect(await snapshotTenant(ctx, companyId)).toEqual(before);
        // Order 2 (the runbook's): the prepaid year in full first (dropped; access unchanged), then the year in progress.
        await exec({ reason: 'TERMS_CHANGE', payment: b.paymentId, endAccess: 'NONE', expectKes: 120_000 }, { material: terms });
        expect(await sub()).toMatchObject({ periodEndsAt: a.end, cancelsAt: a.end });
        await exec({ reason: 'TERMS_CHANGE', payment: a.paymentId, endAccess: 'MONTH_END', expectKes: 100_000 }, { material: terms });
        expect(await sub()).toMatchObject({ periodEndsAt: addCalendarMonths(a.start, 2), cancelsAt: addCalendarMonths(a.start, 2) });
        expect((await refunds()).map((r) => [r.paymentId, r.amountKes, r.endAccess])).toEqual([
          [b.paymentId, 120_000, 'NONE'],
          [a.paymentId, 100_000, 'MONTH_END'],
        ]);
      });

      it('N1: the two-run TERMS_CHANGE flow with no cancel scheduled: prepaid year with period-end, then the year in progress with month-end', async () => {
        const a = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        const b = await paidPeriod(a.end, 'ANNUAL', 120_000);
        await activeOn([a, b], 'ANNUAL');
        const terms = material(20);
        // none still records no cancel, so it is refused; now and month-end on the prepaid run would cut year A unrefunded.
        await expect(run({ reason: 'TERMS_CHANGE', payment: b.paymentId, endAccess: 'NONE' }, { material: terms })).rejects.toThrow('none is scheduled');
        for (const endAccess of ['NOW', 'MONTH_END'] as const) {
          await expect(run({ reason: 'TERMS_CHANGE', payment: b.paymentId, endAccess }, { material: terms })).rejects.toThrow('would also cut the year in progress');
        }
        // Step 1: B in full with period-end: dropped, the cancel scheduled at A's end.
        const now = new Date();
        await exec({ reason: 'TERMS_CHANGE', payment: b.paymentId, endAccess: 'PERIOD_END', expectKes: 120_000 }, { now, material: terms });
        expect(await sub()).toMatchObject({ periodEndsAt: a.end, cancelsAt: a.end, cancelledAt: now, earlierPeriodStarts: [] });
        // Step 2: A, its 10 unused months, cut at the end of month 2.
        const dryA = await run({ reason: 'TERMS_CHANGE', payment: a.paymentId, endAccess: 'MONTH_END' }, { material: terms });
        expect(dryA).toMatchObject({ defaultKes: 100_000, period: { unusedMonths: 10 } });
        await exec({ reason: 'TERMS_CHANGE', payment: a.paymentId, endAccess: 'MONTH_END', expectKes: 100_000 }, { material: terms });
        const cut = addCalendarMonths(a.start, 2);
        expect(await sub()).toMatchObject({ periodEndsAt: cut, cancelsAt: cut, cancelledAt: now });
        expect((await refunds()).map((r) => [r.paymentId, r.amountKes, r.endAccess])).toEqual([
          [b.paymentId, 120_000, 'PERIOD_END'],
          [a.paymentId, 100_000, 'MONTH_END'],
        ]);
      });

      it('N2: a prepaid period paid above its invoice and refunded at the default (the invoice amount) is dropped', async () => {
        const year = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        const next = await paidPeriod(year.end, 'ANNUAL', 120_000, 125_000);
        await activeOn([year, next], 'ANNUAL');
        const dry = await run({ reason: 'FORGOT_TO_CANCEL', endAccess: 'NONE' });
        expect(dry).toMatchObject({ payment: { id: next.paymentId }, rule: 'PREPAID_FULL', defaultKes: 120_000, remainingKes: 125_000, subscription: { droppedPrepaid: true } });
        await exec({ reason: 'FORGOT_TO_CANCEL', endAccess: 'NONE', expectKes: 120_000 });
        expect(await sub()).toMatchObject({ periodStartsAt: year.start, periodEndsAt: year.end, earlierPeriodStarts: [] });
      });

      it('N3: two payments of one invoice that both look applied are refused for a by-hand look', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL');
        const twin = await ctx.owner.payment.create({ data: { companyId, invoiceId: p.invoiceId, amountKes: 120_000, method: 'MPESA', paidAt: new Date() } });
        for (const payment of [p.paymentId, twin.id]) {
          await expect(run({ reason: 'FORGOT_TO_CANCEL', payment })).rejects.toThrow('payments that all look applied');
        }
        // Marked unapplied, the twin no longer blocks the real payment.
        await ctx.owner.auditLog.create({ data: { companyId, action: 'PAYMENT_UNAPPLIED', entity: 'Payment', entityId: twin.id, after: { reason: 'INVOICE_NOT_OPEN' } } });
        await expect(run({ reason: 'FORGOT_TO_CANCEL', payment: p.paymentId })).resolves.toMatchObject({ defaultKes: 100_000 });
      });

      it('I2: a duplicate (unapplied) payment of the prepaid invoice gets no period, is not the default, and is refunded only with a custom amount', async () => {
        const a = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        const b = await paidPeriod(a.end, 'ANNUAL', 120_000);
        await activeOn([a, b], 'ANNUAL');
        // The second checkout of B's invoice, paid after it: recorded, PAYMENT_UNAPPLIED (INVOICE_NOT_OPEN), as applyPayment writes it.
        const dup = await ctx.owner.payment.create({
          data: { companyId, invoiceId: b.invoiceId, amountKes: 120_000, method: 'CARD', provider: 'paystack', providerRef: `ref_${nextRef++}`, paidAt: new Date() },
        });
        await ctx.owner.auditLog.create({
          data: { companyId, action: 'PAYMENT_UNAPPLIED', entity: 'Payment', entityId: dup.id, after: { invoiceId: b.invoiceId, invoiceStatus: 'PAID', amountKes: 120_000, reason: 'INVOICE_NOT_OPEN' } },
        });
        // The default payment is the applied one, though the duplicate is later.
        expect(await run({ reason: 'FORGOT_TO_CANCEL' })).toMatchObject({ payment: { id: b.paymentId, applied: true }, rule: 'PREPAID_FULL', defaultKes: 120_000 });
        const dry = await run({ reason: 'FORGOT_TO_CANCEL', payment: dup.id, endAccess: 'NONE' });
        expect(dry).toMatchObject({ payment: { id: dup.id, applied: false, unappliedReason: 'INVOICE_NOT_OPEN' }, period: null, rule: 'NONE', defaultKes: null, subscription: { droppedPrepaid: false } });
        expect(formatRefund(dry)).toContain('unapplied (INVOICE_NOT_OPEN)');
        await expect(exec({ reason: 'FORGOT_TO_CANCEL', payment: dup.id, endAccess: 'NONE', expectKes: 120_000 })).rejects.toThrow('gives no default amount');
        const s0 = await sub();
        await exec({ reason: 'FORGOT_TO_CANCEL', payment: dup.id, amountKes: 120_000, note: 'duplicate checkout', endAccess: 'NONE', expectKes: 120_000 });
        // The year the real payment bought is untouched.
        expect(await sub()).toEqual(s0);
      });

      it('M1: the dry run lists the add-on payments of the same period as not included', async () => {
        const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        await activeOn([p], 'ANNUAL');
        const seat = await ctx.owner.invoice.create({
          data: { companyId, number: nextNumber++, kind: 'EXTRA_SEAT', status: 'PAID', amountKes: 700, paidAt: new Date(Date.now() - 5 * DAY_MS), effect: {}, description: 'seat' },
        });
        const seatPayment = await ctx.owner.payment.create({ data: { companyId, invoiceId: seat.id, amountKes: 700, method: 'MPESA', paidAt: new Date(Date.now() - 5 * DAY_MS) } });
        const dry = await run({ reason: 'FORGOT_TO_CANCEL' });
        expect(dry.notIncluded).toEqual([expect.objectContaining({ paymentId: seatPayment.id, kind: 'EXTRA_SEAT', amountKes: 700 })]);
        expect(formatRefund(dry)).toContain(`Not included (add-ons paid in this period; refund each with --payment): ${seatPayment.id}`);
      });

      it('M2: a flag with no value, or another flag as its value, is refused', () => {
        expect(() => parseArgs(['--company', 'x', '--override-note', '--end-access', 'none'])).toThrow('--override-note needs a value');
        expect(() => parseArgs(['--company', 'x', '--payment'])).toThrow('--payment needs a value');
        expect(parseArgs(['--note=--odd but allowed'])).toMatchObject({ note: '--odd but allowed' });
      });

      it('M6: TERMS_CHANGE refuses a MONTHLY period prepaid after an annual year (the payment\'s own period decides)', async () => {
        const year = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
        const month = await paidPeriod(year.end, 'MONTHLY', 10_000);
        await activeOn([year, month], 'MONTHLY', new Date(Date.now() - DAY_MS));
        await expect(run({ reason: 'TERMS_CHANGE', payment: month.paymentId }, { material: material(20) })).rejects.toThrow('ANNUAL period only');
        // Control: the annual year's own payment passes the check.
        await expect(run({ reason: 'TERMS_CHANGE', payment: year.paymentId }, { material: material(20) })).resolves.toMatchObject({ defaultKes: 100_000 });
      });
    });

    it('on rows the payment path wrote: pay, cancel before the terms change, refund now, renew; only the new payment is offered afterwards', async () => {
      const http = () => request(ctx.app.getHttpServer());
      const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);
      const billing = ctx.app.get(BillingService);
      const prisma = ctx.app.get(PrismaService);
      const checkoutAndPay = async () => {
        const inv = (await auth(http().post('/billing/checkout')).send({ planId: 'BASIC', interval: 'ANNUAL' }).expect(201)).body as { id: string; amountKes: number };
        const done = await prisma.runInTenant({ companyId, userId: founderId, role: Role.MANAGEMENT, homeProjectId: null }, () =>
          billing.applyPayment(inv.id, { amountKes: inv.amountKes, method: 'MPESA', paidAt: ctx.clock.now() }),
        );
        expect(done).toMatchObject({ outcome: 'APPLIED' });
        return inv;
      };
      ctx.clock.set(new Date(Date.now() + 10 * DAY_MS));
      const first = await checkoutAndPay();
      const start = (await sub()).periodStartsAt!;
      ctx.clock.set(new Date(start.getTime() + 40 * DAY_MS));
      await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
      const terms = { version: '2026-12-01', effectiveAt: new Date(ctx.clock.now().getTime() + 5 * DAY_MS) };
      const kes = Math.floor((first.amountKes * 10) / 12);
      const refunded = await recordRefund({ company: companyId, reason: 'TERMS_CHANGE', endAccess: 'NOW', execute: true, expectKes: kes, by: 'test' }, deps(terms), ctx.clock.now());
      expect(refunded).toMatchObject({ executed: true, amountKes: kes, period: { unusedMonths: 10 } });
      expect(await sub()).toMatchObject({ periodEndsAt: ctx.clock.now(), cancelsAt: ctx.clock.now() });

      // A new year paid afterwards is the latest payment; the refunded one is not offered again.
      ctx.clock.set(new Date(ctx.clock.now().getTime() + 1000));
      const second = await checkoutAndPay();
      const again = await recordRefund({ company: companyId, reason: 'FORGOT_TO_CANCEL', execute: false, by: 'test' }, deps(), ctx.clock.now());
      expect(again).toMatchObject({ payment: { invoiceId: second.id }, earlier: [], defaultKes: Math.floor((second.amountKes * 11) / 12) });
      expect(again.period).toMatchObject({ state: 'IN_PROGRESS', unusedMonths: 11 });
    });
  });
});
