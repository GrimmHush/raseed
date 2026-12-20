import argon2 from 'argon2';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES } from '@raseed/shared';
import { AuthService } from '../src/auth/auth.service';
import { LegalVersionsProvider } from '../src/auth/legal-versions';
import { PasswordService } from '../src/auth/password.service';
import { LEGACY_REFRESH_COOKIE, REFRESH_COOKIE } from '../src/auth/refresh-cookie';
import { getEnv } from '../src/config/env';
import { createTestApp, resetDb, resetThrottle, type TestApp } from './helpers/app';
import { withoutRequestId } from './helpers/error-contract';
import { enrolUserDirectly } from './helpers/tenant-mfa';

const signup = {
  companyName: 'Nairobi Contractors Ltd',
  name: 'Saif',
  email: 'saif@example.com',
  password: 'correct horse battery',
  locale: 'ar',
};

const CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const secondSignup = {
  companyName: 'Mombasa Builders Ltd',
  name: 'Amina',
  email: 'amina@example.com',
  phone: '+254712345678',
  password: 'another long passphrase',
  locale: 'en',
};

describe('auth', () => {
  let app: INestApplication;
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx);
    // This file posts 20 signups and 17 logins from one address. The limits are
    // raised for the suite (test/setup-env.ts), but clearing the buckets as well
    // means a later change to those numbers cannot quietly fail this file --
    // without anyone switching the guard off. See docs/DECISIONS.md D-008.
    await resetThrottle(ctx);
  });

  describe('POST /auth/signup', () => {
    it('creates the company, a 3-day (unverified, M11 Task 4) trial and a MANAGEMENT user', async () => {
      const res = await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);

      expect(res.body.user).toMatchObject({ name: 'Saif', role: 'MANAGEMENT', locale: 'ar' });
      expect(res.body.company).toMatchObject({ name: 'Nairobi Contractors Ltd' });
      expect(res.body.accessToken).toEqual(expect.any(String));
      expect(res.body.user.passwordHash).toBeUndefined();
      expect(res.body.refreshToken).toBeUndefined();

      const sub = await ctx.owner.subscription.findFirstOrThrow({ where: { companyId: res.body.company.id } });
      expect(sub.status).toBe('TRIALING');
      expect(sub.planId).toBe('BASIC');
      const days = (sub.trialEndsAt!.getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(2.9);
      expect(days).toBeLessThan(3.1);
      expect(res.body.user.emailVerified).toBe(false);
    });

    it('signup in Africa/Nairobi sets KE (M15, C18, D-123): the zone and the country come from one constant, through raseed_auth', async () => {
      // Signup takes no zone: every company starts in DEFAULT_TIMEZONE (Africa/Nairobi), so the country is KE. Another
      // zone leaving null is countryForTimezone's unit test (packages/shared enums.test.ts).
      const res = await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      const company = await ctx.owner.company.findUniqueOrThrow({ where: { id: res.body.company.id } });
      expect(company).toMatchObject({ timezone: 'Africa/Nairobi', country: 'KE' });
    });

    it('stores the signup source (M26, D-197) when given, null when not, and refuses an unknown one with a field error', async () => {
      const withSource = await request(app.getHttpServer()).post('/auth/signup').send({ ...signup, signupSource: 'SEARCH' }).expect(201);
      expect((await ctx.owner.company.findUniqueOrThrow({ where: { id: withSource.body.company.id } })).signupSource).toBe('SEARCH');
      const without = await request(app.getHttpServer()).post('/auth/signup').send(secondSignup).expect(201);
      expect((await ctx.owner.company.findUniqueOrThrow({ where: { id: without.body.company.id } })).signupSource).toBeNull();
      const bad = await request(app.getHttpServer())
        .post('/auth/signup')
        .send({ ...signup, email: 'tv@example.com', signupSource: 'TV' })
        .expect(422);
      expect(bad.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect(bad.body.details.fields.map((f: { path: string }) => f.path)).toEqual(['signupSource']);
      expect(await ctx.owner.company.count()).toBe(2);
    });

    it('sets an httpOnly refresh cookie', async () => {
      const res = await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('raseed_rt='));
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=Lax/i);
      expect(cookie).toMatch(/Path=\/(;|$)/);
    });

    it('rejects a duplicate email with EMAIL_TAKEN', async () => {
      await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      const res = await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(409);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.EMAIL_TAKEN });
    });

    it('rejects a duplicate phone with PHONE_TAKEN', async () => {
      await request(app.getHttpServer()).post('/auth/signup').send(secondSignup).expect(201);
      const res = await request(app.getHttpServer())
        .post('/auth/signup')
        .send({ ...secondSignup, email: 'other@example.com' })
        .expect(409);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.PHONE_TAKEN });
    });

    it('reports an email registered to a different company as plain EMAIL_TAKEN, with no extra fields', async () => {
      // Emails are globally unique by design, so signup cannot tell the two
      // cases apart and must not try: the response is identical either way.
      await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      const res = await request(app.getHttpServer())
        .post('/auth/signup')
        .send({ ...secondSignup, email: signup.email })
        .expect(409);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.EMAIL_TAKEN });
    });

    it('leaves no orphan company or subscription after a rejected duplicate signup', async () => {
      // The pre-check normally rejects this before any insert, so this asserts
      // the outcome, not the transaction rollback path.
      await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      await request(app.getHttpServer())
        .post('/auth/signup')
        .send({ ...secondSignup, email: signup.email })
        .expect(409);
      expect(await ctx.owner.company.count()).toBe(1);
      expect(await ctx.owner.subscription.count()).toBe(1);
    });

    it('lets exactly one of two concurrent signups with the same email win, and leaves one company', async () => {
      // Both pass the pre-check or the loser hits P2002 inside the transaction;
      // either way the outcome is one 201, one 409 EMAIL_TAKEN, one company.
      const [a, b] = await Promise.all([
        request(app.getHttpServer()).post('/auth/signup').send(signup),
        request(app.getHttpServer()).post('/auth/signup').send({ ...secondSignup, email: signup.email }),
      ]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      const loser = a.status === 409 ? a : b;
      expect(loser.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.EMAIL_TAKEN });
      expect(await ctx.owner.company.count()).toBe(1);
      expect(await ctx.owner.subscription.count()).toBe(1);
    });

    it('rejects a signup without an email, with or without a phone (D-094)', async () => {
      const { email, ...rest } = signup;
      for (const body of [rest, { ...rest, phone: undefined }]) {
        const res = await request(app.getHttpServer()).post('/auth/signup').send(body).expect(422);
        expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
        expect(res.body.details.fields).toEqual([{ path: 'email', code: 'invalid_type' }]);
      }
      expect(await ctx.owner.company.count()).toBe(0);
    });

    describe('Terms acceptance at signup (O2, Ruling M16-g; M17c T1, C3)', () => {
      const terms = { termsVersion: true, termsAcceptedAt: true, privacyVersion: true } as const;
      const version = '2027-01-01';
      /** Publishes `v` as the legal:publish CLI would (a minor version, in effect now). resetDb truncates terms_versions. */
      const publish = (v: string, at = new Date()) =>
        ctx.owner.termsVersion.create({
          data: { version: v, publishedAt: at, effectiveAt: at, isMaterial: false, summaryEn: 's', summaryAr: 'م', bodyEn: 'b', bodyAr: 'ب', createdBy: 'test' },
        });

      it('while no version is published (as shipped), signup works as before, ignores the fields, and records nothing', async () => {
        expect(await app.get(LegalVersionsProvider).current()).toBeNull();
        const plain = await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
        // Sent anyway (an old or a future form): still ignored, nothing recorded.
        const sent = await request(app.getHttpServer())
          .post('/auth/signup')
          .send({ ...secondSignup, acceptTerms: false, termsVersion: 'stale', privacyVersion: 'stale' })
          .expect(201);
        for (const id of [plain.body.user.id, sent.body.user.id]) {
          expect(await ctx.owner.user.findUniqueOrThrow({ where: { id }, select: terms })).toEqual({ termsVersion: null, termsAcceptedAt: null, privacyVersion: null });
        }
        expect(await ctx.owner.auditLog.count({ where: { action: 'TERMS_ACCEPTED' } })).toBe(0);
        expect(await ctx.owner.termsAcceptance.count()).toBe(0);
      });

      describe('with a version published in terms_versions', () => {
        beforeEach(async () => {
          await publish('2026-12-01');
          await publish(version);
        });

        it('the latest version is the current one', async () => {
          expect(await app.get(LegalVersionsProvider).current()).toMatchObject({ terms: version, privacy: version, material: false });
        });

        it('signup reads the version\'s label and dates only, never its bodies (final review I1)', async () => {
          const provider = app.get(LegalVersionsProvider);
          const full = jest.spyOn(provider, 'latest');
          const meta = jest.spyOn(provider, 'latestMeta');
          try {
            await request(app.getHttpServer())
              .post('/auth/signup')
              .send({ ...signup, acceptTerms: true, termsVersion: version, privacyVersion: version })
              .expect(201);
            expect(meta).toHaveBeenCalled();
            expect(full).not.toHaveBeenCalled();
          } finally {
            full.mockRestore();
            meta.mockRestore();
          }
        });

        it('refuses a signup without acceptance or with an old version: 422 TERMS_NOT_ACCEPTED, nothing written', async () => {
          for (const body of [
            signup,
            { ...signup, acceptTerms: false, termsVersion: version, privacyVersion: version },
            { ...signup, acceptTerms: true, termsVersion: '2026-12-01', privacyVersion: version },
            { ...signup, acceptTerms: true, termsVersion: version, privacyVersion: '2026-12-01' },
          ]) {
            const res = await request(app.getHttpServer()).post('/auth/signup').send(body).expect(422);
            expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.TERMS_NOT_ACCEPTED });
          }
          expect(await ctx.owner.company.count()).toBe(0);
          expect(await ctx.owner.user.count()).toBe(0);
          expect(await ctx.owner.termsAcceptance.count()).toBe(0);
        });

        it('stores the version and termsAcceptedAt = the company createdAt, writes the SIGNUP acceptance row with the IP (through raseed_auth), and audits TERMS_ACCEPTED', async () => {
          const res = await request(app.getHttpServer())
            .post('/auth/signup')
            .send({ ...signup, acceptTerms: true, termsVersion: version, privacyVersion: version })
            .expect(201);
          const company = await ctx.owner.company.findUniqueOrThrow({ where: { id: res.body.company.id } });
          const user = await ctx.owner.user.findUniqueOrThrow({ where: { id: res.body.user.id }, select: terms });
          expect(user).toEqual({ termsVersion: version, termsAcceptedAt: company.createdAt, privacyVersion: version });
          const acceptances = await ctx.owner.termsAcceptance.findMany({ where: { companyId: company.id } });
          expect(acceptances).toEqual([
            { id: expect.any(String), companyId: company.id, userId: res.body.user.id, version, method: 'SIGNUP', acceptedAt: company.createdAt, ip: expect.stringMatching(/127\.0\.0\.1|::1/) },
          ]);
          const [row, ...more] = await ctx.owner.auditLog.findMany({ where: { action: 'TERMS_ACCEPTED' } });
          expect(more).toHaveLength(0);
          expect(row).toMatchObject({ companyId: company.id, actorId: res.body.user.id, entity: 'User', entityId: res.body.user.id });
          expect(row!.after).toEqual({ termsVersion: version, privacyVersion: version, acceptedAt: company.createdAt.toISOString() });
        });
      });
    });

    describe('one mailbox, one trial (D-095)', () => {
      const at = (email: string, n: number) => ({ ...signup, companyName: `Variant Co ${n}`, email });

      it('refuses a plus-tag, dot or googlemail.com variant of a signed-up Gmail as plain EMAIL_TAKEN', async () => {
        const first = await request(app.getHttpServer()).post('/auth/signup').send(at('name+1@gmail.com', 1)).expect(201);
        const company = await ctx.owner.company.findUniqueOrThrow({ where: { id: first.body.company.id } });
        expect(company.signupEmailKey).toBe('name@gmail.com');

        for (const [n, variant] of ['n.ame+2@googlemail.com', 'NAME@gmail.com', 'na.me@gmail.com'].entries()) {
          const res = await request(app.getHttpServer()).post('/auth/signup').send(at(variant, n + 2)).expect(409);
          expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.EMAIL_TAKEN });
        }
        expect(await ctx.owner.company.count()).toBe(1);
        expect(await ctx.owner.subscription.count()).toBe(1);
        expect(await ctx.owner.user.count()).toBe(1);

        await request(app.getHttpServer()).post('/auth/signup').send(at('other@gmail.com', 9)).expect(201);
        expect(await ctx.owner.company.count()).toBe(2);
      });

      it('drops a plus-tag on any domain, and keeps dots outside Gmail', async () => {
        await request(app.getHttpServer()).post('/auth/signup').send(at('first.last@example.com', 1)).expect(201);
        const res = await request(app.getHttpServer()).post('/auth/signup').send(at('first.last+again@example.com', 2)).expect(409);
        expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.EMAIL_TAKEN });
        await request(app.getHttpServer()).post('/auth/signup').send(at('firstlast@example.com', 3)).expect(201);
      });

      it('lets exactly one of two concurrent variant signups win', async () => {
        const [a, b] = await Promise.all([
          request(app.getHttpServer()).post('/auth/signup').send(at('race+a@gmail.com', 1)),
          request(app.getHttpServer()).post('/auth/signup').send({ ...secondSignup, email: 'r.ace+b@gmail.com' }),
        ]);
        expect([a.status, b.status].sort()).toEqual([201, 409]);
        expect((a.status === 409 ? a : b).body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.EMAIL_TAKEN });
        expect(await ctx.owner.company.count()).toBe(1);
      });

      it('keys nothing for staff a manager creates', async () => {
        const res = await request(app.getHttpServer()).post('/auth/signup').send(at('owner@example.com', 1)).expect(201);
        const project = await ctx.owner.project.create({ data: { companyId: res.body.company.id, name: 'Site' } });
        await request(app.getHttpServer())
          .post('/users')
          .set('Authorization', `Bearer ${res.body.accessToken}`)
          .send({ name: 'Staff', email: 'owner+staff@example.com', role: 'STORES_MANAGER', homeProjectId: project.id, locale: 'en' })
          .expect(201);
        expect(await ctx.owner.company.findMany({ select: { signupEmailKey: true } })).toEqual([{ signupEmailKey: 'owner@example.com' }]);
      });
    });

    it('refuses a throwaway email domain, or a subdomain of one, with DISPOSABLE_EMAIL and writes nothing (D-095)', async () => {
      for (const email of ['x@mailinator.com', 'x@sub.mailinator.com', 'X@MAILINATOR.COM']) {
        const res = await request(app.getHttpServer()).post('/auth/signup').send({ ...signup, email }).expect(400);
        expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.DISPOSABLE_EMAIL });
      }
      expect(await ctx.owner.company.count()).toBe(0);
      expect(await ctx.owner.user.count()).toBe(0);
      expect(await ctx.owner.subscription.count()).toBe(0);
    });

    it('defaults the user and company locale to Arabic', async () => {
      const { locale, ...rest } = signup;
      const res = await request(app.getHttpServer()).post('/auth/signup').send(rest).expect(201);
      expect(res.body.user.locale).toBe('ar');
      expect(res.body.company.defaultLocale).toBe('ar');
    });
  });

  describe('POST /auth/login', () => {
    beforeEach(async () => {
      await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
    });

    it('logs in with the right credentials', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'saif@example.com', password: signup.password, deviceId: 'device-a' })
        .expect(200);
      expect(res.body.accessToken).toEqual(expect.any(String));
    });

    it('accepts an email in any case', async () => {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'SAIF@Example.COM', password: signup.password, deviceId: 'device-a' })
        .expect(200);
    });

    it('returns INVALID_CREDENTIALS for a wrong password', async () => {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'saif@example.com', password: 'wrong password!!', deviceId: 'device-a' })
        .expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.INVALID_CREDENTIALS });
    });

    it('answers an unknown identifier exactly as it answers a wrong password', async () => {
      const wrongPassword = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'saif@example.com', password: 'wrong password!!', deviceId: 'device-a' });
      const unknownUser = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'nobody@example.com', password: 'wrong password!!', deviceId: 'device-a' });

      expect(wrongPassword.status).toBe(401);
      expect(unknownUser.status).toBe(wrongPassword.status);
      expect(withoutRequestId(unknownUser.body)).toEqual(withoutRequestId(wrongPassword.body));
      expect(unknownUser.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.INVALID_CREDENTIALS });
      // Neither response may set a cookie: that would also tell them apart.
      expect(unknownUser.headers['set-cookie']).toBeUndefined();
      expect(wrongPassword.headers['set-cookie']).toBeUndefined();
    });

    it('refuses a deactivated account', async () => {
      await ctx.owner.$executeRawUnsafe(`UPDATE users SET active = false WHERE email = 'saif@example.com'`);
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'saif@example.com', password: signup.password, deviceId: 'device-a' })
        .expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.ACCOUNT_INACTIVE });
    });

    it('resolves a user in a different company with no company selector (cross-tenant lookup)', async () => {
      // Two companies now exist. The login form carries no company, so finding
      // Amina means reading `users` across tenants through raseed_auth. With the
      // auth_bootstrap policy missing this returns INVALID_CREDENTIALS.
      const second = await request(app.getHttpServer()).post('/auth/signup').send(secondSignup).expect(201);
      expect(await ctx.owner.company.count()).toBe(2);

      const byEmail = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'amina@example.com', password: secondSignup.password, deviceId: 'device-x' })
        .expect(200);
      expect(byEmail.body.company.id).toBe(second.body.company.id);
      expect(byEmail.body.user.id).toBe(second.body.user.id);

      const byPhone = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: '+254712345678', password: secondSignup.password, deviceId: 'device-x' })
        .expect(200);
      expect(byPhone.body.company.id).toBe(second.body.company.id);
    });

    it('rejects a password that belongs to a different account', async () => {
      await request(app.getHttpServer()).post('/auth/signup').send(secondSignup).expect(201);
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'amina@example.com', password: signup.password, deviceId: 'device-x' })
        .expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.INVALID_CREDENTIALS });
    });

    it('M14-c (D-113): logs in by phone typed with spaces, dashes, parentheses or a 00 prefix', async () => {
      await request(app.getHttpServer()).post('/auth/signup').send(secondSignup).expect(201);
      for (const identifier of ['+254 712 345 678', '00254712345678', '(+254) 712-345-678']) {
        await request(app.getHttpServer()).post('/auth/login').send({ identifier, password: secondSignup.password, deviceId: 'device-x' }).expect(200);
      }
    });

    it('M14-c: a national number (07...) is not guessed into a country: the generic 401, as an unknown identifier', async () => {
      await request(app.getHttpServer()).post('/auth/signup').send(secondSignup).expect(201);
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: '0712345678', password: secondSignup.password, deviceId: 'device-x' })
        .expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.INVALID_CREDENTIALS });
    });

    it('M14-c: a phone typed with spaces at signup is saved as E.164, so it signs in either way', async () => {
      const res = await request(app.getHttpServer()).post('/auth/signup').send({ ...secondSignup, phone: '00254 712 345 678' }).expect(201);
      const row = await ctx.owner.user.findUniqueOrThrow({ where: { id: res.body.user.id }, select: { phone: true } });
      expect(row.phone).toBe('+254712345678');
      await request(app.getHttpServer()).post('/auth/login').send({ identifier: '+254712345678', password: secondSignup.password, deviceId: 'device-x' }).expect(200);
    });

    it('audit-08 item 2: a password shorter than 12 is compared, not refused: the right one signs in, a wrong one is the ordinary 401', async () => {
      // A hash saved before the 12-character rule. 422 here would strand the user.
      await ctx.owner.user.updateMany({ where: { email: 'saif@example.com' }, data: { passwordHash: await new PasswordService().hash('old pw') } });
      await request(app.getHttpServer()).post('/auth/login').send({ identifier: 'saif@example.com', password: 'old pw', deviceId: 'device-a' }).expect(200);
      const wrong = await request(app.getHttpServer()).post('/auth/login').send({ identifier: 'saif@example.com', password: 'nope', deviceId: 'device-a' }).expect(401);
      expect(wrong.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.INVALID_CREDENTIALS });
    });
  });

  describe('M14-a (D-113): a hash weaker than the current cost is upgraded at sign-in', () => {
    /** argon2id at a cost below today's floor, as a hash written by an older build would be. */
    const weakHash = (plain: string) => argon2.hash(plain, { type: argon2.argon2id, memoryCost: 8192, timeCost: 1, parallelism: 1 });
    const saif = () => ctx.owner.user.findFirstOrThrow({ where: { email: 'saif@example.com' }, select: { id: true, companyId: true, passwordHash: true, sessionVersion: true } });
    const login = (password = signup.password) =>
      request(app.getHttpServer()).post('/auth/login').send({ identifier: 'saif@example.com', password, deviceId: 'device-a' });

    beforeEach(async () => {
      await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      await ctx.owner.user.updateMany({ where: { email: 'saif@example.com' }, data: { passwordHash: await weakHash(signup.password) } });
    });

    it('signs in with the weak hash, stores one at the current cost, and bumps sessionVersion only once (the sign-in\'s own)', async () => {
      const before = await saif();
      expect(before.passwordHash).toMatch(/^\$argon2id\$v=19\$m=8192,t=1,p=1\$/);
      await login().expect(200);
      const after = await saif();
      expect(after.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
      expect(after.sessionVersion).toBe(before.sessionVersion + 1);
      // The upgraded hash is the same password, and a current hash is left alone at the next sign-in.
      await login().expect(200);
      expect((await saif()).passwordHash).toBe(after.passwordHash);
    });

    it('a wrong password, or the right one on a deactivated account, leaves the weak hash untouched', async () => {
      const before = await saif();
      await login('wrong password!!').expect(401);
      expect((await saif()).passwordHash).toBe(before.passwordHash);
      await ctx.owner.user.update({ where: { id: before.id }, data: { active: false } });
      await login().expect(401);
      expect((await saif()).passwordHash).toBe(before.passwordHash);
    });

    it('the password step of an enrolled user upgrades the hash without touching sessionVersion, so the challenge still verifies', async () => {
      const before = await saif();
      const { recoveryCodes } = await enrolUserDirectly(ctx, before);
      const step = await login().expect(401);
      expect(step.body.code).toBe(ERROR_CODES.MFA_REQUIRED);
      const mid = await saif();
      expect(mid.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
      expect(mid.sessionVersion).toBe(before.sessionVersion);
      await request(app.getHttpServer())
        .post('/auth/mfa/verify')
        .send({ mfaToken: step.body.details.mfaToken, recoveryCode: recoveryCodes[0] })
        .expect(200);
    });
  });

  describe('login across tenants, arranged without signup', () => {
    it('finds a user in the second of two companies with no company selector', async () => {
      // Companies and users are inserted straight through the admin client, so
      // nothing here depends on the signup endpoint. Resolving the second
      // company's user by email alone is a cross-tenant read through
      // raseed_auth, and fails if the auth_bootstrap policy on users is absent.
      const passwords = new PasswordService();
      const makeUser = async (companyName: string, email: string, password: string) => {
        const company = await ctx.owner.company.create({ data: { name: companyName } });
        const user = await ctx.owner.user.create({
          data: {
            companyId: company.id,
            role: 'MANAGEMENT',
            name: companyName,
            email,
            passwordHash: await passwords.hash(password),
          },
        });
        return { company, user };
      };
      await makeUser('First Co', 'first@example.com', 'first long passphrase');
      const second = await makeUser('Second Co', 'second@example.com', 'second long passphrase');
      expect(await ctx.owner.company.count()).toBe(2);

      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'second@example.com', password: 'second long passphrase', deviceId: 'device-z' })
        .expect(200);
      expect(res.body.company.id).toBe(second.company.id);
      expect(res.body.user.id).toBe(second.user.id);
    });
  });

  describe('single active device (HANDOVER section 5)', () => {
    let firstToken: string;

    beforeEach(async () => {
      await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'saif@example.com', password: signup.password, deviceId: 'device-a' })
        .expect(200);
      firstToken = res.body.accessToken;
    });

    it('accepts the first device before a second login', async () => {
      await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${firstToken}`).expect(200);
    });

    it('invalidates the first device token after a login elsewhere', async () => {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'saif@example.com', password: signup.password, deviceId: 'device-b' })
        .expect(200);

      const res = await request(app.getHttpServer())
        .get('/me')
        .set('Authorization', `Bearer ${firstToken}`)
        .expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.SESSION_REPLACED });
    });

    it('bumps sessionVersion and rebinds the device on a second login', async () => {
      const before = await ctx.owner.user.findFirstOrThrow({ where: { email: 'saif@example.com' } });
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'saif@example.com', password: signup.password, deviceId: 'device-b' })
        .expect(200);
      const after = await ctx.owner.user.findFirstOrThrow({ where: { email: 'saif@example.com' } });
      expect(after.sessionVersion).toBe(before.sessionVersion + 1);
      expect(after.activeDeviceId).toBe('device-b');
    });
  });

  describe('POST /auth/refresh', () => {
    let agent: ReturnType<typeof request.agent>;

    beforeEach(async () => {
      // An agent keeps the httpOnly cookie jar across requests, which is the
      // only way the refresh token is ever presented.
      agent = request.agent(app.getHttpServer());
      await agent.post('/auth/signup').send(signup).expect(201);
    });

    it('mints a working access token from the refresh cookie', async () => {
      const res = await agent.post('/auth/refresh').send({}).expect(200);
      expect(res.body.accessToken).toEqual(expect.any(String));
      await request(app.getHttpServer())
        .get('/me')
        .set('Authorization', `Bearer ${res.body.accessToken}`)
        .expect(200);
    });

    it('mints an access token from the signup cookie', async () => {
      const res = await agent.post('/auth/refresh').send({}).expect(200);
      expect(res.body.accessToken).toEqual(expect.any(String));
      expect(res.body.user).toMatchObject({ name: 'Saif', role: 'MANAGEMENT' });
      expect(res.body.refreshToken).toBeUndefined();
    });

    it('does not change sessionVersion on refresh', async () => {
      const before = await ctx.owner.user.findFirstOrThrow({ where: { email: signup.email } });
      await agent.post('/auth/refresh').send({}).expect(200);
      const after = await ctx.owner.user.findFirstOrThrow({ where: { email: signup.email } });
      expect(after.sessionVersion).toBe(before.sessionVersion);
    });

    it('two concurrent refreshes with one cookie both succeed', async () => {
      const cookie = (await agent.post('/auth/refresh').send({})).headers['set-cookie'] as unknown as string[];
      const pair = cookie[0]!.split(';')[0]!;
      const [a, b] = await Promise.all([
        request(app.getHttpServer()).post('/auth/refresh').set('Cookie', pair).send({}),
        request(app.getHttpServer()).post('/auth/refresh').set('Cookie', pair).send({}),
      ]);
      expect([a.status, b.status]).toEqual([200, 200]);
    });

    // "Rotation" here means the cookie is re-issued with a fresh Max-Age so the
    // session slides forward. Within one second the token value can be
    // byte-identical, and there is no reuse detection (DECISIONS D-005).
    it('re-issues the refresh cookie with the same security attributes', async () => {
      // Attribute names and values, minus the cookie value and the Expires
      // timestamp (both vary by the second). Max-Age is compared by presence and
      // value, since it is a fixed TTL, not a timestamp.
      const attributes = (res: request.Response) => {
        const header = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('raseed_rt='));
        expect(header).toBeDefined();
        return header!
          .split(';')
          .slice(1)
          .map((part) => part.trim())
          .filter((part) => !/^Expires=/i.test(part))
          .sort();
      };

      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: signup.email, password: signup.password, deviceId: 'device-a' })
        .expect(200);
      // The refresh must present the cookie the login issued, not the signup one.
      const loginCookie = (login.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
      const refreshed = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', loginCookie)
        .send({})
        .expect(200);

      const before = attributes(login);
      const after = attributes(refreshed);
      expect(after).toEqual(before);
      expect(after).toEqual(
        expect.arrayContaining(['HttpOnly', 'SameSite=Lax', 'Path=/', expect.stringMatching(/^Max-Age=\d+$/)]),
      );
      // Pinned deliberately: '/auth' looks tighter but the browser requests
      // /api/auth/refresh, so such a cookie is never sent. Loosening or tightening
      // this means reading docs/DECISIONS.md D-006 first.
      expect(after).toContain('Path=/');
      expect(after).not.toContain('Path=/auth');
      // Secure is gated on NODE_ENV=production, so it must be absent under test.
      expect(after.some((a) => /^Secure$/i.test(a))).toBe(false);
    });

    it('rejects a validly signed refresh token whose cid is not a uuid, with 401 not 500', async () => {
      const jwt = new JwtService();
      const user = await ctx.owner.user.findFirstOrThrow({ where: { email: signup.email } });
      const token = jwt.sign(
        { sub: user.id, cid: 'not-a-uuid', sv: user.sessionVersion, did: user.activeDeviceId, typ: 'refresh' },
        { secret: process.env.JWT_REFRESH_SECRET, expiresIn: 60 },
      );
      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', `raseed_rt=${token}`)
        .send({})
        .expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.UNAUTHENTICATED });
    });

    it('rejects a refresh token signed with HS512, though the secret is right', async () => {
      const jwt = new JwtService();
      const user = await ctx.owner.user.findFirstOrThrow({ where: { email: signup.email } });
      const token = jwt.sign(
        { sub: user.id, cid: user.companyId, sv: user.sessionVersion, did: user.activeDeviceId, typ: 'refresh' },
        { secret: process.env.JWT_REFRESH_SECRET, expiresIn: 60, algorithm: 'HS512' },
      );
      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', `raseed_rt=${token}`)
        .send({})
        .expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.UNAUTHENTICATED });
    });

    it('rejects a request with no cookie', async () => {
      const res = await request(app.getHttpServer()).post('/auth/refresh').send({}).expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.UNAUTHENTICATED });
    });

    it('rejects an access token presented in the refresh cookie', async () => {
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: signup.email, password: signup.password, deviceId: 'device-a' })
        .expect(200);
      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .set('Cookie', `raseed_rt=${login.body.accessToken}`)
        .send({})
        .expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.UNAUTHENTICATED });
    });

    it('returns SESSION_REPLACED once another device logs in', async () => {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: signup.email, password: signup.password, deviceId: 'device-b' })
        .expect(200);

      const res = await agent.post('/auth/refresh').send({}).expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.SESSION_REPLACED });
    });

    it('refuses a deactivated account', async () => {
      await ctx.owner.$executeRawUnsafe(`UPDATE users SET active = false WHERE email = 'saif@example.com'`);
      const res = await agent.post('/auth/refresh').send({}).expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.ACCOUNT_INACTIVE });
    });

    it('stops working after logout', async () => {
      const first = await agent.post('/auth/refresh').send({}).expect(200);
      await request(app.getHttpServer())
        .post('/auth/logout')
        .set('Authorization', `Bearer ${first.body.accessToken}`)
        .expect(204);
      await agent.post('/auth/refresh').send({}).expect(401);
    });
  });

  /**
   * HANDOVER section 13 requires an audit row for every create; docs/DECISIONS.md
   * D-009 is the decision. These rows are written AFTER the auth transaction, from
   * a tenant context opened as the company in question, and a failure to write one
   * does not fail the request -- see the unit tests in auth.service.test.ts for
   * that half, which cannot be arranged over HTTP.
   */
  describe('audit rows for signup and login (D-009)', () => {
    const rows = (action: string) => ctx.owner.auditLog.findMany({ where: { action } });

    it('audits a signup, naming the company, the first user and the trial', async () => {
      const res = await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);

      const [row] = await rows('COMPANY_CREATED');
      expect(row).toMatchObject({
        companyId: res.body.company.id,
        actorId: res.body.user.id,
        entity: 'Company',
        entityId: res.body.company.id,
      });
      expect(row!.after).toMatchObject({
        companyId: res.body.company.id,
        userId: res.body.user.id,
        role: 'MANAGEMENT',
        planId: 'BASIC',
        subscriptionStatus: 'TRIALING',
      });
      // Section 13 wants ip and a request id on every row; signup has no tenant
      // context, so the controller has to hand them over explicitly.
      expect(row!.ip).toEqual(expect.stringMatching(/\d|:/));
      expect(row!.requestId).toEqual(expect.any(String));
      expect(row!.deviceId).toEqual(expect.stringMatching(/^signup-/));
    });

    it('audits a login, with the device it bound', async () => {
      const created = await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: signup.email, password: signup.password, deviceId: 'device-x' })
        .expect(200);

      const [row] = await rows('USER_LOGGED_IN');
      expect(row).toMatchObject({
        companyId: created.body.company.id,
        actorId: created.body.user.id,
        entity: 'User',
        entityId: created.body.user.id,
        deviceId: 'device-x',
      });
      expect(row!.ip).toEqual(expect.stringMatching(/\d|:/));
    });

    it('writes the signup row under the new company, which is the only place RLS lets it be read', async () => {
      const res = await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      const [row] = await rows('COMPANY_CREATED');
      // The row is tenant-scoped like every other: it was written by the app role
      // inside the new company's context, not by raseed_auth (D-003, D-009).
      expect(row!.companyId).toBe(res.body.company.id);
    });

    it('a refused login for a known account writes USER_LOGIN_FAILED with IP and device', async () => {
      const created = await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      await request(app.getHttpServer())
        .post('/auth/login')
        .set('User-Agent', CHROME_WINDOWS)
        .send({ identifier: signup.email, password: 'wrong password entirely', deviceId: 'device-x' })
        .expect(401);
      await ctx.owner.user.update({ where: { id: created.body.user.id }, data: { active: false } });
      await request(app.getHttpServer())
        .post('/auth/login')
        .set('User-Agent', CHROME_WINDOWS)
        .send({ identifier: signup.email, password: signup.password, deviceId: 'device-y' })
        .expect(401);
      // D-109: written after the answer, never awaited by it.
      await app.get(AuthService).settled();

      const failed = await ctx.owner.auditLog.findMany({ where: { action: 'USER_LOGIN_FAILED' }, orderBy: { at: 'asc' } });
      expect(failed).toHaveLength(2);
      expect(failed.map((r) => (r.after as { reason: string }).reason)).toEqual([ERROR_CODES.INVALID_CREDENTIALS, ERROR_CODES.ACCOUNT_INACTIVE]);
      expect(failed.map((r) => r.deviceId)).toEqual(['device-x', 'device-y']);
      for (const row of failed) {
        expect(row).toMatchObject({ companyId: created.body.company.id, actorId: null, entity: 'User', entityId: created.body.user.id });
        expect(row.ip).toEqual(expect.stringMatching(/\d|:/));
        expect((row.after as { device: string }).device).toBe('Chrome 120 · Windows');
        // Never what was typed.
        expect(JSON.stringify(row)).not.toMatch(/saif@example\.com|wrong password|correct horse/);
      }
      expect(await rows('USER_LOGGED_IN')).toHaveLength(0);
    });

    it('an unknown identifier writes no row', async () => {
      await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      const before = await ctx.owner.auditLog.count();
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: 'nobody@example.com', password: signup.password, deviceId: 'device-x' })
        .expect(401);
      await app.get(AuthService).settled();
      expect(await ctx.owner.auditLog.count()).toBe(before);
    });

    it('a signup, the first sign-in, records the same last sign-in columns as a login (fix round 1)', async () => {
      const created = await request(app.getHttpServer()).post('/auth/signup').set('User-Agent', CHROME_WINDOWS).send(signup).expect(201);
      const user = await ctx.owner.user.findUniqueOrThrow({ where: { id: created.body.user.id } });
      expect(user.lastLoginDeviceId).toBe(user.activeDeviceId);
      expect(user.lastLoginDeviceId).toMatch(/^signup-/);
      expect(user.lastLoginDevice).toBe('Chrome 120 · Windows');
      expect(user.lastLoginIp).toEqual(expect.stringMatching(/\d|:/));
      expect(user.lastLoginAt).toEqual(expect.any(Date));
    });

    it('a login records its device label and IP on the USER_LOGGED_IN row and the user row', async () => {
      const created = await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      await request(app.getHttpServer())
        .post('/auth/login')
        .set('User-Agent', CHROME_WINDOWS)
        .send({ identifier: signup.email, password: signup.password, deviceId: 'device-z' })
        .expect(200);
      const [row] = await rows('USER_LOGGED_IN');
      expect((row!.after as { device: string }).device).toBe('Chrome 120 · Windows');
      const user = await ctx.owner.user.findUniqueOrThrow({ where: { id: created.body.user.id } });
      expect(user).toMatchObject({ lastLoginDeviceId: 'device-z', lastLoginDevice: 'Chrome 120 · Windows', lastLoginIp: row!.ip });
      expect(user.lastLoginIp).toEqual(expect.stringMatching(/\d|:/));
    });

    it('writes no signup row for a refused signup', async () => {
      await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(409);
      expect(await rows('COMPANY_CREATED')).toHaveLength(1);
    });
  });
  /**
   * M14 (Rulings M14-d, M14-e, M14-f; D-108). Every hand-signed token below is right in every claim but the one
   * under test, and each refusal has a passing control beside it, so a refusal cannot come from a claim the test
   * forgot.
   */
  describe('token and cookie hardening (D-108)', () => {
    let user: { id: string; companyId: string; sessionVersion: number; activeDeviceId: string | null; role: string; homeProjectId: string | null };
    const jwt = new JwtService();

    beforeEach(async () => {
      await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
      user = await ctx.owner.user.findFirstOrThrow({ where: { email: signup.email } });
    });

    const access = (overrides: Record<string, unknown> = {}, expiresIn = 60) =>
      jwt.sign(
        { sub: user.id, cid: user.companyId, role: user.role, hpid: user.homeProjectId, sv: user.sessionVersion, did: user.activeDeviceId, typ: 'access', iss: 'raseed-api', aud: 'raseed', ...overrides },
        { secret: process.env.JWT_ACCESS_SECRET!, expiresIn },
      );
    const refresh = (overrides: Record<string, unknown> = {}, expiresIn = 60) =>
      jwt.sign(
        { sub: user.id, cid: user.companyId, sv: user.sessionVersion, did: user.activeDeviceId, typ: 'refresh', iss: 'raseed-api', aud: 'raseed', ...overrides },
        { secret: process.env.JWT_REFRESH_SECRET!, expiresIn },
      );
    const me = (token: string) => request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${token}`);
    const refreshWith = (cookie?: string, headers: Record<string, string> = {}) => {
      const req = request(app.getHttpServer()).post('/auth/refresh');
      if (cookie !== undefined) req.set('Cookie', cookie);
      for (const [k, v] of Object.entries(headers)) req.set(k, v);
      return req.send({});
    };
    const setCookieNames = (res: request.Response) =>
      ((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []).map((c) => c.split('=')[0]);

    describe('access tokens (verified strictly)', () => {
      it('a hand-signed access token right in every claim works (the control)', async () => {
        await me(access()).expect(200);
      });

      it('an expired access token is 401 UNAUTHENTICATED', async () => {
        expect((await me(access({}, -1)).expect(401)).body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.UNAUTHENTICATED });
      });

      it('alg none, or the right claims under another secret, is 401', async () => {
        const part = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
        const [, body] = access().split('.');
        await me(`${part({ alg: 'none', typ: 'JWT' })}.${body}.`).expect(401);
        const forged = jwt.sign(jwt.decode(access()) as object, { secret: 'x'.repeat(40) });
        await me(forged).expect(401);
      });

      it('the wrong audience or issuer, or a token with neither (issued before M14), is 401', async () => {
        await me(access({ aud: 'raseed-tenant-mfa' })).expect(401);
        await me(access({ iss: 'raseed-platform' })).expect(401);
        await me(access({ iss: undefined, aud: undefined, typ: undefined })).expect(401);
      });

      it('a typ other than access is 401', async () => {
        await me(access({ typ: 'refresh' })).expect(401);
      });

      it('login issues an access token carrying iss, aud and typ', async () => {
        const login = await request(app.getHttpServer())
          .post('/auth/login')
          .send({ identifier: signup.email, password: signup.password, deviceId: 'device-a' })
          .expect(200);
        expect(jwt.decode(login.body.accessToken)).toMatchObject({ iss: 'raseed-api', aud: 'raseed', typ: 'access' });
      });
    });

    describe('refresh tokens and the cookie names', () => {
      it('an expired refresh token is 401', async () => {
        await refreshWith(`${LEGACY_REFRESH_COOKIE}=${refresh()}`).expect(200);
        expect((await refreshWith(`${LEGACY_REFRESH_COOKIE}=${refresh({}, -1)}`).expect(401)).body).toEqual({
          requestId: expect.any(String),
          code: ERROR_CODES.UNAUTHENTICATED,
        });
      });

      it('a refresh token with the wrong audience or issuer is 401', async () => {
        await refreshWith(`${LEGACY_REFRESH_COOKIE}=${refresh({ aud: 'raseed-tenant-mfa' })}`).expect(401);
        await refreshWith(`${LEGACY_REFRESH_COOKIE}=${refresh({ iss: 'raseed-platform' })}`).expect(401);
      });

      it('a claim-less refresh token from before M14 (no iss, no aud) still refreshes, and the new one carries both', async () => {
        const old = refresh({ iss: undefined, aud: undefined });
        expect(jwt.decode(old)).not.toHaveProperty('iss');
        const res = await refreshWith(`${LEGACY_REFRESH_COOKIE}=${old}`).expect(200);
        const issued = ((res.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!).split('=')[1]!;
        expect(jwt.decode(issued)).toMatchObject({ iss: 'raseed-api', aud: 'raseed', typ: 'refresh' });
      });

      it('the legacy name raseed_rt refreshes, and so does __Host-raseed_refresh', async () => {
        await refreshWith(`${LEGACY_REFRESH_COOKIE}=${refresh()}`).expect(200);
        await refreshWith(`${REFRESH_COOKIE}=${refresh()}`).expect(200);
      });

      it('with both names present, the __Host- one is the one read', async () => {
        await refreshWith(`${LEGACY_REFRESH_COOKIE}=garbage; ${REFRESH_COOKIE}=${refresh()}`).expect(200);
        await refreshWith(`${LEGACY_REFRESH_COOKIE}=${refresh()}; ${REFRESH_COOKIE}=garbage`).expect(401);
      });

      it('under test (not Secure) a refresh sets raseed_rt only; production sets both (refresh-cookie.test.ts)', async () => {
        expect(setCookieNames(await refreshWith(`${REFRESH_COOKIE}=${refresh()}`).expect(200))).toEqual([LEGACY_REFRESH_COOKIE]);
      });

      it('logout clears both names, and the refresh then fails', async () => {
        const agent = request.agent(app.getHttpServer());
        const login = await agent
          .post('/auth/login')
          .send({ identifier: signup.email, password: signup.password, deviceId: 'device-a' })
          .expect(200);
        const out = await request(app.getHttpServer())
          .post('/auth/logout')
          .set('Authorization', `Bearer ${login.body.accessToken}`)
          .expect(204);
        const cleared = (out.headers['set-cookie'] as unknown as string[]).filter((c) => /Expires=Thu, 01 Jan 1970/.test(c));
        expect(cleared.map((c) => c.split('=')[0])).toEqual([REFRESH_COOKIE, LEGACY_REFRESH_COOKIE]);
        await agent.post('/auth/refresh').send({}).expect(401);
      });
    });

    describe('Sec-Fetch-Site and Origin on refresh and logout (Ruling M14-f)', () => {
      const cookie = () => `${LEGACY_REFRESH_COOKIE}=${refresh()}`;
      const rejected = { requestId: expect.any(String), code: ERROR_CODES.CSRF_REJECTED };

      it('Sec-Fetch-Site cross-site or same-site is 403 CSRF_REJECTED and sets no cookie', async () => {
        for (const site of ['cross-site', 'same-site']) {
          const res = await refreshWith(cookie(), { 'Sec-Fetch-Site': site }).expect(403);
          expect(res.body).toEqual(rejected);
          expect(res.headers['set-cookie']).toBeUndefined();
        }
      });

      it('is checked before the cookie: a cross-site refresh with no cookie is 403, not 401', async () => {
        expect((await refreshWith(undefined, { 'Sec-Fetch-Site': 'cross-site' }).expect(403)).body).toEqual(rejected);
      });

      it('Sec-Fetch-Site same-origin or none is 200, even with a foreign Origin (the header is decisive)', async () => {
        await refreshWith(cookie(), { 'Sec-Fetch-Site': 'same-origin', Origin: 'https://evil.example' }).expect(200);
        await refreshWith(cookie(), { 'Sec-Fetch-Site': 'none' }).expect(200);
      });

      it('without Sec-Fetch-Site, a foreign Origin is 403', async () => {
        expect((await refreshWith(cookie(), { Origin: 'https://evil.example' }).expect(403)).body).toEqual(rejected);
      });

      it('without Sec-Fetch-Site, the app own origin passes though it is not in CORS_ORIGINS', async () => {
        const own = 'http://raseed-own-origin.test:8080';
        expect(getEnv().CORS_ORIGINS).not.toContain(own);
        await refreshWith(cookie(), { Host: 'raseed-own-origin.test:8080', Origin: own }).expect(200);
      });

      it('without Sec-Fetch-Site, an Origin in CORS_ORIGINS passes', async () => {
        await refreshWith(cookie(), { Host: 'api.internal', Origin: getEnv().CORS_ORIGINS[0]! }).expect(200);
      });

      it('X-Forwarded-Host is ignored without trust proxy: it cannot make a foreign Origin the own one', async () => {
        await refreshWith(cookie(), { Host: 'api.internal', 'X-Forwarded-Host': 'evil.example', Origin: 'http://evil.example' }).expect(403);
      });

      it('neither header is 200 (curl, stale clients)', async () => {
        await refreshWith(cookie()).expect(200);
      });

      it('logout from another site is 403 and the session survives; same-origin logs out', async () => {
        const login = await request(app.getHttpServer())
          .post('/auth/login')
          .send({ identifier: signup.email, password: signup.password, deviceId: 'device-a' })
          .expect(200);
        const pair = (login.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
        const logout = (headers: Record<string, string>) => {
          const req = request(app.getHttpServer()).post('/auth/logout').set('Authorization', `Bearer ${login.body.accessToken}`);
          for (const [k, v] of Object.entries(headers)) req.set(k, v);
          return req;
        };
        expect((await logout({ 'Sec-Fetch-Site': 'cross-site' }).expect(403)).body).toEqual(rejected);
        expect((await logout({ Origin: 'https://evil.example' }).expect(403)).body).toEqual(rejected);
        await refreshWith(pair).expect(200);
        await logout({ 'Sec-Fetch-Site': 'same-origin' }).expect(204);
        await refreshWith(pair).expect(401);
      });
    });
  });
});
