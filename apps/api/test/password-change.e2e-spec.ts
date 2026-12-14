import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, type SyncResult } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { EmailRegistry } from '../src/email/email.registry';
import { FakeEmailProvider } from '../src/email/fake.provider';
import { passwordChangedEmail } from '../src/email/templates';

const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'a brand new passphrase';
const DEVICE_FOUNDER = 'device-founder';
const DEVICE_SK = 'device-keeper';
const REFRESH_COOKIE = 'raseed_rt';

/** M8 Task 9: self-service change (R10), forced change of temporary passwords, MANAGEMENT reset (R8). */
describe('password change and reset', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let founderId: string;
  let projectId: string;
  let founderToken: string;
  let keeper: { id: string; email: string; temporaryPassword: string };

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const bearer = (r: request.Test, t: string) => r.set('authorization', `Bearer ${t}`);
  const login = (identifier: string, password: string, deviceId = DEVICE_SK) =>
    http().post('/auth/login').send({ identifier, password, deviceId });
  const changePassword = (t: string, body: object) => bearer(http().post('/auth/change-password'), t).send(body);
  const refreshCookieOf = (res: request.Response): string | undefined =>
    ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${REFRESH_COOKIE}=`));
  const audits = (action: string) => ctx.owner.auditLog.findMany({ where: { companyId, action } });

  beforeEach(async () => {
    await resetDb(ctx);
    const email = 'founder@example.com';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Password Co', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    expect(signup.body.user.mustChangePassword).toBe(false);
    companyId = signup.body.company.id;
    founderId = signup.body.user.id;
    founderToken = (await login(email, PASSWORD, DEVICE_FOUNDER).expect(200)).body.accessToken;
    projectId = (await bearer(http().post('/projects'), founderToken).send({ name: 'SYMPHONY' }).expect(201)).body.id;
    // The first project homes the founder, so the token above is stale (hpid): log in again.
    const relogin = await login(email, PASSWORD, DEVICE_FOUNDER).expect(200);
    founderToken = relogin.body.accessToken;
    expect(relogin.body.user.mustChangePassword).toBe(false);

    const created = await bearer(http().post('/users'), founderToken)
      .send({ name: 'Keeper', email: 'keeper@example.com', role: 'STOREKEEPER', homeProjectId: projectId })
      .expect(201);
    keeper = { id: created.body.user.id, email: 'keeper@example.com', temporaryPassword: created.body.temporaryPassword };
  });

  describe('a user created by MANAGEMENT', () => {
    it('logs in with mustChangePassword: true and is held to the allowed routes', async () => {
      const res = await login(keeper.email, keeper.temporaryPassword).expect(200);
      expect(res.body.user.mustChangePassword).toBe(true);
      const t: string = res.body.accessToken;

      const items = await bearer(http().get('/catalog/items'), t);
      expect(items.status).toBe(403);
      expect(items.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.PASSWORD_CHANGE_REQUIRED });

      await bearer(http().get('/me'), t).expect(200);
      const locale = await bearer(http().patch('/me/locale'), t).send({ locale: 'ar' }).expect(200);
      expect(locale.body.locale).toBe('ar');

      // A refresh still works (it is how the client learns the flag) and still carries it.
      const cookie = refreshCookieOf(res)!;
      const refreshed = await http().post('/auth/refresh').set('Cookie', cookie).expect(200);
      expect(refreshed.body.user.mustChangePassword).toBe(true);
    });
  });

  describe('POST /auth/change-password', () => {
    let tempToken: string;
    beforeEach(async () => {
      tempToken = (await login(keeper.email, keeper.temporaryPassword).expect(200)).body.accessToken;
    });

    it('a wrong current password spends the shared per-account budget: the 11th try is 429 (M14, D-110)', async () => {
      // The temporary-password sign-in cleared the count; ten wrong current passwords spend it.
      for (let i = 0; i < 10; i++) {
        const res = await changePassword(tempToken, { currentPassword: 'not the password!!', newPassword: NEW_PASSWORD });
        expect({ status: res.status, code: res.body.code }).toEqual({ status: 401, code: ERROR_CODES.WRONG_CURRENT_PASSWORD });
      }
      const blocked = await changePassword(tempToken, { currentPassword: keeper.temporaryPassword, newPassword: NEW_PASSWORD });
      expect({ status: blocked.status, code: blocked.body.code }).toEqual({ status: 429, code: ERROR_CODES.RATE_LIMITED });
      expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: keeper.id } })).mustChangePassword).toBe(true);
      // It is the same budget as sign-in: the password step is refused too.
      expect((await login(keeper.email, keeper.temporaryPassword)).status).toBe(429);
    });

    it('a correct change clears the count a few wrong tries left (control)', async () => {
      for (let i = 0; i < 9; i++) await changePassword(tempToken, { currentPassword: 'not the password!!', newPassword: NEW_PASSWORD }).expect(401);
      const changed = await changePassword(tempToken, { currentPassword: keeper.temporaryPassword, newPassword: NEW_PASSWORD }).expect(200);
      for (let i = 0; i < 9; i++) await changePassword(changed.body.accessToken, { currentPassword: 'not the password!!', newPassword: PASSWORD }).expect(401);
      await changePassword(changed.body.accessToken, { currentPassword: NEW_PASSWORD, newPassword: 'yet another passphrase' }).expect(200);
    });

    it('refuses a wrong current password with 401 WRONG_CURRENT_PASSWORD and changes nothing', async () => {
      const res = await changePassword(tempToken, { currentPassword: 'not the password!!', newPassword: NEW_PASSWORD });
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.WRONG_CURRENT_PASSWORD });
      const row = await ctx.owner.user.findUniqueOrThrow({ where: { id: keeper.id } });
      expect(row.mustChangePassword).toBe(true);
      // The session survives a mistyped password.
      await bearer(http().get('/me'), tempToken).expect(200);
      expect(await audits('USER_PASSWORD_CHANGED')).toHaveLength(0);
    });

    it('with the right one: fresh tokens and cookie, flag cleared, the old token replaced, the gate open', async () => {
      const before = await ctx.owner.user.findUniqueOrThrow({ where: { id: keeper.id } });
      const res = await changePassword(tempToken, { currentPassword: keeper.temporaryPassword, newPassword: NEW_PASSWORD }).expect(200);
      expect(res.body.user).toMatchObject({ id: keeper.id, mustChangePassword: false, role: 'STOREKEEPER' });
      expect(res.body.company.id).toBe(companyId);
      expect(typeof res.body.accessToken).toBe('string');
      expect(res.body.refreshToken).toBeUndefined();
      const cookie = refreshCookieOf(res);
      expect(cookie).toBeDefined();

      const after = await ctx.owner.user.findUniqueOrThrow({ where: { id: keeper.id } });
      expect(after.mustChangePassword).toBe(false);
      expect(after.sessionVersion).toBe(before.sessionVersion + 1);
      expect(after.activeDeviceId).toBe(DEVICE_SK);
      expect(after.passwordHash).not.toBe(before.passwordHash);

      const old = await bearer(http().get('/me'), tempToken);
      expect(old.status).toBe(401);
      expect(old.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.SESSION_REPLACED });

      await bearer(http().get('/catalog/items'), res.body.accessToken).expect(200);
      // The new cookie refreshes on this device.
      await http().post('/auth/refresh').set('Cookie', cookie!).expect(200);

      const rows = await audits('USER_PASSWORD_CHANGED');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ entity: 'User', entityId: keeper.id, actorId: keeper.id });
      expect(JSON.stringify(rows[0])).not.toContain(NEW_PASSWORD);
    });

    it('the new password works at login and the old one does not', async () => {
      await changePassword(tempToken, { currentPassword: keeper.temporaryPassword, newPassword: NEW_PASSWORD }).expect(200);
      const ok = await login(keeper.email, NEW_PASSWORD).expect(200);
      expect(ok.body.user.mustChangePassword).toBe(false);
      const old = await login(keeper.email, keeper.temporaryPassword);
      expect(old.status).toBe(401);
      expect(old.body.code).toBe(ERROR_CODES.INVALID_CREDENTIALS);
    });

    it('validates the body: a too-short new password, an unchanged one, an extra key', async () => {
      for (const body of [
        { currentPassword: keeper.temporaryPassword, newPassword: 'short' },
        { currentPassword: keeper.temporaryPassword, newPassword: keeper.temporaryPassword },
        { currentPassword: keeper.temporaryPassword, newPassword: NEW_PASSWORD, extra: 1 },
        { newPassword: NEW_PASSWORD },
      ]) {
        const res = await changePassword(tempToken, body);
        expect({ body, status: res.status, code: res.body.code }).toEqual({ body, status: 422, code: ERROR_CODES.VALIDATION_FAILED });
      }
      expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: keeper.id } })).mustChangePassword).toBe(true);
    });

    it('an unflagged user (the founder) can change their password too', async () => {
      const res = await changePassword(founderToken, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }).expect(200);
      expect(res.body.user).toMatchObject({ id: founderId, mustChangePassword: false });
      await login('founder@example.com', NEW_PASSWORD, DEVICE_FOUNDER).expect(200);
    });

    it('needs a session', async () => {
      await http().post('/auth/change-password').send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }).expect(401);
    });
  });

  describe('POST /users/:id/reset-password', () => {
    it('MANAGEMENT resets a storekeeper: a 16+ character temporary password, the session replaced, the flag set', async () => {
      // The keeper has finished the first-login change and is working normally.
      const temp = (await login(keeper.email, keeper.temporaryPassword).expect(200)).body.accessToken;
      const changed = await changePassword(temp, { currentPassword: keeper.temporaryPassword, newPassword: NEW_PASSWORD }).expect(200);
      const keeperToken: string = changed.body.accessToken;
      await bearer(http().get('/catalog/items'), keeperToken).expect(200);

      const res = await bearer(http().post(`/users/${keeper.id}/reset-password`), founderToken).send({}).expect(201);
      expect(Object.keys(res.body)).toEqual(['temporaryPassword']);
      const temporaryPassword: string = res.body.temporaryPassword;
      expect(temporaryPassword.length).toBeGreaterThanOrEqual(16);

      const next = await bearer(http().get('/catalog/items'), keeperToken);
      expect(next.status).toBe(401);
      expect(next.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.SESSION_REPLACED });

      const relog = await login(keeper.email, temporaryPassword).expect(200);
      expect(relog.body.user.mustChangePassword).toBe(true);
      expect((await login(keeper.email, NEW_PASSWORD)).status).toBe(401);

      const rows = await audits('USER_PASSWORD_RESET');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ entity: 'User', entityId: keeper.id, actorId: founderId });
      expect(JSON.stringify(rows[0])).not.toContain(temporaryPassword);
    });

    it('refuses a reset of oneself with 409 CANNOT_RESET_OWN_PASSWORD', async () => {
      const res = await bearer(http().post(`/users/${founderId}/reset-password`), founderToken).send({});
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.CANNOT_RESET_OWN_PASSWORD });
      expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } })).mustChangePassword).toBe(false);
    });

    it('refuses the own id upper-cased too (review r1: the row id is compared, not the path), password unchanged', async () => {
      const before = await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } });
      const res = await bearer(http().post(`/users/${founderId.toUpperCase()}/reset-password`), founderToken).send({});
      expect(res.status).toBe(409);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.CANNOT_RESET_OWN_PASSWORD });
      const after = await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } });
      expect([after.passwordHash, after.mustChangePassword, after.sessionVersion]).toEqual([before.passwordHash, false, before.sessionVersion]);
      await bearer(http().get('/catalog/items'), founderToken).expect(200);
      expect(await audits('USER_PASSWORD_RESET')).toHaveLength(0);
    });

    it('a STORES_MANAGER is refused 403', async () => {
      const sm = await bearer(http().post('/users'), founderToken)
        .send({ name: 'SM', email: 'sm@example.com', role: 'STORES_MANAGER', homeProjectId: projectId })
        .expect(201);
      const smTemp = (await login('sm@example.com', sm.body.temporaryPassword, 'device-sm').expect(200)).body.accessToken;
      const smToken: string = (
        await changePassword(smTemp, { currentPassword: sm.body.temporaryPassword, newPassword: NEW_PASSWORD }).expect(200)
      ).body.accessToken;
      const res = await bearer(http().post(`/users/${keeper.id}/reset-password`), smToken).send({});
      expect(res.status).toBe(403);
      expect(res.body.code).toBe(ERROR_CODES.FORBIDDEN);
    });

    it('an unknown or foreign id is 404', async () => {
      const res = await bearer(http().post(`/users/${randomUUID()}/reset-password`), founderToken).send({});
      expect(res.status).toBe(404);
    });
  });

  describe('final review I1 and I3: an outstanding reset link dies with any other password change', () => {
    let fake: FakeEmailProvider;
    let link: string;
    const forgot = (email: string) => http().post('/auth/forgot-password').send({ email });
    const reset = (token: string) => http().post('/auth/reset-password').send({ token, newPassword: 'the attacker passphrase' });
    const expectLinkDead = async () => {
      const res = await reset(link);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.RESET_LINK_INVALID });
      expect((await login(keeper.email, 'the attacker passphrase')).status).toBe(401);
    };

    beforeEach(async () => {
      const provider = app.get(EmailRegistry).provider();
      if (!(provider instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
      fake = provider;
      fake.sent.length = 0;
      await forgot(keeper.email).expect(202);
      const m = /\/reset-password\?token=([A-Za-z0-9_-]+)/.exec(fake.sent[0]?.text ?? '');
      if (!m) throw new Error('no reset link was sent');
      link = m[1]!;
      fake.sent.length = 0;
    });

    it('a self-service change voids the link and sends one "password changed" email without the password', async () => {
      const temp = (await login(keeper.email, keeper.temporaryPassword).expect(200)).body.accessToken;
      await changePassword(temp, { currentPassword: keeper.temporaryPassword, newPassword: NEW_PASSWORD }).expect(200);

      expect(fake.sent).toHaveLength(1);
      const [mail] = fake.sent;
      expect(mail!.to).toBe(keeper.email);
      const { locale } = await ctx.owner.user.findUniqueOrThrow({ where: { id: keeper.id } });
      expect(mail!.subject).toBe(passwordChangedEmail(locale).subject);
      for (const part of [mail!.subject, mail!.text, mail!.html]) {
        expect(part).not.toContain(NEW_PASSWORD);
        expect(part).not.toContain(keeper.temporaryPassword);
        expect(part).not.toMatch(/token=/);
      }

      await expectLinkDead();
      await login(keeper.email, NEW_PASSWORD).expect(200);
    });

    it('a self-service change by a user without an email sends nothing', async () => {
      await ctx.owner.user.update({ where: { id: keeper.id }, data: { email: null, phone: '+254712345670' } });
      const temp = (await login('+254712345670', keeper.temporaryPassword).expect(200)).body.accessToken;
      await changePassword(temp, { currentPassword: keeper.temporaryPassword, newPassword: NEW_PASSWORD }).expect(200);
      expect(fake.sent).toHaveLength(0);
    });

    it('a MANAGEMENT reset voids the link', async () => {
      const res = await bearer(http().post(`/users/${keeper.id}/reset-password`), founderToken).send({}).expect(201);
      await expectLinkDead();
      await login(keeper.email, res.body.temporaryPassword).expect(200);
    });

    it('a deactivation voids the link, so a reactivation does not bring it back', async () => {
      await bearer(http().post(`/users/${keeper.id}/deactivate`), founderToken).send({}).expect(201);
      await bearer(http().post(`/users/${keeper.id}/reactivate`), founderToken).send({}).expect(201);
      await expectLinkDead();
      await login(keeper.email, keeper.temporaryPassword).expect(200);
    });

    it('a deactivation through PATCH active:false voids the link too', async () => {
      await bearer(http().patch(`/users/${keeper.id}`), founderToken).send({ active: false }).expect(200);
      await bearer(http().patch(`/users/${keeper.id}`), founderToken).send({ active: true }).expect(200);
      await expectLinkDead();
    });

    it('control: an unrelated user edit leaves the link working', async () => {
      await bearer(http().patch(`/users/${keeper.id}`), founderToken).send({ locale: 'ar' }).expect(200);
      await reset(link).expect(204);
    });
  });

  describe('Review Focus 1: a flagged user with a queued outbox', () => {
    it('a sync push is refused 403 PASSWORD_CHANGE_REQUIRED and nothing is recorded; after the change the same command applies', async () => {
      const categoryId = (await ctx.owner.category.create({ data: { companyId, nameEn: 'Cement' } })).id;
      const itemId = (await ctx.owner.item.create({ data: { companyId, code: 'CEM-01', nameEn: 'Cement', categoryId, unit: 'bag' } })).id;
      const temp = (await login(keeper.email, keeper.temporaryPassword).expect(200)).body.accessToken;
      const command = {
        id: randomUUID(),
        type: 'RECEIPT',
        payload: { projectId, itemId, qty: '10', occurredAt: new Date(Date.now() - 3_600_000).toISOString() },
        createdAt: new Date().toISOString(),
        deviceId: DEVICE_SK,
      };
      const res = await bearer(http().post('/sync/commands'), temp).send({ commands: [command] });
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.PASSWORD_CHANGE_REQUIRED });
      const syncRows = await ctx.owner.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM sync_commands`;
      expect(Number(syncRows[0]!.n)).toBe(0);
      expect(await ctx.owner.movement.count({ where: { companyId } })).toBe(0);

      const fresh: string = (
        await changePassword(temp, { currentPassword: keeper.temporaryPassword, newPassword: NEW_PASSWORD }).expect(200)
      ).body.accessToken;
      const retry = await bearer(http().post('/sync/commands'), fresh).send({ commands: [command] }).expect(200);
      expect((retry.body.results as SyncResult[])[0]).toMatchObject({ id: command.id, status: 'APPLIED' });
      expect(await ctx.owner.movement.count({ where: { companyId } })).toBe(1);
    });
  });
});
