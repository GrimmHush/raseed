import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import request from 'supertest';
import type { PrismaClient } from '@prisma/client';
import { DAY_MS } from '@raseed/shared';
import { PasswordService } from '../src/auth/password.service';
import { anonymiseUser, planAnonymise } from '../scripts/privacy-anonymise-user';
import { ownerClient } from '../scripts/tenant-delete';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { raceOnCompanyLock } from './helpers/company-lock';
import { buildTenantFixture, snapshotTenant, type TenantFixture } from './helpers/tenancy-fixtures';

/**
 * M16 Task 4 (audit-15 L24, L25; O4; M16-c): privacy:user-export and privacy:anonymise-user. The CLIs are spawned as
 * the operator runs them (tsx, the test database's URLs); the refusals call the anonymise functions in-process as the
 * owner role, which is what the CLI connects as. `ctx.owner` (the superuser) only arranges and checks, outside RLS.
 */
/** The export's JSON, as far as these tests read it. */
type Row = { id: string } & Record<string, unknown>;
interface ExportOut {
  tenantUser: {
    user: Record<string, unknown>;
    company: unknown;
    mfa: unknown;
    passwordResetLinks: unknown;
    emailVerificationLinks: unknown;
    syncCommands: unknown;
    auditLogs: Row[];
    records: Record<'movements' | 'transfers' | 'editRequests' | 'imports' | 'assetAssignments' | 'paymentsRecorded', Row[]>;
  };
  platformAdmin: unknown;
}

