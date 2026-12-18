import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import request from 'supertest';
import { OffChecker } from '../src/auth/breached-password/breached-password.checker';
import { PasswordService } from '../src/auth/password.service';
import { PlatformDirectoryService } from '../src/platform/platform-directory.service';
import { readPasswordLine, resolvePassword } from '../scripts/password-input';
import { deactivatePlatformAdmin, formatAdminList, listPlatformAdmins, reactivatePlatformAdmin } from '../scripts/platform-admin';
import { createPlatformAdmin } from '../scripts/create-platform-admin';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { enrollAdminDirectly, platformLogin } from './helpers/platform';

const PASSWORD = 'platform admin passphrase';
const A = 'alpha@cli.test';
const B = 'bravo@cli.test';

/** M11 Task 7 (Ruling M11-j): platform:admin list / deactivate / reactivate, and --password-stdin. */
describe('platform:admin and --password-stdin (M11 Task 7)', () => {
  let ctx: TestApp;
  let directory: PlatformDirectoryService;
  const deps = () => ({ directory });
  const admin = (email: string) => ctx.owner.platformAdmin.findUniqueOrThrow({ where: { email } });
  const seed = async (email: string) => {
    await ctx.owner.platformAdmin.create({ data: { email, name: email, passwordHash: await new PasswordService().hash(PASSWORD) } });
  };
  const apiRoot = join(__dirname, '..');
  const childEnv = (extra: Record<string, string> = {}) => {
    const { PLATFORM_ADMIN_PASSWORD: _unset, ...rest } = process.env;
    return { ...rest, ...extra };
  };
  const runCli = (script: string, args: string[], opts: { input?: string; env?: NodeJS.ProcessEnv } = {}) =>
    spawnSync(process.execPath, [require.resolve('tsx/cli'), `scripts/${script}.ts`, ...args], {
      cwd: apiRoot,
      env: opts.env ?? childEnv(),
      input: opts.input ?? '',
      encoding: 'utf8',
      timeout: 60_000,
    });

  beforeAll(async () => {
    ctx = await createTestApp();
    directory = ctx.app.get(PlatformDirectoryService);
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx);
    await seed(A);
    await seed(B);
  });

  describe('list', () => {
    it('prints id, email, active, MFA and createdAt, and nothing secret', async () => {
      await enrollAdminDirectly(ctx, A);
      await ctx.owner.platformAdmin.update({ where: { email: A }, data: { recoveryCodeHashes: ['deadbeefdeadbeef'], totpPendingEnc: 'v1.pending-blob' } });
      const rows = await listPlatformAdmins(deps());
      expect(rows.map((r) => ({ email: r.email, active: r.active, mfaEnrolled: r.mfaEnrolled }))).toEqual([
        { email: A, active: true, mfaEnrolled: true },
        { email: B, active: true, mfaEnrolled: false },
      ]);
      expect(Object.keys(rows[0]!).sort()).toEqual(['active', 'createdAt', 'email', 'id', 'mfaEnrolled']);
      const out = formatAdminList(rows);
      const a = await admin(A);
      for (const secret of [a.passwordHash, a.totpSecretEnc!, 'deadbeefdeadbeef', 'v1.pending-blob', '$argon2']) expect(out).not.toContain(secret);
      expect(out.split('\n')[0]).toMatch(/^id\s+email\s+active\s+mfa\s+createdAt$/);
      expect(out).toContain(a.id);
      expect(out).toContain(a.createdAt.toISOString());
    });

    it('runs as a CLI process', () => {
      const run = runCli('platform-admin', ['list']);
      expect({ status: run.status }).toEqual({ status: 0 });
      expect(run.stdout).toContain(A);
      expect(run.stdout).toContain(B);
      expect(run.stdout).not.toContain('$argon2');
    }, 120_000);
  });

  describe('deactivate / reactivate', () => {
    it('deactivating an admin refuses their token on the next platform request, and audits with the id only', async () => {
      await enrollAdminDirectly(ctx, A);
      const { accessToken } = await platformLogin(ctx, A, PASSWORD);
      await request(ctx.app.getHttpServer()).get('/platform/companies').set('Authorization', `Bearer ${accessToken}`).expect(200);
      const before = await admin(A);

      await expect(deactivatePlatformAdmin(` ${A.toUpperCase()} `, deps())).resolves.toEqual({ id: before.id, email: A });

      expect(await admin(A)).toMatchObject({ active: false, sessionVersion: before.sessionVersion + 1 });
      await request(ctx.app.getHttpServer()).get('/platform/companies').set('Authorization', `Bearer ${accessToken}`).expect(401);
      const rows = await ctx.owner.platformAuditLog.findMany({ where: { action: 'PLATFORM_ADMIN_DEACTIVATED' } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ platformAdminId: null, details: { via: 'cli', targetAdminId: before.id } });
      expect(JSON.stringify(rows[0])).not.toContain(A);
    });

    it('refuses the last active admin, changes nothing and writes no audit row', async () => {
      await deactivatePlatformAdmin(A, deps());
      const before = await admin(B);
      await expect(deactivatePlatformAdmin(B, deps())).rejects.toThrow(/last active platform admin/);
      expect(await admin(B)).toEqual(before);
      expect(await ctx.owner.platformAuditLog.count({ where: { action: 'PLATFORM_ADMIN_DEACTIVATED' } })).toBe(1);
    });

    it('two parallel deactivations of the last two admins cannot both succeed', async () => {
      const results = await Promise.allSettled([deactivatePlatformAdmin(A, deps()), deactivatePlatformAdmin(B, deps())]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await ctx.owner.platformAdmin.count({ where: { active: true } })).toBe(1);
    });

    it('refuses an unknown, invalid or already inactive admin', async () => {
      await expect(deactivatePlatformAdmin('nobody@cli.test', deps())).rejects.toThrow(/no platform admin/);
      await expect(deactivatePlatformAdmin('not-an-email', deps())).rejects.toThrow(/invalid input: email/);
      await deactivatePlatformAdmin(A, deps());
      await expect(deactivatePlatformAdmin(A, deps())).rejects.toThrow(/already inactive/);
      expect((await admin(A)).sessionVersion).toBe(1);
      expect(await ctx.owner.platformAuditLog.count()).toBe(1);
    });

    it('reactivating restores sign-in, bumps nothing further, and audits', async () => {
      await deactivatePlatformAdmin(A, deps());
      await request(ctx.app.getHttpServer()).post('/platform/auth/login').send({ email: A, password: PASSWORD }).expect(401);
      const before = await admin(A);
      await expect(reactivatePlatformAdmin(A, deps())).resolves.toEqual({ id: before.id, email: A });
      expect(await admin(A)).toMatchObject({ active: true, sessionVersion: before.sessionVersion });
      await request(ctx.app.getHttpServer()).post('/platform/auth/login').send({ email: A, password: PASSWORD }).expect(200);
      const rows = await ctx.owner.platformAuditLog.findMany({ where: { action: 'PLATFORM_ADMIN_REACTIVATED' } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ platformAdminId: null, details: { via: 'cli', targetAdminId: before.id } });
      expect(JSON.stringify(rows[0])).not.toContain(A);
      await expect(reactivatePlatformAdmin(A, deps())).rejects.toThrow(/already active/);
      await expect(reactivatePlatformAdmin('nobody@cli.test', deps())).rejects.toThrow(/no platform admin/);
    });

    it('runs as a CLI process: deactivate, the last-admin refusal (exit 1), reactivate, usage', async () => {
      const a = await admin(A);
      const d = runCli('platform-admin', ['deactivate', '--email', A]);
      expect({ status: d.status, out: d.stdout }).toEqual({ status: 0, out: expect.stringContaining(`platform admin deactivated: ${A} (${a.id})`) });
      const last = runCli('platform-admin', ['deactivate', '--email', B]);
      expect(last.status).toBe(1);
      expect(last.stderr).toMatch(/last active platform admin/);
      const r = runCli('platform-admin', ['reactivate', `--email=${A}`]);
      expect({ status: r.status, out: r.stdout }).toEqual({ status: 0, out: expect.stringContaining('platform admin reactivated') });
      const usage = runCli('platform-admin', ['deactivate']);
      expect(usage.status).toBe(1);
      expect(usage.stderr).toContain('usage: platform:admin list');
      expect(await ctx.owner.platformAuditLog.count({ where: { action: { in: ['PLATFORM_ADMIN_DEACTIVATED', 'PLATFORM_ADMIN_REACTIVATED'] } } })).toBe(2);
    }, 180_000);
  });

  describe('--password-stdin', () => {
    const feed = (text: string) => {
      const s = new PassThrough();
      s.end(text);
      return s;
    };

    it('reads one line and strips the trailing newline (LF or CRLF), keeping inner and leading spaces', async () => {
      await expect(readPasswordLine(feed('hunter two three\n'))).resolves.toBe('hunter two three');
      await expect(readPasswordLine(feed('crlf password\r\n'))).resolves.toBe('crlf password');
      await expect(readPasswordLine(feed(' spaced out \n'))).resolves.toBe(' spaced out ');
      await expect(readPasswordLine(feed('no newline at all'))).resolves.toBe('no newline at all');
      await expect(readPasswordLine(feed('first line\nsecond line\n'))).resolves.toBe('first line');
    });

    it('refuses an empty value and a terminal', async () => {
      await expect(readPasswordLine(feed(''))).rejects.toThrow(/empty/);
      await expect(readPasswordLine(feed('\n'))).rejects.toThrow(/empty/);
      await expect(readPasswordLine(Object.assign(new PassThrough(), { isTTY: true }))).rejects.toThrow(/terminal/);
    });

    it('takes stdin or the environment, and refuses both together', async () => {
      await expect(resolvePassword({ passwordStdin: true, envValue: undefined, stdin: feed('from stdin\n') })).resolves.toBe('from stdin');
      await expect(resolvePassword({ passwordStdin: false, envValue: 'from env', stdin: feed('ignored\n') })).resolves.toBe('from env');
      await expect(resolvePassword({ passwordStdin: false, envValue: '', stdin: feed('') })).resolves.toBeUndefined();
      await expect(resolvePassword({ passwordStdin: true, envValue: 'from env', stdin: feed('from stdin\n') })).rejects.toThrow(/not both/);
    });

    it('platform:create-admin takes the password from stdin; both sources, or an empty line, exit 1 and create nothing', async () => {
      const pw = 'a long stdin passphrase';
      const base = ['--email', 'piped@cli.test', '--name', 'Piped', '--password-stdin'];
      const both = runCli('create-platform-admin', base, { input: `${pw}\n`, env: childEnv({ PLATFORM_ADMIN_PASSWORD: pw }) });
      expect(both.status).toBe(1);
      expect(both.stderr).toMatch(/not both/);
      const empty = runCli('create-platform-admin', base, { input: '\n' });
      expect(empty.status).toBe(1);
      expect(empty.stderr).toMatch(/empty/);
      expect(await ctx.owner.platformAdmin.count({ where: { email: 'piped@cli.test' } })).toBe(0);

      const ok = runCli('create-platform-admin', base, { input: `${pw}\n`, env: childEnv({ BREACHED_PASSWORD_CHECK: 'off' }) });
      expect({ status: ok.status, out: ok.stdout }).toEqual({ status: 0, out: expect.stringContaining('piped@cli.test') });
      expect(ok.stdout + ok.stderr).not.toContain(pw);
      const row = await admin('piped@cli.test');
      expect(await new PasswordService().verify(row.passwordHash, pw)).toBe(true);
      // M19 (T5, D-181): the creation is in the platform trail, by id (never the email or the name).
      expect(await ctx.owner.platformAuditLog.findMany({ where: { action: 'PLATFORM_ADMIN_CREATED' }, select: { platformAdminId: true, companyId: true, details: true } })).toEqual([
        { platformAdminId: null, companyId: null, details: { via: 'cli', targetAdminId: row.id } },
      ]);
      // The environment variable still works as the fallback.
      const env = runCli('create-platform-admin', ['--email', 'env@cli.test', '--name', 'Env'], { env: childEnv({ PLATFORM_ADMIN_PASSWORD: pw, BREACHED_PASSWORD_CHECK: 'off' }) });
      expect(env.status).toBe(0);
      // Neither source given.
      const none = runCli('create-platform-admin', ['--email', 'none@cli.test', '--name', 'None']);
      expect(none.status).toBe(1);
      expect(none.stderr).toMatch(/--password-stdin, or PLATFORM_ADMIN_PASSWORD/);
    }, 240_000);

    it('platform:reset-mfa takes the new password from stdin, and refuses both sources', async () => {
      const pw = 'a fresh stdin passphrase';
      const before = (await admin(A)).passwordHash;
      const both = runCli('reset-platform-mfa', ['--email', A, '--password-stdin'], { input: `${pw}\n`, env: childEnv({ PLATFORM_ADMIN_PASSWORD: pw }) });
      expect(both.status).toBe(1);
      expect((await admin(A)).passwordHash).toBe(before);
      const ok = runCli('reset-platform-mfa', ['--email', A, '--password-stdin'], { input: `${pw}\n`, env: childEnv({ BREACHED_PASSWORD_CHECK: 'off' }) });
      expect({ status: ok.status, out: ok.stdout }).toEqual({ status: 0, out: expect.stringContaining('password replaced') });
      expect(ok.stdout + ok.stderr).not.toContain(pw);
      expect(await new PasswordService().verify((await admin(A)).passwordHash, pw)).toBe(true);
    }, 180_000);

    it('createPlatformAdmin is unchanged for in-process callers', async () => {
      await expect(
        createPlatformAdmin({ email: 'inproc@cli.test', name: 'In', password: 'an in-process passphrase' }, { directory, passwords: new PasswordService(), breached: new OffChecker() }),
      ).resolves.toMatchObject({ email: 'inproc@cli.test' });
    });
  });

  describe('runbook section 3', () => {
    const runbook = readFileSync(join(__dirname, '../../../docs/runbooks/platform-mfa.md'), 'utf8');
    it('documents the CLI forms, the piped railway ssh form, and no longer gives deactivation SQL', () => {
      expect(runbook).toContain('platform-admin.js deactivate --email');
      expect(runbook).toContain('platform-admin.js reactivate --email');
      expect(runbook).toContain('platform-admin.js list');
      expect(runbook).toContain('--password-stdin');
      expect(runbook).not.toMatch(/UPDATE platform_admins SET active/);
    });
  });
});
