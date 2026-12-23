import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { DAY_MS } from '@raseed/shared';
import { LegalVersionsProvider } from '../src/auth/legal-versions';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { TENANT_MODELS } from '../src/tenancy/tenant-models';
import { addUtcMonths, dryRun, executeDeletion, formatDryRun, formatEligibleList, listEligible, ownerClient, reapplyDeletion, tenantTables } from '../scripts/tenant-delete';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { buildTenantFixture, snapshotTenant, type TenantFixture } from './helpers/tenancy-fixtures';

/**
 * M16 Task 3 (audit-15 L23, L55; O1; M16-c/d/e/f): the tenant:delete CLI. The deletion runs as raseed_owner (the CLI's
 * MIGRATION_DATABASE_URL), never as the superuser; `ctx.owner` (the superuser, despite its name) only arranges and
 * checks, outside RLS, so nothing the owner role cannot see hides a leftover row.
 */
describe('tenant:delete (M16 Task 3)', () => {
  let ctx: TestApp;
  let owner: PrismaClient;
  let directory: PlatformDirectoryService;
  const apiRoot = join(__dirname, '..');
  const runCli = (args: string[], env: NodeJS.ProcessEnv = process.env) =>
    spawnSync(process.execPath, [require.resolve('tsx/cli'), 'scripts/tenant-delete.ts', ...args], { cwd: apiRoot, env, encoding: 'utf8', timeout: 90_000 });
  /** Exit 0 and no refusal or error on stderr (a runtime warning on stderr is not a failure). */
  const ok = (run: { status: number | null; stderr: string }) => ({ status: run.status, failed: /refusing|Error|usage:/.test(run.stderr) });
  const ago = (days: number) => new Date(Date.now() - days * DAY_MS);
  const monthsAgo = (months: number) => addUtcMonths(new Date(), -months);

  beforeAll(async () => {
    ctx = await createTestApp();
    owner = ownerClient(process.env.TEST_MIGRATION_DATABASE_URL);
    directory = ctx.app.get(PlatformDirectoryService);
  });
  afterAll(async () => {
    await owner.$disconnect();
    await ctx.close();
  });
  beforeEach(() => resetDb(ctx));

  /** The company's rows per tenant table, read as the superuser. */
  const counts = async (companyId: string) =>
    Object.fromEntries(Object.entries(await snapshotTenant(ctx, companyId)).map(([table, s]) => [table, Number(s.split(':')[0])]));
  /** The platform-global tables a deletion must not touch. */
  const globals = async () => {
    const out: Record<string, string> = {};
    for (const [table, order] of [['plans', 'id'], ['plan_prices', 'id'], ['payment_events', '"eventId"'], ['terms_versions', 'version']] as const) {
      const [row] = await ctx.owner.$queryRawUnsafe<{ s: string }[]>(`SELECT count(*) || ':' || coalesce(md5(string_agg(t::text, ',' ORDER BY ${order})), '') AS s FROM "${table}" t`);
      out[table] = row!.s;
    }
    return out;
  };

  /**
   * buildTenantFixture, plus a row in each tenant table it does not reach. Then the GENERATED check: every
   * TENANT_MODELS table holds at least one row for the company, so a table added later fails here until covered.
   */
  async function fullTenant(slug: string): Promise<TenantFixture> {
    // The second tenant signs up after the first published a Terms version below: signup reads it from the database
    // (M17c Task 1) and would then require the checkbox. The terms rows are seeded by hand instead.
    const versions = jest.spyOn(ctx.app.get(LegalVersionsProvider), 'current').mockResolvedValue(null);
    const f = await buildTenantFixture(ctx.app, ctx, slug);
    versions.mockRestore();
    const { companyId } = f;
    const userId = f.ids.founder!;
    const invoiceId = f.ids.invoice!;
    const hash = () => randomBytes(32).toString('hex');
    await ctx.owner.syncCommand.create({ data: { companyId, id: randomUUID(), userId, deviceId: `device-${slug}`, type: 'RECEIPT', resultId: f.ids.movement! } });
    const payment = await ctx.owner.payment.create({ data: { companyId, invoiceId, amountKes: 1000, method: 'BANK_TRANSFER', paidAt: ago(400), note: `fixture ${slug}` } });
    // M17c (C8): a refund of that payment.
    await ctx.owner.paymentRefund.create({ data: { companyId, paymentId: payment.id, amountKes: 100, reason: 'WRONG_PLAN', endAccess: 'NONE', recordedBy: 'cli:test' } });
    const attempt = await ctx.owner.paymentAttempt.create({ data: { companyId, invoiceId, provider: 'paystack', providerRef: `ref-${slug}`, method: 'MPESA' } });
    await ctx.owner.paymentAttemptOutcome.create({ data: { companyId, attemptId: attempt.id, outcome: 'FAILED', reason: 'declined', source: 'VERIFY' } });
    await ctx.owner.billingNotice.create({ data: { companyId, kind: 'TRIAL_ENDING', key: `trial-${slug}`, sentAt: ago(500), recipients: 1 } });
    await ctx.owner.passwordResetToken.create({ data: { companyId, userId, tokenHash: hash(), expiresAt: ago(-1) } });
    await ctx.owner.emailVerificationToken.create({ data: { companyId, userId, tokenHash: hash(), email: `${slug}@example.com`, expiresAt: ago(-1) } });
    await ctx.owner.userMfa.create({ data: { companyId, userId, recoveryCodeHashes: [hash()] } });
    // M17c (T1, T3, C4 to C6): the terms rows of one published version. terms_versions is platform-global: it stays.
    const version = '2027-01-01';
    await ctx.owner.termsVersion.upsert({
      where: { version },
      create: { version, effectiveAt: ago(500), isMaterial: false, summaryEn: 's', summaryAr: 'م', bodyEn: 'b', bodyAr: 'ب', createdBy: 'test', publishedAt: ago(500) },
      update: {},
    });
    await ctx.owner.termsAcceptance.create({ data: { companyId, userId, version, method: 'SIGNUP', ip: '10.0.0.1' } });
    await ctx.owner.termsBannerState.create({ data: { companyId, userId, version } });
    const notice = await ctx.owner.billingNotice.create({ data: { companyId, kind: 'TERMS_CHANGE', key: version } });
    await ctx.owner.termsEmailSend.create({ data: { companyId, noticeId: notice.id, userId, version, locale: 'en', sendStatus: 'SENT' } });
    // M31 (D-201, D-203): an ended card subscription (a live one refuses the deletion), its payment and a refund of it.
    await ctx.owner.providerSubscription.create({
      data: { companyId, provider: 'paddle', subscriptionId: `sub_${slug}`, customerId: `ctm_${slug}`, status: 'canceled', items: [], canceledAt: ago(400), lastEventAt: ago(400) },
    });
    const cardPayment = await ctx.owner.providerTransactionRecord.create({
      data: { companyId, provider: 'paddle', status: 'COMPLETED', transactionId: `txn_${slug}`, origin: 'api', currency: 'USD', netMinor: 7500, taxMinor: 0, totalMinor: 7500, paidAt: ago(430) },
    });
    await ctx.owner.providerAdjustment.create({
      data: { companyId, provider: 'paddle', adjustmentId: `adj_${slug}`, transactionRowId: cardPayment.id, action: 'refund', status: 'approved', currency: 'USD', taxMinor: 0, totalMinor: 7500, lastEventAt: ago(420) },
    });
    // M18 (T7, D-170): the metrics rollups.
    await ctx.owner.companyActivityWeek.create({ data: { companyId, weekStart: new Date('2027-03-08T00:00:00Z'), movements: 1, computedAt: ago(10) } });
    await ctx.owner.companyMilestone.create({ data: { companyId, firstMovementAt: ago(10) } });
    // M24 (D-195): a ledger checkpoint on the fixture's movement.
    const movement = await ctx.owner.movement.findUniqueOrThrow({ where: { id: f.ids.movement! }, select: { projectId: true, itemId: true, occurredAt: true, createdAt: true } });
    await ctx.owner.ledgerCheckpoint.create({
      data: {
        companyId,
        projectId: movement.projectId,
        itemId: movement.itemId,
        movementId: f.ids.movement!,
        occurredAt: movement.occurredAt,
        movementCreatedAt: movement.createdAt,
        rowsFolded: 1,
        qty: '1',
        avgCost: '1',
        pricePendingCount: 0,
      },
    });

    const seeded = await counts(companyId);
    expect(Object.keys(seeded).sort()).toEqual(tenantTables().map((t) => t.table).sort());
    expect(Object.keys(seeded)).toHaveLength(Object.keys(TENANT_MODELS).length);
    expect(Object.entries(seeded).filter(([, n]) => n < 1)).toEqual([]);
    return f;
  }

  /** A bare company with a subscription, straight in the database. */
  async function company(name: string, sub: { status: 'TRIALING' | 'ACTIVE' | 'GRACE' | 'READ_ONLY' | 'CANCELLED'; trialEndsAt?: Date; periodEndsAt?: Date; cancelledAt?: Date; exportUsed?: boolean }) {
    const row = await ctx.owner.company.create({
      data: { name, subscription: { create: { planId: 'BASIC', interval: 'MONTHLY', trialEndsAt: ago(800), ...sub } } },
    });
    return row.id;
  }
  /** Cancelled 13 months ago: eligible under O1's first rule. */
  const cancelledLongAgo = () => ({ status: 'CANCELLED' as const, periodEndsAt: monthsAgo(14), cancelledAt: monthsAgo(13) });

  it('the CLI connects as raseed_owner, neither superuser nor BYPASSRLS', async () => {
    const [me] = await owner.$queryRaw<{ who: string; rolsuper: boolean; rolbypassrls: boolean }[]>`
      SELECT current_user AS who, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    expect(me).toEqual({ who: 'raseed_owner', rolsuper: false, rolbypassrls: false });
  });

  it('M16-e control: as the owner, DELETE FROM companies matches 0 rows without app.current_company_id and 1 with it', async () => {
    const id = await company('Control', cancelledLongAgo());
    const del = (withSetting: boolean) =>
      owner.$transaction(async (tx) => {
        if (withSetting) await tx.$executeRaw`SELECT set_config('app.current_company_id', ${id}, true)`;
        return tx.$executeRaw`DELETE FROM companies WHERE id = ${id}::uuid`;
      });
    expect(await del(false)).toBe(0);
    expect(await ctx.owner.company.count({ where: { id } })).toBe(1);
    expect(await del(true)).toBe(1);
    expect(await ctx.owner.company.count({ where: { id } })).toBe(0);
  });

  it('--execute as the owner empties every TENANT_MODELS table for A; B, plans, plan_prices and payment_events are unchanged; one COMPANY_DELETED row', async () => {
    const a = await fullTenant('del-a');
    const b = await fullTenant('del-b');
    await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: cancelledLongAgo() });
    await ctx.owner.paymentEvent.create({ data: { provider: 'paystack', eventId: 'charge.success:1:ref-del-a', reference: 'ref-del-a', outcome: 'APPLIED' } });
    const aBefore = await counts(a.companyId);
    const bBefore = await snapshotTenant(ctx, b.companyId);
    const globalsBefore = await globals();

    const run = runCli([a.companyId, '--execute', '--billing-saved', '--export-offered']);
    expect(ok(run)).toEqual({ status: 0, failed: false });
    expect(run.stdout).toContain(`deleted company ${a.companyId} (cancelled,`);
    const register = run.stdout.split('\n').find((l) => l.startsWith('REGISTER\t'));
    expect(register).toMatch(
      new RegExp(`^REGISTER\\t\\S+Z\\t${a.companyId}\\tcancelled\\tsince=\\S+Z\\texport=offered\\tflags=--billing-saved,--export-offered\\taudit=[0-9a-f-]{36}$`),
    );
    const deletedAt = register!.split('\t')[1]!;
    expect(run.stdout).toContain(`After a restore, re-apply it with: node dist/scripts/tenant-delete.js ${a.companyId} --execute --reapply-register ${deletedAt}`);

    expect(Object.entries(await counts(a.companyId)).filter(([, n]) => n !== 0)).toEqual([]);
    expect(await snapshotTenant(ctx, b.companyId)).toEqual(bBefore);
    expect(await globals()).toEqual(globalsBefore);

    const audit = await ctx.owner.platformAuditLog.findMany();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'COMPANY_DELETED',
      platformAdminId: null,
      companyId: a.companyId,
      details: { via: 'cli', dbRole: 'raseed_owner', rule: 'cancelled', exportUsed: false, exportOffered: true, billingSaved: true, counts: aBefore },
    });
    expect(register).toContain(`audit=${audit[0]!.id}`);
    // The spawned CLI ran as the owner role (dbRole is its current_user). Counts and flags only: no company, user or
    // person name.
    const text = JSON.stringify(audit[0]!.details);
    for (const name of [a.companyName, 'Founder', 'Manager', 'del-a@example.com']) expect(text).not.toContain(name);
  }, 300_000);

  it('the dry run prints the counts and the verdict and writes nothing', async () => {
    const a = await fullTenant('dry-a');
    await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: cancelledLongAgo() });
    const before = await snapshotTenant(ctx, a.companyId);
    const seeded = await counts(a.companyId);

    const run = runCli([a.companyId]);
    expect(ok(run)).toEqual({ status: 0, failed: false });
    expect(run.stdout).toMatch(/ELIGIBLE: cancelled since /);
    expect(run.stdout).toContain('DRY RUN: nothing was changed.');
    for (const [table, n] of Object.entries(seeded)) expect(run.stdout).toMatch(new RegExp(`^  ${table} +${n}$`, 'm'));
    // Flags without --execute are a dry run too.
    expect(runCli([a.companyId, '--billing-saved', '--export-offered']).status).toBe(0);

    expect(await snapshotTenant(ctx, a.companyId)).toEqual(before);
    expect(await ctx.owner.platformAuditLog.count()).toBe(0);
    // In-process, the same counts.
    expect((await dryRun(owner, a.companyId, new Date(), [])).counts).toEqual(seeded);
  }, 300_000);

  it('refuses ACTIVE, GRACE, recently lapsed and an unknown id with a clear message and exit 1, writing nothing', async () => {
    const ids = {
      active: await company('Active', { status: 'ACTIVE', periodEndsAt: ago(-20) }),
      grace: await company('Grace', { status: 'ACTIVE', periodEndsAt: ago(2) }),
      lapsed: await company('Lapsed', { status: 'READ_ONLY', periodEndsAt: ago(30) }),
      cancelledRecently: await company('Cancelled recently', { status: 'CANCELLED', periodEndsAt: monthsAgo(12), cancelledAt: monthsAgo(11) }),
    };
    const before = await Promise.all(Object.values(ids).map((id) => snapshotTenant(ctx, id)));
    const expected: [string, RegExp][] = [
      [ids.active, /not eligible for deletion: status is ACTIVE/],
      [ids.grace, /not eligible for deletion: status is GRACE/],
      [ids.lapsed, /not eligible for deletion: formerly-paying-read-only since \S+: not eligible before /],
      [ids.cancelledRecently, /not eligible for deletion: cancelled since \S+: not eligible before /],
      [randomUUID(), /refusing: no company /],
    ];
    for (const [id, message] of expected) {
      const run = runCli([id, '--execute', '--billing-saved', '--export-offered']);
      expect({ id, status: run.status, stderr: run.stderr }).toEqual({ id, status: 1, stderr: expect.stringMatching(message) });
    }
    expect(await Promise.all(Object.values(ids).map((id) => snapshotTenant(ctx, id)))).toEqual(before);
    expect(await ctx.owner.platformAuditLog.count()).toBe(0);
  }, 300_000);

  it('refuses without --billing-saved, without an export offered, and for a skip-listed company; each guard alone', async () => {
    const id = await company('Eligible', cancelledLongAgo());
    const before = await snapshotTenant(ctx, id);
    const run = (flags: { exportOffered: boolean; billingSaved: boolean }, skip: string[] = []) => executeDeletion(owner, id, flags, new Date(), skip);

    await expect(run({ exportOffered: true, billingSaved: false })).rejects.toThrow(/needs --billing-saved/);
    await expect(run({ exportOffered: false, billingSaved: true })).rejects.toThrow(/has not used its export; offer it first/);
    await expect(run({ exportOffered: true, billingSaved: true }, [id])).rejects.toThrow(/skip: monitoring tenant/);
    expect(await snapshotTenant(ctx, id)).toEqual(before);
    expect(await ctx.owner.platformAuditLog.count()).toBe(0);

    // The skip list comes from JOBS_SKIP_COMPANY_IDS, compared case-insensitively.
    const skipped = runCli([id.toUpperCase(), '--execute', '--billing-saved', '--export-offered'], { ...process.env, JOBS_SKIP_COMPANY_IDS: id.toUpperCase() });
    expect({ status: skipped.status, stderr: skipped.stderr }).toEqual({ status: 1, stderr: expect.stringMatching(/JOBS_SKIP_COMPANY_IDS \(skip: monitoring tenant\)/) });
    expect(await snapshotTenant(ctx, id)).toEqual(before);

    // An export requested and not served blocks the deletion even with --export-offered, and both views say so.
    await ctx.owner.subscription.update({ where: { companyId: id }, data: { exportRequestedAt: ago(3) } });
    const requested = await snapshotTenant(ctx, id);
    await expect(run({ exportOffered: true, billingSaved: true })).rejects.toThrow(/requested its export and it has not been served/);
    expect(formatDryRun(await dryRun(owner, id, new Date(), []))).toContain('export: requested, not served');
    expect((await listEligible(directory, new Date(), [])).find((r) => r.id === id)).toMatchObject({ export: 'requested, not served' });
    expect(await snapshotTenant(ctx, id)).toEqual(requested);
    expect(await ctx.owner.platformAuditLog.count()).toBe(0);

    // A served export stands in for --export-offered; with every guard met it deletes.
    await ctx.owner.subscription.update({ where: { companyId: id }, data: { exportUsed: true } });
    await expect(run({ exportOffered: false, billingSaved: true })).resolves.toMatchObject({ companyId: id, rule: 'cancelled' });
    expect(await ctx.owner.company.count({ where: { id } })).toBe(0);
    expect(await ctx.owner.platformAuditLog.count({ where: { action: 'COMPANY_DELETED', companyId: id } })).toBe(1);
  }, 120_000);

  it('the company lock: a payment in flight holds --execute, which then re-reads the subscription and refuses', async () => {
    const id = await company('Paying now', cancelledLongAgo());
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    // As a payment does: EntitlementsService.lockCompany's FOR NO KEY UPDATE, then the subscription turns ACTIVE.
    const payment = ctx.owner.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM companies WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
        await tx.subscription.update({ where: { companyId: id }, data: { status: 'ACTIVE', periodEndsAt: ago(-30), cancelledAt: null } });
        locked();
        await gate;
      },
      { timeout: 30_000 },
    );
    await isLocked;
    const deletion = executeDeletion(owner, id, { exportOffered: true, billingSaved: true }, new Date(), []);
    const state = await Promise.race([
      deletion.then(
        () => 'resolved',
        () => 'rejected',
      ),
      new Promise((r) => setTimeout(() => r('pending'), 1000)),
    ]);
    expect(state).toBe('pending');
    release();
    await payment;
    await expect(deletion).rejects.toThrow(/not eligible for deletion: status is ACTIVE/);
    expect(await ctx.owner.company.count({ where: { id } })).toBe(1);
    expect(await ctx.owner.platformAuditLog.count()).toBe(0);
  }, 60_000);

  it('--reapply-register deletes a restored company whatever its state, but never a skip-listed one', async () => {
    // A restore brought back a company the register says was deleted; in the backup it was still ACTIVE, export unused.
    const a = await fullTenant('reapply-a');
    await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: { status: 'ACTIVE', periodEndsAt: ago(-20), exportRequestedAt: ago(1) } });
    const original = ago(30).toISOString();
    const before = await counts(a.companyId);

    const run = runCli([a.companyId, '--execute', '--reapply-register', original]);
    expect(ok(run)).toEqual({ status: 0, failed: false });
    expect(run.stdout).toContain(`re-applied the deletion of company ${a.companyId} (originally ${original})`);
    expect(run.stdout).toMatch(new RegExp(`^REAPPLIED\\t\\S+Z\\t${a.companyId}\\toriginal=${original}\\taudit=[0-9a-f-]{36}$`, 'm'));
    expect(Object.entries(await counts(a.companyId)).filter(([, n]) => n !== 0)).toEqual([]);
    const audit = await ctx.owner.platformAuditLog.findMany();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      action: 'COMPANY_DELETED',
      companyId: a.companyId,
      details: { via: 'cli', dbRole: 'raseed_owner', reapplied: true, originalDeletedAt: original, counts: before },
    });

    // Run again: the company is gone, so there is nothing to re-apply (exit 0, no second row).
    const again = runCli([a.companyId, '--execute', '--reapply-register', original]);
    expect(ok(again)).toEqual({ status: 0, failed: false });
    expect(again.stdout).toContain('nothing to re-apply');
    expect(await ctx.owner.platformAuditLog.count()).toBe(1);

    // The skip list is still refused, from the environment too; a future date is refused.
    const monitor = await company('Synthetic monitor', { status: 'TRIALING', trialEndsAt: ago(-3) });
    const snap = await snapshotTenant(ctx, monitor);
    await expect(reapplyDeletion(owner, monitor, new Date(original), new Date(), [monitor])).rejects.toThrow(/skip: monitoring tenant/);
    const skipped = runCli([monitor, '--execute', '--reapply-register', original], { ...process.env, JOBS_SKIP_COMPANY_IDS: monitor });
    expect({ status: skipped.status, stderr: skipped.stderr }).toEqual({ status: 1, stderr: expect.stringMatching(/skip: monitoring tenant/) });
    await expect(reapplyDeletion(owner, monitor, new Date(Date.now() + DAY_MS), new Date(), [])).rejects.toThrow(/in the future/);
    expect(await snapshotTenant(ctx, monitor)).toEqual(snap);
    expect(await ctx.owner.platformAuditLog.count()).toBe(1);
  }, 300_000);

  it('list prints the companies eligible under each O1 rule and marks the skip list', async () => {
    const cancelled = await company('Cancelled long ago', cancelledLongAgo());
    const neverPaid = await company('Never paid', { status: 'TRIALING', trialEndsAt: monthsAgo(7) });
    const formerlyPaying = await company('Formerly paying', { status: 'READ_ONLY', periodEndsAt: monthsAgo(17) });
    const monitoring = await company('Synthetic monitor', { status: 'TRIALING', trialEndsAt: monthsAgo(7) });
    const notYet = [
      await company('Trial ended 5 months ago', { status: 'TRIALING', trialEndsAt: monthsAgo(5) }),
      await company('Lapsed 13 months ago', { status: 'READ_ONLY', periodEndsAt: monthsAgo(13) }),
      await company('Trialing', { status: 'TRIALING', trialEndsAt: ago(-3) }),
    ];

    const rows = await listEligible(directory, new Date(), [monitoring.toUpperCase()]);
    expect(rows.map((r) => [r.id, r.rule, r.skip]).sort()).toEqual(
      [
        [cancelled, 'cancelled', false],
        [neverPaid, 'never-paid-trial', false],
        [formerlyPaying, 'formerly-paying-read-only', false],
        [monitoring, 'never-paid-trial', true],
      ].sort(),
    );
    const out = formatEligibleList(rows);
    expect(out.split('\n')[0]).toMatch(/^id\s+name\s+rule\s+since\s+export\s+note$/);
    expect(out.split('\n').find((l) => l.startsWith(monitoring))).toMatch(/skip: monitoring tenant$/);
    for (const id of notYet) expect(out).not.toContain(id);

    const cli = runCli(['list'], { ...process.env, JOBS_SKIP_COMPANY_IDS: monitoring });
    expect(cli.status).toBe(0);
    expect(cli.stdout.split('\n').find((l) => l.startsWith(monitoring))).toMatch(/skip: monitoring tenant$/);
    expect(cli.stdout).toContain(cancelled);
  }, 120_000);

  it('billing-export streams only JSON: the company, its invoices, its payments and their refunds; it writes nothing but its platform audit row', async () => {
    const a = await fullTenant('bill-a');
    await fullTenant('bill-b');
    const before = await snapshotTenant(ctx, a.companyId);
    const run = runCli(['billing-export', a.companyId]);
    expect(ok(run)).toEqual({ status: 0, failed: false });
    const json = JSON.parse(run.stdout);
    expect(json).toMatchObject({ format: 'raseed-billing-export/1', company: { id: a.companyId, name: a.companyName } });
    const invoices = await ctx.owner.invoice.findMany({ where: { companyId: a.companyId } });
    const payments = await ctx.owner.payment.findMany({ where: { companyId: a.companyId } });
    expect(json.invoices.map((i: { id: string }) => i.id).sort()).toEqual(invoices.map((i) => i.id).sort());
    expect(json.payments.map((p: { id: string }) => p.id).sort()).toEqual(payments.map((p) => p.id).sort());
    expect(json.payments[0]).toMatchObject({ amountKes: 1000, method: 'BANK_TRANSFER', note: 'fixture bill-a' });
    // M17c (C8, Task 1 review M9): the refunds recorded against those payments, every column.
    const refunds = await ctx.owner.paymentRefund.findMany({ where: { companyId: a.companyId } });
    expect(refunds.length).toBeGreaterThan(0);
    expect(json.refunds.map((r: { id: string }) => r.id).sort()).toEqual(refunds.map((r) => r.id).sort());
    expect(json.refunds[0]).toMatchObject({ paymentId: refunds[0]!.paymentId, amountKes: refunds[0]!.amountKes, reason: refunds[0]!.reason, recordedBy: refunds[0]!.recordedBy });
    expect(await snapshotTenant(ctx, a.companyId)).toEqual(before);
    // M19 (T5, D-181): one BILLING_EXPORT_SERVED platform row, counts only; the refusal below adds none.
    const served = () => ctx.owner.platformAuditLog.findMany({ where: { action: 'BILLING_EXPORT_SERVED' }, select: { platformAdminId: true, companyId: true, details: true } });
    expect(await served()).toEqual([
      { platformAdminId: null, companyId: a.companyId, details: { via: 'cli', invoices: invoices.length, payments: payments.length, refunds: refunds.length, providerSubscriptions: 1, providerTransactions: 1, providerAdjustments: 1 } },
    ]);

    const unknown = runCli(['billing-export', randomUUID()]);
    expect({ status: unknown.status, stdout: unknown.stdout }).toEqual({ status: 1, stdout: '' });
    expect(unknown.stderr).toMatch(/refusing: no company/);
    expect(await served()).toHaveLength(1);
  }, 300_000);

  it('--help and a bad argument print the usage, which states the counsel hold', () => {
    const help = runCli(['--help']);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain('NO PRODUCTION --execute until counsel answers');
    const bad = runCli(['frobnicate']);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/uuid|usage: tenant:delete/);
    const none = runCli([]);
    expect({ status: none.status, usage: none.stderr.includes('usage: tenant:delete') }).toEqual({ status: 1, usage: true });
  }, 120_000);
});
