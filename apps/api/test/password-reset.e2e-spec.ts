import request from 'supertest';
import { createHash } from 'node:crypto';
import { ERROR_CODES } from '@raseed/shared';
import { PasswordService } from '../src/auth/password.service';
import { resetEnvCache } from '../src/config/env';
import { EmailRegistry } from '../src/email/email.registry';
import { PrismaService } from '../src/prisma/prisma.service';
import { FakeEmailProvider } from '../src/email/fake.provider';
import { createTestApp, resetDb, type TestApp } from './helpers/app';

const PASSWORD = 'correct horse battery';
const NEW_PASSWORD = 'a brand new passphrase';
const DEVICE = 'device-reset';
const THIRTY_MINUTES = 30 * 60 * 1000;

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const tokenOf = (text: string): string => {
  const m = /\/reset-password\?token=([A-Za-z0-9_-]+)/.exec(text);
  if (!m) throw new Error(`no reset link in: ${text}`);
  return m[1]!;
};

/**
 * M8 Task 11 (R8, R9, R10): forgot-password by email through the email provider seam. The suite runs with
 * EMAIL_PROVIDER=fake (test/setup-env.ts); the fake records every message in `sent`.
 */
describe('forgot-password and reset-password (M8 Task 11)', () => {
  let ctx: TestApp;
  let fake: FakeEmailProvider;
  let companyId: string;
  let founderId: string;
  const founderEmail = 'founder@reset.test';

  const http = () => request(ctx.app.getHttpServer());
  const forgot = (email: string) => http().post('/auth/forgot-password').send({ email });
  const reset = (token: string, newPassword = NEW_PASSWORD) => http().post('/auth/reset-password').send({ token, newPassword });
  const login = (identifier: string, password: string) => http().post('/auth/login').send({ identifier, password, deviceId: DEVICE });

  beforeAll(async () => {
    ctx = await createTestApp();
    const provider = ctx.app.get(EmailRegistry).provider();
    if (!(provider instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
    fake = provider;
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Reset Co', name: 'Founder', email: founderEmail, password: PASSWORD, locale: 'ar' })
      .expect(201);
    companyId = signup.body.company.id;
    founderId = signup.body.user.id;
    fake.sent.length = 0;
  });

  it('a known email: 202 {}, one email in the user locale with the reset link and the 30-minute validity', async () => {
    const res = await forgot(founderEmail).expect(202);
    expect(res.body).toEqual({});
    expect(fake.sent).toHaveLength(1);
    const [mail] = fake.sent;
    expect(mail!.to).toBe(founderEmail);
    expect(mail!.text).toMatch(/\/reset-password\?token=/);
    expect(mail!.html).toMatch(/\/reset-password\?token=/);
    // Arabic: the founder signed up with locale ar.
    expect(mail!.subject).toMatch(/[؀-ۿ]/);
    expect(mail!.text).toContain('30');
    expect(mail!.html).toContain('dir="rtl"');

    // Only the digest is stored; the raw token is nowhere in the row or the audit trail.
    const token = tokenOf(mail!.text);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    const rows = await ctx.owner.passwordResetToken.findMany({ where: { userId: founderId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).toBe(sha256(token));
    expect(rows[0]!.companyId).toBe(companyId);
    expect(rows[0]!.expiresAt.getTime() - rows[0]!.createdAt.getTime()).toBe(THIRTY_MINUTES);
    const audit = await ctx.owner.auditLog.findMany({ where: { companyId } });
    expect(JSON.stringify(audit)).not.toContain(token);
  });

  it('an English user gets the English email', async () => {
    await ctx.owner.user.update({ where: { id: founderId }, data: { locale: 'en' } });
    await forgot(founderEmail).expect(202);
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]!.subject).not.toMatch(/[؀-ۿ]/);
    expect(fake.sent[0]!.text).toMatch(/30 minutes/);
  });

  it('normalises the address (case and spaces) like login', async () => {
    await forgot(`  ${founderEmail.toUpperCase()} `).expect(202);
    expect(fake.sent).toHaveLength(1);
  });

  it('an unknown email: the same 202 {}, no email, no row, and the same dummy-hash cost as a known one', async () => {
    const passwords = ctx.app.get(PasswordService);
    // Warm the dummy hash: its first call also computes the hash it verifies against.
    await passwords.dummyVerify('warm-up');
    const spy = jest.spyOn(passwords, 'dummyVerify');
    try {
      const t0 = performance.now();
      const res = await forgot('nobody@reset.test').expect(202);
      const unknownMs = performance.now() - t0;
      expect(res.body).toEqual({});
      expect(fake.sent).toHaveLength(0);
      expect(await ctx.owner.passwordResetToken.count()).toBe(0);
      expect(spy).toHaveBeenCalledTimes(1);

      // The known arm pays the same dummy verify, so both arms cost at least one argon2 verify.
      const t1 = performance.now();
      await forgot(founderEmail).expect(202);
      const knownMs = performance.now() - t1;
      expect(spy).toHaveBeenCalledTimes(2);

      const d0 = performance.now();
      await passwords.dummyVerify('measure');
      const dummyMs = performance.now() - d0;
      // Loose on purpose (shared CI machine): the unknown arm is not faster than a dummy verify, and the
      // two arms differ by less than a few dummy verifies.
      expect(unknownMs).toBeGreaterThanOrEqual(dummyMs * 0.5);
      expect(Math.abs(knownMs - unknownMs)).toBeLessThan(dummyMs * 4 + 50);
    } finally {
      spy.mockRestore();
    }
  });

  it('a deactivated user: 202 {}, no email, no row', async () => {
    await ctx.owner.user.update({ where: { id: founderId }, data: { active: false } });
    const res = await forgot(founderEmail).expect(202);
    expect(res.body).toEqual({});
    expect(fake.sent).toHaveLength(0);
    expect(await ctx.owner.passwordResetToken.count()).toBe(0);
  });

  it('a user with a phone only cannot be found by email: 202, no email (R8)', async () => {
    await ctx.owner.user.update({ where: { id: founderId }, data: { email: null, phone: '+254712345678' } });
    await forgot(founderEmail).expect(202);
    expect(fake.sent).toHaveLength(0);
  });

  it('validates the body: 422 for a malformed address or an extra key', async () => {
    for (const body of [{ email: 'not-an-email' }, { email: founderEmail, extra: 1 }, {}]) {
      const res = await http().post('/auth/forgot-password').send(body);
      expect({ body, status: res.status, code: res.body.code }).toEqual({ body, status: 422, code: ERROR_CODES.VALIDATION_FAILED });
    }
  });

  describe('POST /auth/reset-password', () => {
    let token: string;
    let oldAccess: string;

    beforeEach(async () => {
      oldAccess = (await login(founderEmail, PASSWORD).expect(200)).body.accessToken;
      await ctx.owner.user.update({ where: { id: founderId }, data: { mustChangePassword: true } });
      await forgot(founderEmail).expect(202);
      token = tokenOf(fake.sent[0]!.text);
      fake.sent.length = 0;
    });

    it('204: the new password logs in, old tokens are replaced, mustChangePassword is cleared, a "password changed" email goes out', async () => {
      const before = await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } });
      const res = await reset(token).expect(204);
      expect(res.text).toBe('');

      const after = await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } });
      expect(after.sessionVersion).toBe(before.sessionVersion + 1);
      expect(after.mustChangePassword).toBe(false);
      expect(after.passwordHash).not.toBe(before.passwordHash);

      const old = await http().get('/me').set('authorization', `Bearer ${oldAccess}`);
      expect(old.status).toBe(401);
      expect(old.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.SESSION_REPLACED });

      const ok = await login(founderEmail, NEW_PASSWORD).expect(200);
      expect(ok.body.user.mustChangePassword).toBe(false);
      expect((await login(founderEmail, PASSWORD)).status).toBe(401);

      expect(fake.sent).toHaveLength(1);
      expect(fake.sent[0]!.to).toBe(founderEmail);
      expect(fake.sent[0]!.text).not.toMatch(/token=/);
      expect(fake.sent[0]!.subject).toMatch(/[؀-ۿ]/);

      const row = await ctx.owner.passwordResetToken.findUniqueOrThrow({ where: { tokenHash: sha256(token) } });
      expect(row.usedAt).not.toBeNull();

      const audits = await ctx.owner.auditLog.findMany({ where: { companyId, action: 'USER_PASSWORD_CHANGED' } });
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({ entity: 'User', entityId: founderId, actorId: founderId });
      const dump = JSON.stringify(audits);
      expect(dump).not.toContain(token);
      expect(dump).not.toContain(NEW_PASSWORD);
    });

    it('the same link again: 400 RESET_LINK_INVALID (Review Focus 3)', async () => {
      await reset(token).expect(204);
      const again = await reset(token, 'yet another passphrase');
      expect(again.status).toBe(400);
      expect(again.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.RESET_LINK_INVALID });
      await login(founderEmail, NEW_PASSWORD).expect(200);
    });

    it('concurrent uses of one link: exactly one 204, the others 400, never a 500', async () => {
      // Several at once, so some pass the pre-read together and only the conditional claim can stop them.
      const results = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => reset(token, `concurrent pass number ${n}`)));
      const statuses = results.map((r) => r.status).sort();
      expect(statuses).toEqual([204, 400, 400, 400, 400, 400]);
      expect(results.filter((r) => r.status === 400).every((r) => r.body.code === ERROR_CODES.RESET_LINK_INVALID)).toBe(true);
    });

    it('a reset racing new forgot requests for the same user: reset is only ever 204 or 400, never a 500 (no deadlock)', async () => {
      for (let round = 0; round < 8; round++) {
        await forgot(founderEmail).expect(202);
        const fresh = tokenOf(fake.sent[fake.sent.length - 1]!.text);
        const [r, f1, f2] = await Promise.all([reset(fresh, `racing passphrase ${round}`), forgot(founderEmail), forgot(founderEmail)]);
        expect([204, 400]).toContain(r.status);
        expect([f1.status, f2.status]).toEqual([202, 202]);
      }
      // Every forgot that raced still wrote its token (a swallowed deadlock would leave fewer rows).
      expect(await ctx.owner.passwordResetToken.count({ where: { userId: founderId } })).toBe(1 + 8 * 3);
    });

    it('an older link after a newer request: 400 RESET_LINK_INVALID, and the newer link works (Review Focus 3)', async () => {
      await forgot(founderEmail).expect(202);
      const newer = tokenOf(fake.sent[0]!.text);
      expect(newer).not.toBe(token);

      const old = await reset(token);
      expect(old.status).toBe(400);
      expect(old.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.RESET_LINK_INVALID });
      await reset(newer).expect(204);
    });

    it('a link past 30 minutes on the simulated clock: 400; one millisecond before: 204', async () => {
      const row = await ctx.owner.passwordResetToken.findUniqueOrThrow({ where: { tokenHash: sha256(token) } });
      ctx.clock.set(new Date(row.expiresAt.getTime()));
      const late = await reset(token);
      expect(late.status).toBe(400);
      expect(late.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.RESET_LINK_INVALID });

      ctx.clock.set(new Date(row.expiresAt.getTime() - 1));
      await reset(token).expect(204);
    });

    it('an unknown token: 400 RESET_LINK_INVALID; a malformed one: 422', async () => {
      const unknown = await reset('A'.repeat(43));
      expect(unknown.status).toBe(400);
      expect(unknown.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.RESET_LINK_INVALID });

      for (const body of [
        { token: 'short', newPassword: NEW_PASSWORD },
        { token, newPassword: 'short' },
        { token, newPassword: NEW_PASSWORD, extra: 1 },
      ]) {
        const res = await http().post('/auth/reset-password').send(body);
        expect({ body, status: res.status, code: res.body.code }).toEqual({ body, status: 422, code: ERROR_CODES.VALIDATION_FAILED });
      }
    });

    it('a user deactivated after the request: 400, and the password is unchanged', async () => {
      await ctx.owner.user.update({ where: { id: founderId }, data: { active: false } });
      const res = await reset(token);
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.RESET_LINK_INVALID });
      await ctx.owner.user.update({ where: { id: founderId }, data: { active: true } });
      await login(founderEmail, PASSWORD).expect(200);
    });
  });

  it('company B, in its own RLS context, cannot read company A token rows', async () => {
    await forgot(founderEmail).expect(202);
    const other = await http()
      .post('/auth/signup')
      .send({ companyName: 'Other Co', name: 'Other', email: 'other@reset.test', password: PASSWORD, locale: 'en' })
      .expect(201);
    const prisma = ctx.app.get(PrismaService);
    const ctxFor = (cid: string, uid: string) => ({ companyId: cid, userId: uid, role: null, homeProjectId: null });
    const seenByB = await prisma.runInTenant(ctxFor(other.body.company.id, other.body.user.id), (db) =>
      db.$queryRaw<unknown[]>`SELECT id FROM password_reset_tokens`,
    );
    expect(seenByB).toHaveLength(0);
    const seenByA = await prisma.runInTenant(ctxFor(companyId, founderId), (db) =>
      db.$queryRaw<unknown[]>`SELECT id FROM password_reset_tokens`,
    );
    expect(seenByA).toHaveLength(1);
  });
});

describe('forgot-password with EMAIL_PROVIDER unset (R9)', () => {
  let ctx: TestApp;
  let saved: string | undefined;

  beforeAll(async () => {
    // Jest shares one process across spec files: restore the provider afterwards.
    saved = process.env.EMAIL_PROVIDER;
    delete process.env.EMAIL_PROVIDER;
    resetEnvCache();
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.close();
    if (saved === undefined) delete process.env.EMAIL_PROVIDER;
    else process.env.EMAIL_PROVIDER = saved;
    resetEnvCache();
  });

  it('answers 202 {} for a known address and sends nothing', async () => {
    await resetDb(ctx);
    expect(ctx.app.get(EmailRegistry).provider()).toBeNull();
    await request(ctx.app.getHttpServer())
      .post('/auth/signup')
      .send({ companyName: 'Quiet Co', name: 'Founder', email: 'founder@quiet.test', password: PASSWORD, locale: 'en' })
      .expect(201);
    const res = await request(ctx.app.getHttpServer()).post('/auth/forgot-password').send({ email: 'founder@quiet.test' }).expect(202);
    expect(res.body).toEqual({});
    expect(await ctx.owner.passwordResetToken.count()).toBe(0);
  });
});