describe('privacy CLIs (M16 Task 4)', () => {
  let ctx: TestApp;
  let owner: PrismaClient;
  const passwords = new PasswordService();
  const PASSWORD = 'correct horse battery';
  const apiRoot = join(__dirname, '..');
  const runCli = (script: string, args: string[]) =>
    spawnSync(process.execPath, [require.resolve('tsx/cli'), `scripts/${script}.ts`, ...args], { cwd: apiRoot, env: process.env, encoding: 'utf8', timeout: 120_000 });
  const http = () => request(ctx.app.getHttpServer());
  const hex = () => randomBytes(32).toString('hex');
  const ago = (days: number) => new Date(Date.now() - days * DAY_MS);

  beforeAll(async () => {
    ctx = await createTestApp();
    owner = ownerClient(process.env.TEST_MIGRATION_DATABASE_URL);
  });
  afterAll(async () => {
    await owner.$disconnect();
    await ctx.close();
  });
  beforeEach(() => resetDb(ctx));

  /** Decoys a leak would carry: digests, the TOTP secret and the recovery hashes of `userId`. */
  async function seedSecrets(f: TenantFixture, userId: string, tag: string) {
    const decoys = { reset: hex(), verify: hex(), recovery: hex(), secret: `v2.k1.SECRET-${tag}-${hex()}` };
    const { companyId } = f;
    await ctx.owner.userMfa.create({ data: { companyId, userId, totpSecretEnc: decoys.secret, totpEnabledAt: ago(3), recoveryCodeHashes: [decoys.recovery] } });
    await ctx.owner.user.update({ where: { id: userId }, data: { mfaEnabled: true, passwordHash: await passwords.hash(PASSWORD) } });
    await ctx.owner.passwordResetToken.create({ data: { companyId, userId, tokenHash: decoys.reset, expiresAt: ago(-1) } });
    await ctx.owner.emailVerificationToken.create({ data: { companyId, userId, tokenHash: decoys.verify, email: `verify-${tag}@example.com`, expiresAt: ago(-1) } });
    await ctx.owner.syncCommand.create({ data: { companyId, id: `cmd-${tag}`, userId, deviceId: `device-${tag}`, type: 'RECEIPT', resultId: f.ids.movement! } });
    return decoys;
  }

  describe('privacy:user-export', () => {
    it('streams only that user\'s rows as JSON on stdout: no hash, no secret, no digest, nothing of a colleague or another company', async () => {
      const a = await buildTenantFixture(ctx.app, ctx, 'px-a');
      const b = await buildTenantFixture(ctx.app, ctx, 'px-b');
      const target = a.ids.storesManagerUser!;
      const colleague = a.ids.user!;
      const mine = await seedSecrets(a, target, 'target');
      const theirs = await seedSecrets(a, colleague, 'colleague');
      const other = await seedSecrets(b, b.ids.storesManagerUser!, 'other');
      await ctx.owner.user.update({ where: { id: target }, data: { lastLoginAt: ago(1), lastLoginIp: '203.0.113.7', lastLoginDevice: 'Chrome · Windows', lastLoginDeviceId: 'device-target', termsVersion: 'terms-px', termsAcceptedAt: new Date('2027-01-15T09:30:00.123Z'), privacyVersion: 'privacy-px', termsAcceptedCapacity: 'Director' } });
      const payment = await ctx.owner.payment.create({ data: { companyId: a.companyId, invoiceId: a.ids.invoice!, amountKes: 1000, method: 'BANK_TRANSFER', paidAt: ago(2), recordedById: target } });
      // About the user: one made by a manager (the manager's ip and device), one with no actor (a failed sign-in).
      const byManager = await ctx.owner.auditLog.create({
        data: { companyId: a.companyId, actorId: a.ids.founder!, action: 'USER_UPDATED', entity: 'User', entityId: target, ip: '192.0.2.50', deviceId: 'device-founder', after: { role: 'STORES_MANAGER' } },
      });
      const noActor = await ctx.owner.auditLog.create({
        data: { companyId: a.companyId, actorId: null, action: 'USER_LOGIN_FAILED', entity: 'User', entityId: target, ip: '192.0.2.77', deviceId: 'device-attempt' },
      });

      // Mixed case and spaces: the CLI normalises the address as signup stores it.
      const run = runCli('privacy-user-export', ['  Manager-PX-A@Example.com ']);
      expect({ status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ status: 0, stderr: '' });
      const data = JSON.parse(run.stdout) as ExportOut; // stdout is the JSON alone: Nest's boot line went to stderr
      expect(run.stderr).toContain('database session TimeZone');

      const out = data.tenantUser;
      expect(data.platformAdmin).toBeNull();
      expect(out.company).toEqual({ id: a.companyId, name: a.companyName });
      expect(Object.keys(out.user).sort()).toEqual(
        ['id', 'companyId', 'name', 'email', 'phone', 'role', 'locale', 'homeProjectId', 'active', 'createdAt', 'lastLoginAt', 'lastLoginDevice', 'lastLoginIp', 'emailVerifiedAt', 'mfaEnabled', 'termsVersion', 'termsAcceptedAt', 'privacyVersion', 'termsAcceptedCapacity'].sort(),
      );
      expect(out.user).toMatchObject({ id: target, email: 'manager-px-a@example.com', lastLoginIp: '203.0.113.7', mfaEnabled: true });
      // M16-g: the user's own acceptance record (the controller's ruling after Task 6).
      expect(out.user).toMatchObject({ termsVersion: 'terms-px', termsAcceptedAt: '2027-01-15T09:30:00.123Z', privacyVersion: 'privacy-px', termsAcceptedCapacity: 'Director' });
      expect(out.mfa).toEqual({ enabledAt: expect.any(String) });
      expect(out.passwordResetLinks).toEqual([{ createdAt: expect.any(String), expiresAt: expect.any(String), usedAt: null }]);
      expect(out.emailVerificationLinks).toEqual([{ createdAt: expect.any(String), expiresAt: expect.any(String), usedAt: null }]);
      expect(out.syncCommands).toEqual([{ id: 'cmd-target', deviceId: 'device-target', type: 'RECEIPT', appliedAt: expect.any(String) }]);

      // Nothing secret, and nothing of the colleague or of company B (decoys of all three were seeded).
      for (const banned of [
        '$argon2', 'passwordHash', 'sessionVersion', 'activeDeviceId', 'tokenHash', 'totpSecretEnc', 'totpPendingEnc', 'recoveryCodeHashes',
        mine.reset, mine.verify, mine.recovery, mine.secret, theirs.reset, theirs.secret, 'cmd-colleague', 'keepertwo-px-a@example.com',
        other.reset, other.secret, b.companyId, b.ids.storesManagerUser!, b.ids.transfer!, 'Company px-b',
      ]) {
        expect({ banned, found: run.stdout.includes(banned) }).toEqual({ banned, found: false });
      }

      // The records: exactly the rows that name the user, compared with the database.
      const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
      const movements = await ctx.owner.movement.findMany({ where: { createdById: target }, select: { id: true } });
      expect(movements.length).toBeGreaterThan(0); // the transfers' dispatch movements
      expect(ids(out.records.movements)).toEqual(ids(movements));
      expect(out.records.transfers.map((t) => [t.id, t.as]).sort()).toEqual(
        [[a.ids.transfer, ['dispatched']], [a.ids.transferToP1, ['dispatched']]].sort(),
      );
      expect(out.records.imports).toEqual([{ id: a.ids.importJob, as: ['created'], createdAt: expect.any(String), committedAt: null, reversedAt: null }]);
      expect(out.records.assetAssignments).toEqual([{ id: a.ids.assetAssignment, as: ['issued'], issuedAt: expect.any(String), returnedAt: null }]);
      expect(out.records.paymentsRecorded).toEqual([{ id: payment.id, paidAt: expect.any(String) }]);
      expect(out.records.editRequests).toEqual([]); // the fixture's edit request is the colleague's

      const audit = await ctx.owner.auditLog.findMany({ where: { OR: [{ actorId: target }, { entity: 'User', entityId: target }] }, select: { id: true } });
      expect(audit.length).toBeGreaterThan(0);
      expect(ids(out.auditLogs)).toEqual(ids(audit));
      for (const row of out.auditLogs) {
        const about = row.entity === 'User' && row.entityId === target;
        expect({ id: row.id, about, hasBody: 'after' in row || 'before' in row }).toEqual({ id: row.id, about, hasBody: about });
      }
      const exported = (id: string) => out.auditLogs.find((r) => r.id === id);
      expect(exported(byManager.id)).toMatchObject({ actorId: a.ids.founder, after: { role: 'STORES_MANAGER' } });
      expect(exported(byManager.id)).not.toHaveProperty('ip');
      expect(exported(byManager.id)).not.toHaveProperty('deviceId');
      expect(run.stdout).not.toContain('192.0.2.50');
      expect(exported(noActor.id)).toMatchObject({ actorId: null, ip: '192.0.2.77', deviceId: 'device-attempt' });

      // By id, B's founder: only B.
      const byId = runCli('privacy-user-export', [b.ids.founder!]);
      expect(byId.status).toBe(0);
      const bOut = JSON.parse(byId.stdout).tenantUser;
      expect(bOut.user).toMatchObject({ id: b.ids.founder, companyId: b.companyId, email: 'px-b@example.com' });
      expect(byId.stdout.includes('$argon2') || byId.stdout.includes(a.companyId)).toBe(false);
    }, 240_000);

    it('a platform admin: the row without hash, secret or session version, and their platform audit rows only', async () => {
      const secret = `v1.SECRET-${hex()}`;
      const admin = await ctx.owner.platformAdmin.create({
        data: { email: 'ops@raseed.example', name: 'Ops Person', passwordHash: await passwords.hash(PASSWORD), totpSecretEnc: secret, totpEnabledAt: ago(5) },
      });
      const otherAdmin = await ctx.owner.platformAdmin.create({ data: { email: 'other@raseed.example', name: 'Other', passwordHash: 'x' } });
      await ctx.owner.platformAuditLog.create({ data: { platformAdminId: admin.id, action: 'PLATFORM_SIGNED_IN', ip: '198.51.100.4' } });
      await ctx.owner.platformAuditLog.create({ data: { platformAdminId: otherAdmin.id, action: 'PLATFORM_SIGNED_IN', ip: '198.51.100.9' } });

      const run = runCli('privacy-user-export', ['ops@raseed.example']);
      expect(run.status).toBe(0);
      const data = JSON.parse(run.stdout);
      expect(data.tenantUser).toBeNull();
      expect(data.platformAdmin.admin).toEqual({
        id: admin.id,
        email: 'ops@raseed.example',
        name: 'Ops Person',
        active: true,
        createdAt: expect.any(String),
        mfaEnabledAt: expect.any(String),
      });
      expect(data.platformAdmin.platformAuditLogs).toEqual([expect.objectContaining({ action: 'PLATFORM_SIGNED_IN', ip: '198.51.100.4' })]);
      expect(run.stdout.includes('$argon2') || run.stdout.includes(secret) || run.stdout.includes('198.51.100.9')).toBe(false);
    }, 120_000);

    it('an unknown user or a malformed argument exits 1 with nothing on stdout', async () => {
      const unknown = runCli('privacy-user-export', ['nobody@example.com']);
      expect({ status: unknown.status, stdout: unknown.stdout }).toEqual({ status: 1, stdout: '' });
      expect(unknown.stderr).toContain('refusing: no user or platform admin with email nobody@example.com');
      const bad = runCli('privacy-user-export', ['not an address']);
      expect({ status: bad.status, stdout: bad.stdout }).toEqual({ status: 1, stdout: '' });
      expect(bad.stderr).toContain('invalid input');
    }, 120_000);
  });

  describe('privacy:anonymise-user', () => {
    it('Review Focus 2: login and refresh work before and answer 401 after; the item card, the users list and the audit report still answer 200 with "Former user #1"; B is unchanged', async () => {
      const a = await buildTenantFixture(ctx.app, ctx, 'an-a');
      const b = await buildTenantFixture(ctx.app, ctx, 'an-b');
      const target = a.ids.user!; // P2's storekeeper: the fixture's receipt and edit request are theirs
      await seedSecrets(a, target, 'an-target');
      // M16-g: an acceptance record, which anonymising keeps (no identifying data; it is the proof of acceptance). M17-l:
      // the capacity is a job title, kept too, as proof.
      const acceptance = { termsVersion: 'terms-an', termsAcceptedAt: new Date('2027-01-15T09:30:00.123Z'), privacyVersion: 'privacy-an', termsAcceptedCapacity: 'Director' };
      await ctx.owner.user.update({ where: { id: target }, data: { mfaEnabled: false, phone: '+254700000001', ...acceptance } });
      await ctx.owner.userMfa.delete({ where: { userId: target } }); // sign in with the password alone
      const email = 'keepertwo-an-a@example.com';
      const old = await ctx.owner.user.findUniqueOrThrow({ where: { id: target } });

      const login = await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: 'device-an' }).expect(200);
      const cookie = (login.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('raseed_rt='))!.split(';')[0]!;
      await http().post('/auth/refresh').set('Cookie', cookie).send({}).expect(200);
      await ctx.owner.userMfa.create({ data: { companyId: a.companyId, userId: target, totpSecretEnc: 'v2.k1.x', recoveryCodeHashes: [hex()] } });

      const aBefore = await snapshotTenant(ctx, a.companyId);
      const bBefore = await snapshotTenant(ctx, b.companyId);
      const dry = runCli('privacy-anonymise-user', [target]);
      expect(dry.status).toBe(0);
      expect(dry.stdout).toContain('DRY RUN: nothing was changed.');
      expect(dry.stdout).toContain('Former user #1');
      expect(await snapshotTenant(ctx, a.companyId)).toEqual(aBefore);

      const run = runCli('privacy-anonymise-user', [target, '--execute']);
      expect({ status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ status: 0, stderr: '' });
      expect(run.stdout).toContain(`anonymised user ${target}`);
      expect(run.stdout).toContain('(database role raseed_owner)'); // the CLI's connection: the owner, not the superuser

      const row = await ctx.owner.user.findUniqueOrThrow({ where: { id: target } });
      expect(row).toMatchObject({
        name: 'Former user #1',
        email: null,
        phone: null,
        lastLoginAt: null,
        lastLoginDeviceId: null,
        lastLoginDevice: null,
        lastLoginIp: null,
        activeDeviceId: null,
        emailVerifiedAt: null,
        active: false,
        mfaEnabled: false,
        sessionVersion: old.sessionVersion + 2, // + 1 at the login above, + 1 here
        role: old.role,
        homeProjectId: old.homeProjectId,
        ...acceptance,
      });
      expect(row.passwordHash).toMatch(/^\$argon2id\$/);
      expect(row.passwordHash).not.toBe(old.passwordHash);
      expect(await passwords.verify(row.passwordHash, PASSWORD)).toBe(false);
      expect(await ctx.owner.userMfa.count({ where: { userId: target } })).toBe(0);
      expect(await ctx.owner.passwordResetToken.count({ where: { userId: target } })).toBe(0);
      expect(await ctx.owner.emailVerificationToken.count({ where: { userId: target } })).toBe(0);
      const [audit, ...more] = await ctx.owner.auditLog.findMany({ where: { action: 'USER_ANONYMISED' } });
      expect(more).toEqual([]);
      expect(audit).toMatchObject({ companyId: a.companyId, actorId: null, entity: 'User', entityId: target, before: null });
      expect(audit!.after).toEqual({ name: 'Former user #1', via: 'cli' });
      // The ledger and the trail keep the id.
      expect(await ctx.owner.movement.count({ where: { createdById: target } })).toBeGreaterThan(0);
      expect(await snapshotTenant(ctx, b.companyId)).toEqual(bBefore);

      // Can no longer sign in, refresh or be found by the address.
      await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: 'device-an' }).expect(401);
      await http().post('/auth/refresh').set('Cookie', cookie).send({}).expect(401);
      const lookup = runCli('privacy-user-export', [email]);
      expect({ status: lookup.status, stdout: lookup.stdout }).toEqual({ status: 1, stdout: '' });

      // What they did still renders, under the placeholder.
      const mgmt = (path: string) => http().get(path).set('Authorization', `Bearer ${a.tokens.management}`);
      const card = (await mgmt(`/items/${a.ids.item}/card?projectId=${a.ids.projectP2}`).expect(200)).body.rows as { id: string; createdById: string }[];
      expect(card.find((r) => r.id === a.ids.movement)).toMatchObject({ createdById: target });
      const users = (await mgmt('/users').expect(200)).body.users as { id: string; name: string; email: string | null; active: boolean }[];
      // M17 (M17-i): the row the CLI wrote is what the API reads as de-identified.
      expect(users.find((u) => u.id === target)).toMatchObject({ name: 'Former user #1', email: null, active: false, deIdentified: true });
      const day = (offset: number) => new Date(Date.now() + offset * DAY_MS).toISOString().slice(0, 10);
      const res = await mgmt(`/reports/AUDIT_LOG?from=${day(-1)}&to=${day(1)}`);
      expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null });
      const report = res.body.rows as { actor: string }[];
      expect(report.some((r) => r.actor === 'Former user #1')).toBe(true);
      expect(JSON.stringify(report)).not.toContain(email);

      // A second run is refused; the next user of the company is #2.
      const again = runCli('privacy-anonymise-user', [target, '--execute']);
      expect(again.status).toBe(1);
      expect(again.stderr).toContain('already anonymised');
      const next = await anonymiseUser(owner, a.companyId, a.ids.storekeeperP1User!, { execute: true, companyDeletedNext: false }, 'x', new Date());
      expect(next.placeholder).toBe('Former user #2');
    }, 300_000);

    it('refuses the signup owner without --company-deleted-next and the last active MANAGEMENT of a company in use; a refusal writes nothing', async () => {
      const a = await buildTenantFixture(ctx.app, ctx, 'ar-a');
      const founder = a.ids.founder!;
      const flags = (companyDeletedNext = false) => ({ execute: true, companyDeletedNext });
      const go = (userId: string, deleteNext = false) => anonymiseUser(owner, a.companyId, userId, flags(deleteNext), 'x', new Date());
      const unchanged = async (attempt: () => Promise<unknown>, message: string) => {
        const before = await snapshotTenant(ctx, a.companyId);
        await expect(attempt()).rejects.toThrow(message);
        expect(await snapshotTenant(ctx, a.companyId)).toEqual(before);
      };

      // The founder is the signup owner (companies.signupEmailKey) and here also the only manager.
      await unchanged(() => go(founder), 'refusing: this is the signup owner');
      await unchanged(() => planAnonymise(owner, a.companyId, founder, flags(), new Date()), 'refusing: this is the signup owner');

      // A second manager; the founder steps down. The second is now the last active MANAGEMENT of a TRIALING company.
      const second = await ctx.owner.user.create({
        data: { companyId: a.companyId, homeProjectId: a.ids.projectP1, role: 'MANAGEMENT', name: 'Second ar-a', email: 'second-ar-a@example.com', passwordHash: 'x' },
      });
      await ctx.owner.user.update({ where: { id: founder }, data: { active: false } });
      await unchanged(() => go(founder), 'refusing: this is the signup owner'); // inactive, not a manager any more: still the key's owner
      // Address corrected (no longer matches signupEmailKey), demoted, then with no address at all: still the earliest user.
      await ctx.owner.user.update({ where: { id: founder }, data: { email: 'corrected-ar-a@example.com', role: 'STOREKEEPER' } });
      await unchanged(() => go(founder), 'refusing: this is the signup owner');
      await ctx.owner.user.update({ where: { id: founder }, data: { email: null } });
      await unchanged(() => go(founder), 'refusing: this is the signup owner');
      // A non-founder whose address is a variant of the signup one (D-095 key match) is refused too.
      const variant = await ctx.owner.user.create({
        data: { companyId: a.companyId, homeProjectId: a.ids.projectP1, role: 'STOREKEEPER', name: 'Variant ar-a', email: 'ar-a+x@example.com', passwordHash: 'x' },
      });
      await unchanged(() => go(variant.id), 'refusing: this is the signup owner');
      await unchanged(() => go(second.id), 'refusing: the last active MANAGEMENT user of a company that is TRIALING');
      await unchanged(() => go(second.id, true), 'refusing: the last active MANAGEMENT user of a company that is TRIALING'); // the flag never covers a live company
      for (const status of ['ACTIVE', 'GRACE'] as const) {
        const periodEndsAt = status === 'ACTIVE' ? ago(-10) : ago(2); // GRACE: the period ended 2 days ago
        await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: { status: 'ACTIVE', periodEndsAt } });
        await unchanged(() => go(second.id, true), `of a company that is ${status}`);
      }
      // READ_ONLY: only with --company-deleted-next.
      await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: { status: 'READ_ONLY', periodEndsAt: null } });
      await unchanged(() => go(second.id), 'of a company that is READ_ONLY');
      expect((await go(second.id, true)).placeholder).toBe('Former user #1');
      // The founder (inactive now, so not counted as a manager) with the flag: the company is deleted next.
      expect((await go(founder, true)).placeholder).toBe('Former user #2');
      // An unknown user of this company.
      await unchanged(() => go('00000000-0000-4000-8000-000000000000'), 'refusing: no user');
    }, 240_000);

    it('the company lock: two managers anonymised at once, the only two left, never both go', async () => {
      const a = await buildTenantFixture(ctx.app, ctx, 'al-a');
      const manager = (n: number) =>
        ctx.owner.user.create({
          data: { companyId: a.companyId, homeProjectId: a.ids.projectP1, role: 'MANAGEMENT', name: `M${n} al-a`, email: `m${n}-al-a@example.com`, passwordHash: 'x' },
        });
      const [m1, m2] = [await manager(1), await manager(2)];
      await ctx.owner.user.update({ where: { id: a.ids.founder! }, data: { active: false } });
      const go = (userId: string) => anonymiseUser(owner, a.companyId, userId, { execute: true, companyDeletedNext: false }, 'x', new Date());

      const results = await raceOnCompanyLock({ owner: ctx.owner, companyId: a.companyId, waiters: 2, fire: () => Promise.allSettled([go(m1.id), go(m2.id)]) });
      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(String((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason)).toContain('the last active MANAGEMENT user');
      expect(await ctx.owner.user.count({ where: { companyId: a.companyId, role: 'MANAGEMENT', active: true } })).toBe(1);
    }, 240_000);

    it('a CANCELLED company\'s last manager may go; an unknown or malformed id exits 1', async () => {
      const a = await buildTenantFixture(ctx.app, ctx, 'ac-a');
      const second = await ctx.owner.user.create({
        data: { companyId: a.companyId, homeProjectId: a.ids.projectP1, role: 'MANAGEMENT', name: 'Second ac-a', email: 'second-ac-a@example.com', passwordHash: 'x' },
      });
      await ctx.owner.user.update({ where: { id: a.ids.founder! }, data: { active: false } });
      await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: { status: 'CANCELLED', cancelledAt: ago(1) } });
      expect((await anonymiseUser(owner, a.companyId, second.id, { execute: true, companyDeletedNext: false }, 'x', new Date())).placeholder).toBe('Former user #1');

      // The signup owner with --company-deleted-next: done, with a reminder that the company and its key remain.
      const founderRun = runCli('privacy-anonymise-user', [a.ids.founder!, '--execute', '--company-deleted-next']);
      expect(founderRun.status).toBe(0);
      expect(founderRun.stdout).toContain(`REMINDER: --company-deleted-next: company ${a.companyId} and its companies.signupEmailKey`);
      expect(founderRun.stdout).toContain('remain until tenant:delete runs');

      const unknown = runCli('privacy-anonymise-user', ['00000000-0000-4000-8000-000000000000', '--execute']);
      expect({ status: unknown.status, stdout: unknown.stdout }).toEqual({ status: 1, stdout: '' });
      expect(unknown.stderr).toContain('refusing: no user 00000000-0000-4000-8000-000000000000');
      const bad = runCli('privacy-anonymise-user', ['someone@example.com', '--execute']);
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain('invalid input: the user id must be a uuid');
    }, 240_000);
  });
});
