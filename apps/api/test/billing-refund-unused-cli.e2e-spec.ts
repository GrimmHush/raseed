import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import request from 'supertest';
import { addCalendarMonths, DAY_MS, Role, type LegalVersions, type RefundReason } from '@raseed/shared';
import { AuditService } from '../src/audit/audit.service';
import { BillingService } from '../src/billing/billing.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { formatRefund, refundUnused } from '../scripts/billing-refund-unused';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { snapshotTenant } from './helpers/tenancy-fixtures';

/**
 * M17b (O1, R2 to R4): `billing:refund-unused`. The CLI is spawned as the operator runs it (tsx, the test database's
 * URLs), so it reads the wall clock: every period is placed relative to the real now. A start 40 days back has always
 * begun two calendar months (31 < 40 < 59). `ctx.owner` (the superuser) only arranges and checks, outside RLS.
 */
describe('billing:refund-unused (M17b)', () => {
  let ctx: TestApp;
  const apiRoot = join(__dirname, '..');
  const runCli = (args: string[]) =>
    spawnSync(process.execPath, [require.resolve('tsx/cli'), 'scripts/billing-refund-unused.ts', ...args], { cwd: apiRoot, env: process.env, encoding: 'utf8', timeout: 120_000 });
  const PASSWORD = 'correct horse battery';
  let companyId: string;
  let token: string;
  let founderId: string;
  let nextNumber = 900;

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
  const refundRows = () => ctx.owner.auditLog.findMany({ where: { companyId, action: 'SUBSCRIPTION_REFUND_RECORDED' }, orderBy: { at: 'asc' } });
  const cli = (reason: string, ...extra: string[]) => runCli(['--company', companyId, '--reason', reason, ...extra]);
  const execute = (kes: number, ...extra: string[]) => ['--execute', '--expect-kes', String(kes), ...extra];
  const ok = (run: ReturnType<typeof runCli>) => expect({ status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ status: 0, stderr: '' });

  /** A paid period as a payment leaves it: a PAID SUBSCRIPTION invoice and the SUBSCRIPTION_RENEWED row naming it. */
  async function paidPeriod(start: Date, interval: 'MONTHLY' | 'ANNUAL', amountKes: number): Promise<{ start: Date; end: Date; invoiceId: string }> {
    const end = addCalendarMonths(start, interval === 'ANNUAL' ? 12 : 1);
    const s = await sub();
    const invoice = await ctx.owner.invoice.create({
      data: { companyId, number: nextNumber++, kind: 'SUBSCRIPTION', status: 'PAID', amountKes, paidAt: start, effect: { planId: 'BASIC', interval }, description: 'test period' },
    });
    await ctx.owner.auditLog.create({
      data: {
        companyId,
        action: 'SUBSCRIPTION_RENEWED',
        entity: 'Subscription',
        entityId: s.id,
        // A past period: written when it started. A prepaid one: now, by the database's clock as AuditService writes it
        // (a JS timestamp could fall before a refund row the database stamped a moment earlier).
        ...(start.getTime() <= Date.now() ? { at: start } : {}),
        after: { status: 'ACTIVE', planId: 'BASIC', interval, periodStartsAt: start.toISOString(), periodEndsAt: end.toISOString(), invoiceId: invoice.id },
      },
    });
    return { start, end, invoiceId: invoice.id };
  }
  /** The subscription row after these periods were paid, in order. */
  const activeOn = (periods: { start: Date; end: Date }[], interval: 'MONTHLY' | 'ANNUAL') =>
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
      },
    });
  const fortyDaysAgo = () => new Date(Date.now() - 40 * DAY_MS);

  it('a dry run prints the unused months and KES and changes nothing', async () => {
    const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
    await activeOn([p], 'ANNUAL');
    const before = await snapshotTenant(ctx, companyId);
    const run = cli('TERMS_OBJECTION');
    ok(run);
    expect(run.stdout).toContain('10 of 12 months unused');
    expect(run.stdout).toContain('KES 100000');
    expect(run.stdout).toContain('DRY RUN');
    expect(await snapshotTenant(ctx, companyId)).toEqual(before);
  });

  it('TERMS_OBJECTION is refused for a MONTHLY plan (O1); nothing changes', async () => {
    const p = await paidPeriod(new Date(Date.now() - 10 * DAY_MS), 'MONTHLY', 10_000);
    await activeOn([p], 'MONTHLY');
    const before = await snapshotTenant(ctx, companyId);
    const run = cli('TERMS_OBJECTION', ...execute(0));
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 1, stderr: expect.stringContaining('MONTHLY') });
    expect(await snapshotTenant(ctx, companyId)).toEqual(before);
    // Control: another reason on the same company passes the reason check (and stops at "nothing unused": the month
    // in progress has started).
    const other = cli('FORGOT_TO_CANCEL');
    expect(other.stderr).not.toContain('MONTHLY');
    expect(other.stderr).toContain('nothing unused');
  });

  it('--execute ends the paid time at the end of the last started month, writes the audit row, voids open invoices, and an undo cannot bring the time back', async () => {
    const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
    await activeOn([p], 'ANNUAL');
    const open = await ctx.owner.invoice.create({ data: { companyId, number: nextNumber++, kind: 'EXTRA_SEAT', status: 'OPEN', amountKes: 500, effect: {}, description: 'seat' } });
    const cutoff = addCalendarMonths(p.start, 2);
    const run = cli('TERMS_OBJECTION', ...execute(100_000, '--paystack-ref', 'rf_test_123'));
    ok(run);
    expect(run.stdout).toContain('KES 100000');
    const s = await sub();
    expect(s).toMatchObject({ status: 'ACTIVE', periodEndsAt: cutoff, cancelsAt: cutoff, periodStartsAt: p.start, earlierPeriodStarts: [] });
    expect(s.cancelledAt).not.toBeNull();
    const [row, ...more] = await refundRows();
    expect(more).toEqual([]);
    expect(row).toMatchObject({
      actorId: null,
      entity: 'Subscription',
      entityId: s.id,
      before: { periodEndsAt: p.end.toISOString(), cancelsAt: null },
      after: {
        reason: 'TERMS_OBJECTION',
        via: 'cli',
        paystackRef: 'rf_test_123',
        cutoff: cutoff.toISOString(),
        periodEndsAt: cutoff.toISOString(),
        cancelsAt: cutoff.toISOString(),
        unusedMonths: 10,
        refundKes: 100_000,
        periods: [{ invoiceId: p.invoiceId, periodStartsAt: p.start.toISOString(), periodEndsAt: p.end.toISOString(), monthsInPeriod: 12, unusedMonths: 10, refundKes: 100_000 }],
      },
    });
    expect(await ctx.owner.invoice.findUniqueOrThrow({ where: { id: open.id } })).toMatchObject({ status: 'VOID' });
    expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'INVOICE_VOIDED', entityId: open.id, after: { path: ['reason'], equals: 'REFUNDED' } } })).toBe(1);

    // The manager undoes the cancel: access still ends at the cutoff, the refunded months stay gone.
    await request(ctx.app.getHttpServer()).post('/billing/cancel/undo').set('Authorization', `Bearer ${token}`).expect(200);
    expect(await sub()).toMatchObject({ periodEndsAt: cutoff, cancelsAt: null });
  });

  it('a prepaid period that has not started is refunded in full; the month in progress is used', async () => {
    const month = await paidPeriod(new Date(Date.now() - 10 * DAY_MS), 'MONTHLY', 10_000);
    const year = await paidPeriod(month.end, 'ANNUAL', 120_000);
    await activeOn([month, year], 'ANNUAL');
    const run = cli('FORGOT_TO_CANCEL', ...execute(120_000));
    ok(run);
    expect(run.stdout).toContain('12 of 12 months unused');
    expect(run.stdout).toContain('KES 120000');
    expect(await sub()).toMatchObject({ interval: 'MONTHLY', periodStartsAt: month.start, earlierPeriodStarts: [], periodEndsAt: month.end, cancelsAt: month.end });
    expect((await refundRows())[0]!.after).toMatchObject({
      reason: 'FORGOT_TO_CANCEL',
      unusedMonths: 12,
      refundKes: 120_000,
      periods: [{ invoiceId: year.invoiceId, monthsInPeriod: 12, unusedMonths: 12, refundKes: 120_000 }],
    });
  });

  it('a second --execute is refused: nothing is unused', async () => {
    const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
    await activeOn([p], 'ANNUAL');
    ok(cli('TERMS_OBJECTION', ...execute(100_000)));
    const before = await snapshotTenant(ctx, companyId);
    const run = cli('TERMS_OBJECTION', ...execute(100_000));
    expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 1, stderr: expect.stringContaining('nothing unused') });
    expect(await snapshotTenant(ctx, companyId)).toEqual(before);
    expect(await refundRows()).toHaveLength(1);
  });

  it('--execute needs --expect-kes equal to the computed refund; a mismatch or a missing value changes nothing', async () => {
    const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
    await activeOn([p], 'ANNUAL');
    const before = await snapshotTenant(ctx, companyId);
    const wrong = cli('TERMS_OBJECTION', ...execute(110_000));
    expect({ status: wrong.status, stderr: wrong.stderr }).toEqual({ status: 1, stderr: expect.stringContaining('does not match the computed refund KES 100000') });
    const missing = cli('TERMS_OBJECTION', '--execute');
    expect({ status: missing.status, stderr: missing.stderr }).toEqual({ status: 1, stderr: expect.stringContaining('--expect-kes') });
    expect(await snapshotTenant(ctx, companyId)).toEqual(before);
    ok(cli('TERMS_OBJECTION', ...execute(100_000))); // control: the computed amount passes
  });

  it('the dry run names the company, each payment\'s method and reference, the add-ons not included, and the terms date', async () => {
    const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
    await activeOn([p], 'ANNUAL');
    await ctx.owner.payment.create({ data: { companyId, invoiceId: p.invoiceId, amountKes: 120_000, method: 'CARD', provider: 'paystack', providerRef: 'ref_abc_42', paidAt: p.start } });
    const seat = await ctx.owner.invoice.create({
      data: { companyId, number: nextNumber++, kind: 'EXTRA_SEAT', status: 'PAID', amountKes: 700, paidAt: new Date(Date.now() - 5 * DAY_MS), effect: {}, description: 'seat' },
    });
    const run = cli('TERMS_OBJECTION');
    ok(run);
    expect(run.stdout).toContain('Refund Co');
    expect(run.stdout).toContain('CARD paystack ref_abc_42');
    expect(run.stdout).toMatch(/not included/i);
    expect(run.stdout).toContain(`INV-${String(seat.number).padStart(6, '0')}`);
    expect(run.stdout).toContain('Terms: not published');
  });

  it('WRONG_PLAN and NOT_AS_PROMISED compute the same and are recorded as given', async () => {
    const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
    await activeOn([p], 'ANNUAL');
    ok(cli('NOT_AS_PROMISED', ...execute(100_000)));
    expect((await refundRows())[0]!.after).toMatchObject({ reason: 'NOT_AS_PROMISED', refundKes: 100_000 });
  });

  describe('in-process (the same function the CLI runs)', () => {
    /** `expectKes` false: a dry run; a number: `--execute --expect-kes <n>`. */
    const run = (reason: RefundReason, expectKes: false | number, now = new Date(), legal: LegalVersions | null = null) => {
      const prisma = ctx.app.get(PrismaService);
      return refundUnused(
        { company: companyId, reason, execute: expectKes !== false, ...(expectKes !== false ? { expectKes } : {}) },
        { prisma, audit: new AuditService(prisma), legal },
        now,
      );
    };

    it('after a refund, an undo and a renewal, only the new period counts: the refunded year is never paid twice', async () => {
      const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
      await activeOn([p], 'ANNUAL');
      const first = await run('TERMS_OBJECTION', 100_000);
      expect(first.refundKes).toBe(100_000);
      // Undo, then an early renewal for the next year from the cutoff (as applyPayment writes it).
      const cutoff = first.cutoff;
      await ctx.owner.subscription.update({ where: { companyId }, data: { cancelsAt: null, cancelledAt: null } });
      const next = await paidPeriod(cutoff, 'ANNUAL', 120_000);
      await ctx.owner.subscription.update({ where: { companyId }, data: { periodStartsAt: next.start, earlierPeriodStarts: [p.start], periodEndsAt: next.end } });
      const second = await run('TERMS_OBJECTION', false);
      expect(second.periods.map((x) => x.invoiceId)).toEqual([next.invoiceId]);
      expect(second.refundKes).toBe(120_000);
      expect(second.cutoff).toEqual(cutoff);
    });

    it('on rows the payment path wrote: pay, cancel, refund, undo, renew; only the new period counts afterwards', async () => {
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
      // After the trial: the paid year starts at payment.
      ctx.clock.set(new Date(Date.now() + 10 * DAY_MS));
      const first = await checkoutAndPay();
      const start = (await sub()).periodStartsAt!;
      // 40 days in, a manager declines the new terms and cancels (the cancel runs to the end of the paid year).
      ctx.clock.set(new Date(start.getTime() + 40 * DAY_MS));
      await auth(http().post('/billing/cancel')).send({ confirm: true }).expect(200);
      expect((await sub()).cancelsAt).not.toBeNull();
      const refunded = await run('TERMS_OBJECTION', Math.floor((first.amountKes * 10) / 12), ctx.clock.now());
      const cutoff = addCalendarMonths(start, 2);
      expect(refunded).toMatchObject({ executed: true, unusedMonths: 10, refundKes: Math.floor((first.amountKes * 10) / 12), cutoff });
      expect(await sub()).toMatchObject({ status: 'ACTIVE', interval: 'ANNUAL', periodEndsAt: cutoff, cancelsAt: cutoff });

      // Undo and pay for a new year: it starts at the cutoff; only it can be refunded, in full.
      await auth(http().post('/billing/cancel/undo')).expect(200);
      const second = await checkoutAndPay();
      expect(await sub()).toMatchObject({ periodStartsAt: cutoff, periodEndsAt: addCalendarMonths(cutoff, 12), cancelsAt: null });
      const again = await run('FORGOT_TO_CANCEL', false, ctx.clock.now());
      expect(again.periods.map((p) => p.invoiceId)).toEqual([second.id]);
      expect(again).toMatchObject({ unusedMonths: 12, refundKes: second.amountKes, cutoff });
    });

    it('TERMS_OBJECTION reads the interval of the period in progress: an annual year with a monthly period prepaid after it is refunded', async () => {
      const year = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
      const month = await paidPeriod(year.end, 'MONTHLY', 10_000);
      await activeOn([year, month], 'MONTHLY');
      const done = await run('TERMS_OBJECTION', false);
      expect(done).toMatchObject({ unusedMonths: 11, refundKes: 110_000 });
    });

    it('FORGOT_TO_CANCEL with a year in progress and a year prepaid after it: only the prepaid year is refunded; the year in progress keeps its paid time', async () => {
      const year = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
      const next = await paidPeriod(year.end, 'ANNUAL', 120_000);
      await activeOn([year, next], 'ANNUAL');
      const dry = await run('FORGOT_TO_CANCEL', false);
      expect(dry).toMatchObject({ rule: 'PREPAID_ONLY', unusedMonths: 12, refundKes: 120_000, cutoff: year.end });
      expect(formatRefund(dry)).toContain('Rule: prepaid periods only');
      // WRONG_PLAN follows the same rule.
      expect(await run('WRONG_PLAN', false)).toMatchObject({ rule: 'PREPAID_ONLY', refundKes: 120_000, cutoff: year.end });
      // Controls: TERMS_OBJECTION and NOT_AS_PROMISED still refund the unused months of the year in progress as well.
      for (const reason of ['TERMS_OBJECTION', 'NOT_AS_PROMISED'] as const) {
        expect(await run(reason, false)).toMatchObject({ rule: 'UNUSED_MONTHS', unusedMonths: 22, refundKes: 220_000, cutoff: addCalendarMonths(year.start, 2) });
      }

      const done = await run('FORGOT_TO_CANCEL', 120_000);
      expect(done).toMatchObject({ executed: true, rule: 'PREPAID_ONLY', refundKes: 120_000, cutoff: year.end });
      expect(await sub()).toMatchObject({ interval: 'ANNUAL', periodStartsAt: year.start, earlierPeriodStarts: [], periodEndsAt: year.end, cancelsAt: year.end });
      expect((await refundRows())[0]!.after).toMatchObject({
        reason: 'FORGOT_TO_CANCEL',
        rule: 'PREPAID_ONLY',
        cutoff: year.end.toISOString(),
        unusedMonths: 12,
        refundKes: 120_000,
        periods: [{ invoiceId: next.invoiceId, monthsInPeriod: 12, unusedMonths: 12, refundKes: 120_000 }],
      });
      // With the prepaid year gone, a second run falls to the other rule: the year in progress's unused months (the
      // runbook: one dispute, one refund; the operator does not run it again for the same dispute).
      expect(await run('FORGOT_TO_CANCEL', false)).toMatchObject({ rule: 'UNUSED_MONTHS', unusedMonths: 10, refundKes: 100_000 });
    });

    it('a month in progress with a year prepaid after it: TERMS_OBJECTION is refused (O1, monthly)', async () => {
      const month = await paidPeriod(new Date(Date.now() - 10 * DAY_MS), 'MONTHLY', 10_000);
      const year = await paidPeriod(month.end, 'ANNUAL', 120_000);
      await activeOn([month, year], 'ANNUAL');
      await expect(run('TERMS_OBJECTION', false)).rejects.toThrow('MONTHLY');
    });

    it('prints the terms date: published material terms give their effectiveAt, the same for every company (M17c T4; information only)', async () => {
      const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
      await activeOn([p], 'ANNUAL');
      const noticeFrom = new Date(Date.now() + DAY_MS);
      const legal: LegalVersions = {
        terms: '2027-01',
        privacy: '2027-01',
        termsNoticeFrom: noticeFrom.toISOString(),
        termsEffectiveFrom: new Date(noticeFrom.getTime() + 30 * DAY_MS).toISOString(),
        material: true,
      };
      const done = await run('TERMS_OBJECTION', false, new Date(), legal);
      // M17c (T4, C7): a terms change takes effect for everyone at effectiveAt (M17b's period rule is gone). Still refunded (O1).
      expect(done.terms).toEqual({ version: '2027-01', material: true, effectiveAt: new Date(legal.termsEffectiveFrom) });
      expect(done.refundKes).toBe(100_000);
    });

    it('no paid period in progress (a trial) is refused', async () => {
      await expect(run('FORGOT_TO_CANCEL', false)).rejects.toThrow('no paid period in progress');
    });

    it('a period with no payment record (or records that do not reach the period end) is refused: handle by hand', async () => {
      const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
      await activeOn([p], 'ANNUAL');
      await ctx.owner.subscription.update({ where: { companyId }, data: { periodEndsAt: addCalendarMonths(p.end, 1) } });
      await expect(run('TERMS_OBJECTION', false)).rejects.toThrow('by hand');
    });

    it('an invoice that is not a PAID SUBSCRIPTION invoice is refused', async () => {
      const p = await paidPeriod(fortyDaysAgo(), 'ANNUAL', 120_000);
      await activeOn([p], 'ANNUAL');
      await ctx.owner.invoice.update({ where: { id: p.invoiceId }, data: { status: 'VOID' } });
      await expect(run('TERMS_OBJECTION', false)).rejects.toThrow('not a PAID SUBSCRIPTION invoice');
    });
  });
});
