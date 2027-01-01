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
    records: Record<'movements' | 'transfers' | 'editRequests' | 'imports' | 'assetAssignments' | 'paymentsRecorded' | 'stockCounts' | 'stockCountLines', Row[]>;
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

  /** M17c (C5): a published terms version, and the user's acceptance rows with an IP, banner state and a send. */
  async function seedTermsRows(f: TenantFixture, userId: string, ip: string) {
    await ctx.owner.termsVersion.create({
      data: { version: '2027-01-01', publishedAt: ago(40), effectiveAt: ago(1), isMaterial: false, summaryEn: 'en', summaryAr: 'ar', bodyEn: '# en', bodyAr: '# ar', createdBy: 'test' },
    });
    await ctx.owner.termsAcceptance.create({ data: { companyId: f.companyId, userId, version: '2027-01-01', method: 'CONTINUED_USE', acceptedAt: new Date('2027-01-15T09:30:00.123Z'), ip } });
    await ctx.owner.termsBannerState.create({ data: { companyId: f.companyId, userId, version: '2027-01-01', seenCount: 3, dismissedAt: ago(2) } });
    await ctx.owner.termsEmailSend.create({ data: { companyId: f.companyId, userId, version: '2027-01-01', locale: 'en', providerMessageId: `msg-${userId}`, sendStatus: 'SENT', deliveryStatus: 'delivered' } });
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
      expect(out.records.stockCounts).toEqual([{ id: a.ids.stockCount, as: ['started'], createdAt: expect.any(String), postedAt: null, cancelledAt: null }]);
      expect(out.records.stockCountLines).toEqual([{ id: a.ids.stockCountLine, countedAt: expect.any(String) }]);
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
      // M19 (T5, D-181): the export is in the platform trail, ids only (never the email or the name).
      expect(await ctx.owner.platformAuditLog.findMany({ where: { action: 'PERSONAL_DATA_EXPORTED' }, select: { platformAdminId: true, companyId: true, details: true } })).toEqual([
        { platformAdminId: null, companyId: a.companyId, details: { via: 'cli', companyId: a.companyId, targetUserId: target, targetAdminId: null } },
      ]);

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
      expect(await ctx.owner.platformAuditLog.count({ where: { action: 'PERSONAL_DATA_EXPORTED' } })).toBe(0); // M19: a refusal writes no row
      const bad = runCli('privacy-user-export', ['not an address']);
      expect({ status: bad.status, stdout: bad.stdout }).toEqual({ status: 1, stdout: '' });
      expect(bad.stderr).toContain('invalid input');
    }, 120_000);
    it('M18 (D-168): the export carries the reason and note of the cancels the user made, picked by name; not a colleague\'s note, not a note key on another action', async () => {
      const a = await buildTenantFixture(ctx.app, ctx, 'px-cn');
      const target = a.ids.user!;
      const row = (actorId: string, action: string, after: Record<string, unknown>) =>
        ctx.owner.auditLog.create({ data: { companyId: a.companyId, actorId, action, entity: 'Subscription', entityId: 'sub', after: after as object } });
      const withNote = await row(target, 'SUBSCRIPTION_CANCELLED', { status: 'ACTIVE', cancelsAt: '2027-04-01T00:00:00.000Z', reason: 'TOO_EXPENSIVE', note: 'Mine: too dear for us.' });
      const noNote = await row(target, 'SUBSCRIPTION_CANCELLED', { status: 'CANCELLED', cancelledAt: '2027-03-01T00:00:00.000Z' });
      // Decoys: a colleague's note (not the user's row at all), and a `note` key on another action of the user.
      await row(a.ids.founder!, 'SUBSCRIPTION_CANCELLED', { status: 'CANCELLED', reason: 'OTHER', note: 'Colleague note.' });
      const undone = await row(target, 'SUBSCRIPTION_CANCEL_UNDONE', { cancelsAt: null, note: 'Not a cancel note.' });

      const run = runCli('privacy-user-export', [target]);
      expect({ status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ status: 0, stderr: '' });
      const rows = (JSON.parse(run.stdout) as ExportOut).tenantUser.auditLogs;
      const exported = (id: string) => rows.find((r) => r.id === id);
      expect(exported(withNote.id)!.cancellation).toEqual({ reason: 'TOO_EXPENSIVE', note: 'Mine: too dear for us.' });
      expect(exported(noNote.id)!.cancellation).toEqual({ reason: null, note: null });
      // By name only: no other key of `after` (the dates, the status) and no `after` itself.
      for (const r of [exported(withNote.id)!, exported(noNote.id)!]) expect(r).not.toHaveProperty('after');
      expect(run.stdout).not.toContain('2027-04-01T00:00:00.000Z');
      expect(exported(undone.id)).not.toHaveProperty('cancellation');
      for (const decoy of ['Colleague note.', 'Not a cancel note.']) expect({ decoy, found: run.stdout.includes(decoy) }).toEqual({ decoy, found: false });
    }, 240_000);

    it('M17c: the export carries the user\'s terms acceptances (with the IP kept as proof), banner state and sends, and nothing of a colleague', async () => {
      const a = await buildTenantFixture(ctx.app, ctx, 'pt-a');
      const target = a.ids.storesManagerUser!;
      await seedTermsRows(a, target, '203.0.113.99');
      // A decoy: the colleague's acceptance of the same version, with another IP.
      await ctx.owner.termsAcceptance.create({ data: { companyId: a.companyId, userId: a.ids.user!, version: '2027-01-01', method: 'CONTINUED_USE', ip: '198.51.100.5' } });
      const run = runCli('privacy-user-export', [target]);
      expect({ status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ status: 0, stderr: '' });
      const out = (JSON.parse(run.stdout) as { tenantUser: Record<string, unknown> }).tenantUser;
      expect(out.termsAcceptances).toEqual([{ version: '2027-01-01', method: 'CONTINUED_USE', acceptedAt: '2027-01-15T09:30:00.123Z', ip: '203.0.113.99' }]);
      expect(out.termsBannerStates).toEqual([{ version: '2027-01-01', firstSeenAt: expect.any(String), lastSeenAt: expect.any(String), seenCount: 3, dismissedAt: expect.any(String) }]);
      expect(out.termsEmailSends).toEqual([{ version: '2027-01-01', locale: 'en', sendStatus: 'SENT', deliveryStatus: 'delivered', deliveryAt: null, createdAt: expect.any(String) }]);
      expect(run.stdout).not.toContain('198.51.100.5');
      expect(run.stdout).not.toContain(`msg-${target}`); // the provider message id is not the person's data
    }, 240_000);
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
      // O4 (M17 Task 10): counts only. The fixture's edit request ("Entered twice") is the target's.
      expect(audit!.after).toEqual({
        name: 'Former user #1',
        via: 'cli',
        cleared: {
          'movements.reason': 0,
          'movements.returnNote': 0,
          'movements.customFields': 0,
          'transfers.note': 0,
          'transfers.cancelReason': 0,
          'stock_counts.note': 0,
          'edit_requests.reason': 1,
          'edit_requests.proposed': 0,
          'edit_requests.decisionNote': 0,
          'asset_assignments.notes': 0,
          'asset_assignments.returnNotes': 0,
        },
        importJobs: 0,
        importMovements: 0,
        nameMatches: { 'movements.supervisor': 0, 'asset_assignments.personName': 0 },
      });
      expect(await ctx.owner.editRequest.findUniqueOrThrow({ where: { id: a.ids.editRequest! }, select: { reason: true } })).toEqual({ reason: '[removed: de-identified]' });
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
      const card = (await mgmt(`/items/${a.ids.item}/card?projectId=${a.ids.projectP2}`).expect(200)).body.rows as { id: string }[];
      expect(card.map((r) => r.id)).toContain(a.ids.movement);
      expect(await ctx.owner.movement.findUniqueOrThrow({ where: { id: a.ids.movement! }, select: { createdById: true } })).toEqual({ createdById: target });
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

    it('M17c (C5): the IP on the user\'s terms acceptances is cleared and the rows stay; a colleague\'s IP, banner state and sends are untouched; the dry run counts', async () => {
      const a = await buildTenantFixture(ctx.app, ctx, 'pa-a');
      const target = a.ids.user!;
      await seedTermsRows(a, target, '203.0.113.99');
      await ctx.owner.termsAcceptance.create({ data: { companyId: a.companyId, userId: a.ids.storekeeperP1User!, version: '2027-01-01', method: 'CONTINUED_USE', ip: '198.51.100.5' } });
      const before = await ctx.owner.termsAcceptance.findMany({ where: { userId: target } });

      const dry = runCli('privacy-anonymise-user', [target]);
      expect(dry.status).toBe(0);
      expect(dry.stdout).toContain('would clear): 1');
      expect(await ctx.owner.termsAcceptance.findMany({ where: { userId: target } })).toEqual(before);

      const run = runCli('privacy-anonymise-user', [target, '--execute']);
      expect({ status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ status: 0, stderr: '' });
      expect(run.stdout).toContain('cleared): 1');
      const after = await ctx.owner.termsAcceptance.findMany({ where: { userId: target } });
      expect(after).toEqual([{ ...before[0], ip: null }]); // the proof stays: version, method, time
      expect((await ctx.owner.termsAcceptance.findFirstOrThrow({ where: { userId: a.ids.storekeeperP1User! } })).ip).toBe('198.51.100.5');
      expect(await ctx.owner.termsBannerState.count({ where: { userId: target } })).toBe(1);
      expect(await ctx.owner.termsEmailSend.count({ where: { userId: target } })).toBe(1);
    }, 300_000);

    it('M18 (Q1 = A, D-168): the user\'s cancellation notes in the audit trail are counted by the dry run and never changed by --execute', async () => {
      const a = await buildTenantFixture(ctx.app, ctx, 'pa-cn');
      const target = a.ids.user!;
      const NOTE = 'We finished the site in Thika.';
      const row = (actorId: string, action: string, after: Record<string, unknown>) =>
        ctx.owner.auditLog.create({ data: { companyId: a.companyId, actorId, action, entity: 'Subscription', entityId: 'sub', after: after as object } });
      const counted = await row(target, 'SUBSCRIPTION_CANCELLED', { status: 'CANCELLED', reason: 'PROJECT_FINISHED', note: NOTE });
      // Decoys: their cancel with no note, a colleague's note, and a `note` key on another action.
      await row(target, 'SUBSCRIPTION_CANCELLED', { status: 'CANCELLED', reason: 'OTHER' });
      await row(a.ids.founder!, 'SUBSCRIPTION_CANCELLED', { status: 'CANCELLED', note: 'colleague note' });
      await row(target, 'SUBSCRIPTION_CANCEL_UNDONE', { cancelsAt: null, note: 'not a cancel' });

      expect((await planAnonymise(owner, a.companyId, target, { execute: false, companyDeletedNext: false }, new Date())).cancelNotes).toBe(1);
      const dry = runCli('privacy-anonymise-user', [target]);
      expect({ status: dry.status, stderr: dry.status === 0 ? '' : dry.stderr }).toEqual({ status: 0, stderr: '' });
      expect(dry.stdout).toContain('cancellation notes they wrote in the audit trail (kept: append-only, not changed): 1');
      expect(dry.stdout).not.toContain(NOTE);

      const run = runCli('privacy-anonymise-user', [target, '--execute']);
      expect({ status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ status: 0, stderr: '' });
      expect(run.stdout).toContain('cancellation notes they wrote in the audit trail (kept: append-only, not changed): 1');
      expect((await ctx.owner.auditLog.findUniqueOrThrow({ where: { id: counted.id } })).after).toEqual({ status: 'CANCELLED', reason: 'PROJECT_FINISHED', note: NOTE });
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

    it('O4: the text the person wrote is cleared or replaced, the same rows\' text by others is unchanged, the CHECK holds, stock and valuation are identical; the dry run counts, names included', async () => {
      const a = await buildTenantFixture(ctx.app, ctx, 'dt-a');
      const target = a.ids.storesManagerUser!; // dispatched both transfers, issued the assignment, created the import job
      const other = a.ids.founder!;
      const { companyId } = a;
      const P = '[removed: de-identified]';
      const anHourAgo = new Date(Date.now() - 3_600_000).toISOString();
      const post = (token: string, path: string, body: object) => http().post(path).set('Authorization', `Bearer ${token}`).send(body);

      // Movement custom fields: two TEXT (one deactivated: its values are still the person's text), a NUMBER, a SELECT,
      // and an ITEM text field whose key a movement's values also hold (judged by MOVEMENT definitions only, so kept).
      for (const [key, type, active] of [['note_txt', 'TEXT', true], ['old_txt', 'TEXT', false], ['qty_num', 'NUMBER', true], ['pick', 'SELECT', true]] as const) {
        await ctx.owner.fieldDefinition.create({ data: { companyId, entity: 'MOVEMENT', key, labelEn: key, type, active, options: type === 'SELECT' ? ['A', 'B'] : [] } });
      }
      await ctx.owner.fieldDefinition.create({ data: { companyId, entity: 'ITEM', key: 'item_txt', labelEn: 'item_txt', type: 'TEXT' } });

      // ADJUSTMENTs (the CHECK-bound reason): the target's through the API (only a stores manager may adjust), and a copy
      // of it as the other user's (the owner inserts it, with the same valued columns).
      const res = await post(a.tokens.storesManager, '/movements/adjustment', { projectId: a.ids.projectP2, itemId: a.ids.item, direction: 'OUT', qty: '1', reason: 'target adjustment reason', occurredAt: anHourAgo });
      expect({ status: res.status, body: res.status === 201 ? null : res.body }).toEqual({ status: 201, body: null });
      const mine = (res.body.id ?? res.body.movement?.id) as string;
      const { id: _id, createdAt: _created, customFields: _cf, ...copy } = await ctx.owner.movement.findUniqueOrThrow({ where: { id: mine } });
      const theirs = (await ctx.owner.movement.create({ data: { ...copy, createdById: other, reason: 'other adjustment reason' } })).id;
      // Ruling B: movements an import wrote are the company's spreadsheet, never cleared, counted per uploader or
      // committer. One under the fixture's job (uploaded by the target), one under a job another user uploaded and the
      // target committed (written as the committer, as an import commit writes them).
      const committed = await ctx.owner.importJob.create({
        data: { companyId, kind: 'MOVEMENTS', projectId: a.ids.projectP2!, status: 'COMMITTED', fileName: 'm.xlsx', fileSha256: '1'.repeat(64), rowsSha256: '1'.repeat(64), date1904: false, rowCount: 0, rows: [], issues: [], createdById: other, committedById: target, committedAt: new Date() },
      });
      const imported = async (importJobId: string, tag: string) =>
        (await ctx.owner.movement.create({ data: { ...copy, createdById: target, importJobId, reason: `import reason ${tag}`, returnNote: `import note ${tag}`, customFields: { note_txt: `import cf ${tag}` } } })).id;
      const importedRows = [await imported(a.ids.importJob!, 'uploaded'), await imported(committed.id, 'committed')];
      const targetName = (await ctx.owner.user.findUniqueOrThrow({ where: { id: target } })).name; // 'Manager dt-a'
      // Owner-side writes (the app role cannot UPDATE these columns): the text, as the person's own rows would hold it.
      await ctx.owner.movement.update({
        where: { id: mine },
        data: { returnNote: 'target return note', supervisor: 'Someone Else', customFields: { note_txt: 'target cf', old_txt: 'target old', qty_num: '5', pick: 'A', item_txt: 'kept' } },
      });
      await ctx.owner.movement.update({
        where: { id: theirs },
        data: { returnNote: 'other return note', supervisor: targetName.toUpperCase(), customFields: { note_txt: 'other cf', qty_num: '7' } },
      });

      // Transfers: the same row's note (target) and cancel reason (other), and the reverse on a second row.
      await ctx.owner.transfer.update({ where: { id: a.ids.transfer }, data: { note: 'target note', cancelledById: other, cancelReason: 'other cancel reason' } });
      await ctx.owner.stockCount.update({ where: { id: a.ids.stockCount }, data: { note: 'target count note' } });
      const reverse = await ctx.owner.transfer.create({
        data: { companyId, fromProjectId: a.ids.projectP2!, toProjectId: a.ids.projectP3!, occurredAt: new Date(anHourAgo), dispatchedById: other, note: 'other note', status: 'CANCELLED', cancelledAt: new Date(), cancelledById: target, cancelReason: 'target cancel reason' },
      });

      // Edit requests: the fixture's (requested by a storekeeper) decided by the target; one requested by the target, decided by the other.
      await ctx.owner.editRequest.update({
        where: { id: a.ids.editRequest },
        data: { status: 'REJECTED', decidedById: target, decidedAt: new Date(), decisionNote: 'target decision', proposed: { reason: 'other proposed reason', qty: '2', customFields: { note_txt: 'other proposed cf' } } },
      });
      const request_ = await ctx.owner.editRequest.create({
        data: {
          companyId,
          projectId: a.ids.projectP2!,
          movementId: mine,
          kind: 'CORRECT',
          status: 'REJECTED',
          reason: 'target request reason',
          requestedById: target,
          decidedById: other,
          decidedAt: new Date(),
          decisionNote: 'other decision',
          // `returnNote` and the text-kind custom fields of a proposed body are the person's text too (O4).
          proposed: { reason: 'target proposed reason', notes: 'target proposed notes', returnNote: 'target proposed note', qty: '1', direction: 'OUT', customFields: { note_txt: 'target proposed cf', qty_num: '3' } },
        },
      });

      // Asset assignments: the fixture's (issued by the target) returned by the other; one issued by the other, returned by the target.
      await ctx.owner.assetAssignment.update({
        where: { id: a.ids.assetAssignment },
        data: { notes: 'target issue notes', returnedById: other, returnedAt: new Date(), condition: 'GOOD', returnNotes: 'other return notes', personName: 'Someone Else' },
      });
      const otherAssignment = await ctx.owner.assetAssignment.create({
        data: { companyId, assetId: a.ids.asset!, qty: 1, personName: targetName.toLowerCase(), issuedAt: new Date(anHourAgo), issuedById: other, notes: 'other issue notes', returnedById: target, returnedAt: new Date(), condition: 'GOOD', returnNotes: 'target return notes' },
      });

      const report = async (id: string) => {
        const res = await http().get(`/reports/${id}`).set('Authorization', `Bearer ${a.tokens.management}`);
        expect({ status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ status: 200, body: null });
        const { generatedAt: _at, ...rest } = res.body as { generatedAt?: string };
        return rest;
      };
      const stockBefore = await report('STOCK_ON_HAND');
      const valuationBefore = await report('STOCK_VALUATION');
      const bBefore = await snapshotTenant(ctx, companyId);

      // The dry run: counts only, never the text; nothing written.
      const dry = runCli('privacy-anonymise-user', [target]);
      expect({ status: dry.status, stderr: dry.status === 0 ? '' : dry.stderr }).toEqual({ status: 0, stderr: '' });
      const counts =
        'movements.reason 1, movements.returnNote 1, movements.customFields 1, transfers.note 1, transfers.cancelReason 1, stock_counts.note 1, ' +
        'edit_requests.reason 1, edit_requests.proposed 1, edit_requests.decisionNote 1, asset_assignments.notes 1, asset_assignments.returnNotes 1';
      expect(dry.stdout).toContain(`text they wrote -> ${P} or NULL (would change): ${counts}`);
      // D1 (M18): one attribution for jobs and their movements: the job another user uploaded and the target committed
      // is the target's too, oldest first.
      expect(dry.stdout).toContain(`import jobs they uploaded or committed (kept: the company's spreadsheet): 2 (${a.ids.importJob}, ${committed.id})`);
      expect(dry.stdout).toContain('movements written by imports they uploaded or committed (kept: the company\'s spreadsheet): 2');
      expect(dry.stdout).toContain('their former name in others\' text (counted, not changed): movements.supervisor 1, asset_assignments.personName 1');
      for (const text of ['target adjustment reason', 'target note', 'target cf', 'target proposed', 'other cancel reason', targetName, targetName.toUpperCase()]) {
        expect({ text, found: dry.stdout.includes(text) }).toEqual({ text, found: false });
      }
      expect(await snapshotTenant(ctx, companyId)).toEqual(bBefore);

      const run = runCli('privacy-anonymise-user', [target, '--execute']);
      expect({ status: run.status, stderr: run.status === 0 ? '' : run.stderr }).toEqual({ status: 0, stderr: '' });
      expect(run.stdout).toContain(`text they wrote -> ${P} or NULL (changed): ${counts}`);

      const movement = (id: string) => ctx.owner.movement.findUniqueOrThrow({ where: { id }, select: { type: true, reason: true, returnNote: true, supervisor: true, customFields: true } });
      expect(await movement(mine)).toEqual({ type: 'ADJUSTMENT', reason: P, returnNote: null, supervisor: 'Someone Else', customFields: { note_txt: P, old_txt: P, qty_num: '5', pick: 'A', item_txt: 'kept' } });
      expect(await movement(theirs)).toEqual({ type: 'ADJUSTMENT', reason: 'other adjustment reason', returnNote: 'other return note', supervisor: targetName.toUpperCase(), customFields: { note_txt: 'other cf', qty_num: '7' } });
      const transfer = (id: string) => ctx.owner.transfer.findUniqueOrThrow({ where: { id }, select: { note: true, cancelReason: true } });
      expect(await transfer(a.ids.transfer!)).toEqual({ note: null, cancelReason: 'other cancel reason' });
      expect(await transfer(reverse.id)).toEqual({ note: 'other note', cancelReason: null });
      expect(await ctx.owner.stockCount.findUniqueOrThrow({ where: { id: a.ids.stockCount }, select: { note: true } })).toEqual({ note: null });
      const editRequest = (id: string) => ctx.owner.editRequest.findUniqueOrThrow({ where: { id }, select: { reason: true, decisionNote: true, proposed: true } });
      expect(await editRequest(a.ids.editRequest!)).toEqual({ reason: 'Entered twice', decisionNote: null, proposed: { reason: 'other proposed reason', qty: '2', customFields: { note_txt: 'other proposed cf' } } });
      expect(await editRequest(request_.id)).toEqual({ reason: P, decisionNote: 'other decision', proposed: { reason: P, notes: P, returnNote: P, qty: '1', direction: 'OUT', customFields: { note_txt: P, qty_num: '3' } } });
      const assignment = (id: string) => ctx.owner.assetAssignment.findUniqueOrThrow({ where: { id }, select: { notes: true, returnNotes: true, personName: true } });
      expect(await assignment(a.ids.assetAssignment!)).toEqual({ notes: null, returnNotes: 'other return notes', personName: 'Someone Else' });
      expect(await assignment(otherAssignment.id)).toEqual({ notes: 'other issue notes', returnNotes: null, personName: targetName.toLowerCase() });
      // Import-written rows keep their text (ruling B).
      for (const [id, tag] of [[importedRows[0]!, 'uploaded'], [importedRows[1]!, 'committed']] as const) {
        expect(await movement(id)).toMatchObject({ reason: `import reason ${tag}`, returnNote: `import note ${tag}`, customFields: { note_txt: `import cf ${tag}` } });
      }
      // The import job is counted, never cleared.
      expect(await ctx.owner.importJob.findUniqueOrThrow({ where: { id: a.ids.importJob! }, select: { fileName: true } })).toEqual({ fileName: 'opening-dt-a.xlsx' });

      // The CHECK holds: no ADJUSTMENT or VOID without a reason.
      expect(await ctx.owner.movement.count({ where: { companyId, type: { in: ['ADJUSTMENT', 'VOID'] }, reason: null } })).toBe(0);
      // The ledger's numbers are untouched.
      expect(await report('STOCK_ON_HAND')).toEqual(stockBefore);
      expect(await report('STOCK_VALUATION')).toEqual(valuationBefore);

      const audit = await ctx.owner.auditLog.findFirstOrThrow({ where: { action: 'USER_ANONYMISED', entityId: target } });
      expect(audit.after).toEqual({
        name: 'Former user #1',
        via: 'cli',
        cleared: {
          'movements.reason': 1,
          'movements.returnNote': 1,
          'movements.customFields': 1,
          'transfers.note': 1,
          'transfers.cancelReason': 1,
          'stock_counts.note': 1,
          'edit_requests.reason': 1,
          'edit_requests.proposed': 1,
          'edit_requests.decisionNote': 1,
          'asset_assignments.notes': 1,
          'asset_assignments.returnNotes': 1,
        },
        importJobs: 2,
        importMovements: 2,
        nameMatches: { 'movements.supervisor': 1, 'asset_assignments.personName': 1 },
      });
      expect(JSON.stringify(audit.after)).not.toContain(targetName);
    }, 300_000);

    it('ruling A: a requester\'s text on the movements an approval wrote is cleared with the requester, not with the approver', async () => {
      const a = await buildTenantFixture(ctx.app, ctx, 'ra-a');
      const requester = a.ids.storekeeperP1User!;
      const approver = a.ids.storesManagerUser!;
      const P = '[removed: de-identified]';
      const anHourAgo = new Date(Date.now() - 3_600_000).toISOString();
      await ctx.owner.fieldDefinition.create({ data: { companyId: a.companyId, entity: 'MOVEMENT', key: 'note_txt', labelEn: 'Note', type: 'TEXT' } });
      const call = async (token: string, path: string, body: object) => {
        const res = await http().post(path).set('Authorization', `Bearer ${token}`).send(body);
        expect({ path, ok: res.status < 300, body: res.status < 300 ? null : res.body }).toEqual({ path, ok: true, body: null });
        return res.body as { id: string };
      };
      const ask = (body: object) => call(a.tokens.storekeeperP1, '/edit-requests', body);
      // A VOID, a CORRECT of a receipt (a text custom field) and a CORRECT of a return (a return note), all approved.
      const requests = [
        await ask({ kind: 'VOID', movementId: a.ids.returnP1b, reason: 'requester void reason' }),
        await ask({
          kind: 'CORRECT',
          movementId: a.ids.movementP1b,
          reason: 'requester correct reason',
          replacement: { projectId: a.ids.projectP1, itemId: a.ids.item, qty: '4', occurredAt: anHourAgo, customFields: { note_txt: 'requester cf' } },
        }),
        await ask({
          kind: 'CORRECT',
          movementId: a.ids.returnP1a,
          reason: 'requester return reason',
          replacement: { projectId: a.ids.projectP1, itemId: a.ids.item, qty: '1', occurredAt: anHourAgo, returnReason: 'OTHER', returnNote: 'requester return note', sourceMovementId: a.ids.issueP1 },
        }),
      ];
      for (const r of requests) await call(a.tokens.storesManager, `/edit-requests/${r.id}/approve`, {});
      const ids = requests.map((r) => r.id);
      const written = () =>
        ctx.owner.movement.findMany({
          where: { companyId: a.companyId, editRequestId: { in: ids } },
          orderBy: [{ editRequestId: 'asc' }, { type: 'asc' }],
          select: { id: true, type: true, createdById: true, reason: true, returnNote: true, customFields: true, editRequestId: true },
        });
      const before = await written();
      // Positive control: the approval wrote 3 VOIDs and 2 replacements, under the approver's id, holding the requester's text.
      expect(before.map((m) => m.type).sort()).toEqual(['RECEIPT', 'RETURN_FROM_SITE', 'VOID', 'VOID', 'VOID']);
      expect(new Set(before.map((m) => m.createdById))).toEqual(new Set([approver]));
      expect(before.filter((m) => m.type === 'VOID').map((m) => m.reason).sort()).toEqual(['requester correct reason', 'requester return reason', 'requester void reason']);
      expect(before.find((m) => m.type === 'RECEIPT')).toMatchObject({ customFields: { note_txt: 'requester cf' } });
      expect(before.find((m) => m.type === 'RETURN_FROM_SITE')).toMatchObject({ returnNote: 'requester return note' });

      // The approver's erasure leaves them alone (they are not the approver's text).
      const byApprover = await anonymiseUser(owner, a.companyId, approver, { execute: true, companyDeletedNext: false }, 'x', new Date());
      expect(await written()).toEqual(before);
      expect(byApprover.authoredText).toMatchObject({ 'movements.reason': 0, 'movements.returnNote': 0, 'movements.customFields': 0 });

      // The requester's erasure clears them.
      const byRequester = await anonymiseUser(owner, a.companyId, requester, { execute: true, companyDeletedNext: false }, 'x', new Date());
      expect(byRequester.authoredText).toMatchObject({ 'movements.reason': 3, 'movements.returnNote': 1, 'movements.customFields': 1, 'edit_requests.reason': 3 });
      const after = await written();
      expect(after.filter((m) => m.type === 'VOID').map((m) => m.reason)).toEqual([P, P, P]);
      expect(after.find((m) => m.type === 'RECEIPT')).toMatchObject({ customFields: { note_txt: P } });
      expect(after.find((m) => m.type === 'RETURN_FROM_SITE')).toMatchObject({ returnNote: null });
      expect(await ctx.owner.movement.count({ where: { companyId: a.companyId, type: { in: ['ADJUSTMENT', 'VOID'] }, reason: null } })).toBe(0);
    }, 300_000);

    it('a CANCELLED company\'s last manager may go; an unknown or malformed id exits 1', async () => {
      const a = await buildTenantFixture(ctx.app, ctx, 'ac-a');
      const second = await ctx.owner.user.create({
        data: { companyId: a.companyId, homeProjectId: a.ids.projectP1, role: 'MANAGEMENT', name: 'Second ac-a', email: 'second-ac-a@example.com', passwordHash: 'x' },
      });
      await ctx.owner.user.update({ where: { id: a.ids.founder! }, data: { active: false } });
      await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: { status: 'CANCELLED', cancelledAt: ago(1) } });
      expect((await anonymiseUser(owner, a.companyId, second.id, { execute: true, companyDeletedNext: false }, 'x', new Date())).placeholder).toBe('Former user #1');

      // Carry D4: the dry run with --company-deleted-next prints the reminder too, before anything is done ("will remain");
      // without the flag it does not.
      const founderDry = runCli('privacy-anonymise-user', [a.ids.founder!, '--company-deleted-next']);
      expect({ status: founderDry.status, stderr: founderDry.status === 0 ? '' : founderDry.stderr }).toEqual({ status: 0, stderr: '' });
      expect(founderDry.stdout).toContain('DRY RUN: nothing was changed.');
      expect(founderDry.stdout).toContain(`REMINDER: --company-deleted-next: company ${a.companyId} and its companies.signupEmailKey`);
      expect(founderDry.stdout).toContain('will remain until tenant:delete runs');
      const secondDry = runCli('privacy-anonymise-user', [a.ids.storekeeperP1User!]);
      expect(secondDry.status).toBe(0);
      expect(secondDry.stdout).not.toContain('REMINDER');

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
