import { spawnSync } from 'node:child_process';
import { Logger } from '@nestjs/common';
import { join } from 'node:path';
import { AuditService } from '../src/audit/audit.service';
import { AuthService } from '../src/auth/auth.service';
import { EmailRegistry } from '../src/email/email.registry';
import { FakeEmailProvider } from '../src/email/fake.provider';
import { PrismaService } from '../src/prisma/prisma.service';
import { correctTenantContact, formatResult } from '../scripts/tenant-correct-email';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { buildTenantFixture, snapshotTenant, type TenantFixture } from './helpers/tenancy-fixtures';

/**
 * M17 (Ruling M17-g, audit 2): `tenant:correct-email`. The CLI is spawned as the operator runs it (tsx, the test
 * database's URLs); the mail assertions call the same function in-process, because the fake provider's sink lives in
 * the process that sent. `ctx.owner` (the superuser) only arranges and checks, outside RLS.
 */
describe('tenant:correct-email (M17-g)', () => {
  let ctx: TestApp;
  const apiRoot = join(__dirname, '..');
  const runCli = (args: string[]) =>
    spawnSync(process.execPath, [require.resolve('tsx/cli'), 'scripts/tenant-correct-email.ts', ...args], { cwd: apiRoot, env: process.env, encoding: 'utf8', timeout: 120_000 });
  const NEW = 'corrected-owner@example.com';

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(() => resetDb(ctx));

  /** A company whose founder is its only MANAGEMENT user, with an open reset link and a verified address. */
  async function soleManager(slug: string): Promise<{ f: TenantFixture; founder: string; email: string }> {
    const f = await buildTenantFixture(ctx.app, ctx, slug);
    const founder = f.ids.founder!;
    await ctx.owner.user.update({ where: { id: founder }, data: { emailVerifiedAt: new Date() } });
    await ctx.owner.passwordResetToken.create({ data: { companyId: f.companyId, userId: founder, tokenHash: 'a'.repeat(64), expiresAt: new Date(Date.now() + 3_600_000) } });
    return { f, founder, email: `${slug}@example.com` };
  }
  const cli = (f: TenantFixture, founder: string, contact: string[], execute = false) =>
    runCli(['--company', f.companyId, '--user', founder, ...contact, ...(execute ? ['--execute'] : [])]);
  const userRow = (id: string) => ctx.owner.user.findUniqueOrThrow({ where: { id } });
  const contactAudits = (companyId: string) => ctx.owner.auditLog.findMany({ where: { companyId, action: 'USER_UPDATED' } });

  it('a dry run prints that the checks passed and changes nothing', async () => {
    const { f, founder } = await soleManager('ce-dry');
    const before = await snapshotTenant(ctx, f.companyId);
    const run = cli(f, founder, ['--email', NEW]);
    expect({ status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ status: 0, stderr: '' });
    expect(run.stdout).toContain('DRY RUN');
    expect(await snapshotTenant(ctx, f.companyId)).toEqual(before);
    expect((await userRow(founder)).email).toBe('ce-dry@example.com');
    expect(await ctx.owner.passwordResetToken.count({ where: { userId: founder, usedAt: null } })).toBe(1);
  });

  it('--execute changes the email, ends sessions, spends the links, audits with no actor and keeps signupEmailKey', async () => {
    const { f, founder } = await soleManager('ce-run');
    const old = await userRow(founder);
    const key = (await ctx.owner.company.findUniqueOrThrow({ where: { id: f.companyId } })).signupEmailKey;
    expect(key).not.toBeNull();
    await ctx.owner.emailVerificationToken.create({ data: { companyId: f.companyId, userId: founder, tokenHash: 'b'.repeat(64), email: old.email!, expiresAt: new Date(Date.now() + 3_600_000) } });

    const run = cli(f, founder, ['--email', NEW], true);
    expect({ status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ status: 0, stderr: '' });
    expect(run.stdout).toContain('corrected');
    expect(run.stdout).toContain('given to the email provider');

    const now = await userRow(founder);
    expect(now).toMatchObject({ email: NEW, emailVerifiedAt: null, sessionVersion: old.sessionVersion + 1 });
    expect((await ctx.owner.company.findUniqueOrThrow({ where: { id: f.companyId } })).signupEmailKey).toBe(key);
    expect(await ctx.owner.passwordResetToken.count({ where: { userId: founder, usedAt: null } })).toBe(0);
    // The old link is spent; exactly one live link, bound to the new address.
    const live = await ctx.owner.emailVerificationToken.findMany({ where: { userId: founder, usedAt: null } });
    expect(live.map((t) => t.email)).toEqual([NEW]);
    const rows = await contactAudits(f.companyId);
    const row = rows.find((r) => r.entityId === founder);
    expect(row).toMatchObject({ actorId: null, entity: 'User', after: { contactChanged: ['email'], via: 'cli' } });
    expect(JSON.stringify(row)).not.toContain(NEW);
  });

  it('sends the verification link to the new address and the notice to the old one (in-process, the sink is this process)', async () => {
    const { f, founder, email } = await soleManager('ce-mail');
    const sink = ctx.app.get(EmailRegistry).provider();
    if (!(sink instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
    sink.sent.length = 0;
    const prisma = ctx.app.get(PrismaService);
    const done = await correctTenantContact(
      { company: f.companyId, user: founder, email: NEW, execute: true },
      { prisma, audit: new AuditService(prisma), auth: ctx.app.get(AuthService) },
    );
    expect(done).toMatchObject({ executed: true, mailed: true, field: 'email', mailSends: { sent: ['notice', 'verification'], notSent: [] } });
    expect(sink.sent.map((m) => m.to).sort()).toEqual([email, NEW].sort());
    const toNew = sink.sent.find((m) => m.to === NEW)!;
    const toOld = sink.sent.find((m) => m.to === email)!;
    expect(JSON.stringify(toNew)).toContain('/verify-email?token=');
    expect(JSON.stringify(toOld)).not.toContain(NEW); // the notice never names the new address
  });

  it('T11 review M2: a manager with no old address gets the link alone, and the printout claims no notice', async () => {
    const { f, founder } = await soleManager('ce-noold');
    await ctx.owner.user.update({ where: { id: founder }, data: { email: null } });
    const sink = ctx.app.get(EmailRegistry).provider();
    if (!(sink instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
    sink.sent.length = 0;
    const prisma = ctx.app.get(PrismaService);
    const done = await correctTenantContact({ company: f.companyId, user: founder, email: NEW, execute: true }, { prisma, audit: new AuditService(prisma), auth: ctx.app.get(AuthService) });
    expect(done).toMatchObject({ executed: true, mailed: true, mailSends: { sent: ['verification'], notSent: [] } });
    expect(sink.sent.map((m) => m.to)).toEqual([NEW]);
    const printed = formatResult(done);
    expect(printed).toContain('The verification link to the new address was given to the email provider');
    expect(printed).not.toContain('notice');
  });

  it('a fault building the mails after the commit is logged by class; the saved change answers as done, mailed=false, mailFailed=true', async () => {
    const { f, founder } = await soleManager('ce-fault');
    const prisma = ctx.app.get(PrismaService);
    const auth = {
      prepareEmailChangeMail: async () => () => {
        throw new TypeError(`template broke for ${NEW}`);
      },
    };
    // Carry T-log: the "were not sent" line carries the error class and never the new address.
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const done = await correctTenantContact({ company: f.companyId, user: founder, email: NEW, execute: true }, { prisma, audit: new AuditService(prisma), auth });
      expect(done).toMatchObject({ executed: true, mailed: false, mailFailed: true, mailSends: null });
      expect((await userRow(founder)).email).toBe(NEW);
      const line = logged.mock.calls.map((args) => args.map(String).join(' ')).find((l) => l.includes(`email-change emails for user ${founder} were not sent`));
      expect(line).toContain('TypeError');
      expect(line).not.toContain(NEW);
      // A fault that does not say which send failed: no send is claimed.
      expect(formatResult(done)).toContain('the emails were NOT sent');
    } finally {
      logged.mockRestore();
    }
  });

  it('M18 (carry D2): only the new-address link fails: the notice went out, and the printout and the log say which', async () => {
    const { f, founder, email } = await soleManager('ce-half');
    const sink = ctx.app.get(EmailRegistry).provider();
    if (!(sink instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
    sink.sent.length = 0;
    const prisma = ctx.app.get(PrismaService);
    const auth = ctx.app.get(AuthService);
    const link = jest.spyOn(auth as unknown as { verifyLink: (t: string) => string }, 'verifyLink').mockImplementation(() => {
      throw new TypeError(`bad link for ${NEW}`);
    });
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    try {
      const done = await correctTenantContact({ company: f.companyId, user: founder, email: NEW, execute: true }, { prisma, audit: new AuditService(prisma), auth });
      expect(done).toMatchObject({ executed: true, mailed: false, mailFailed: true, mailSends: { notSent: ['verification'], sent: ['notice'] } });
      expect((await userRow(founder)).email).toBe(NEW);
      expect(sink.sent.map((m) => m.to)).toEqual([email]);
      const printed = formatResult(done);
      expect(printed).toContain('Given to the email provider (delivery is not confirmed): the notice to the old address.');
      expect(printed).toContain('NOT sent (a fault building it; see the log): the verification link to the new address');
      expect(printed).not.toContain('the emails were NOT sent');
      const lines = logged.mock.calls.map((args) => args.map(String).join(' '));
      expect(lines.find((l) => l.includes(`email-change emails for user ${founder} were not sent`))).toContain('verification TypeError');
      expect(lines.join('\n')).not.toContain(NEW);
    } finally {
      link.mockRestore();
      logged.mockRestore();
    }
  });

  it('--phone changes the phone only: no mail, no session change', async () => {
    const { f, founder } = await soleManager('ce-phone');
    const old = await userRow(founder);
    const run = cli(f, founder, ['--phone', '+254712345678'], true);
    expect({ status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ status: 0, stderr: '' });
    expect(await userRow(founder)).toMatchObject({ phone: '+254712345678', email: old.email, sessionVersion: old.sessionVersion });
    expect((await contactAudits(f.companyId)).find((r) => r.entityId === founder)).toMatchObject({ actorId: null, after: { contactChanged: ['phone'], via: 'cli' } });
  });

  describe('refusals change nothing', () => {
    const refused = async (f: TenantFixture, founder: string, args: string[], message: string) => {
      const before = await snapshotTenant(ctx, f.companyId);
      const run = cli(f, founder, args, true);
      expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 1, stderr: expect.stringContaining(message) });
      expect(await snapshotTenant(ctx, f.companyId)).toEqual(before);
    };

    it('a second active MANAGEMENT user exists (and an inactive one does not count)', async () => {
      const { f, founder } = await soleManager('ce-two');
      const second = await ctx.owner.user.create({
        data: { companyId: f.companyId, role: 'MANAGEMENT', name: 'Second', email: 'second-ce-two@example.com', passwordHash: 'x' },
      });
      await refused(f, founder, ['--email', NEW], 'another active MANAGEMENT user');
      await ctx.owner.user.update({ where: { id: second.id }, data: { active: false } });
      expect(cli(f, founder, ['--email', NEW]).status).toBe(0); // control: with the colleague inactive the same arguments pass
    });

    it('a disposable domain', async () => {
      const { f, founder } = await soleManager('ce-disp');
      await refused(f, founder, ['--email', 'someone@10minutemail.be'], 'disposable');
    });

    it('an address held by a user of this or of another company', async () => {
      const { f, founder } = await soleManager('ce-col-a');
      const other = await buildTenantFixture(ctx.app, ctx, 'ce-col-b');
      await refused(f, founder, ['--email', 'ce-col-b@example.com'], 'held by a user');
      await refused(f, founder, ['--email', 'manager-ce-col-a@example.com'], 'held by a user');
      expect((await userRow(other.ids.founder!)).email).toBe('ce-col-b@example.com');
    });

    it('an inactive user', async () => {
      const { f, founder } = await soleManager('ce-off');
      await ctx.owner.user.update({ where: { id: founder }, data: { active: false } });
      await refused(f, founder, ['--email', NEW], 'inactive');
    });

    it('a de-identified user (still active, so only the audit row stops it)', async () => {
      const { f, founder } = await soleManager('ce-deid');
      await ctx.owner.auditLog.create({ data: { companyId: f.companyId, actorId: null, action: 'USER_ANONYMISED', entity: 'User', entityId: founder, after: { name: 'Former user #1', via: 'cli' } } });
      await refused(f, founder, ['--email', NEW], 'de-identified');
    });

    it('an unknown user and a user of another company', async () => {
      const { f } = await soleManager('ce-unk');
      const other = await buildTenantFixture(ctx.app, ctx, 'ce-unk-b');
      await refused(f, '00000000-0000-4000-8000-000000000000', ['--email', NEW], 'no user');
      await refused(f, other.ids.founder!, ['--email', NEW], 'no user');
    });
  });
});
