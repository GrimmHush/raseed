import request from 'supertest';
import { createHash } from 'node:crypto';
import { DAY_MS, EMAIL_VERIFICATION_LINK_HOURS, ERROR_CODES, Role, TRIAL_DAYS, UNVERIFIED_TRIAL_DAYS } from '@raseed/shared';
import { PasswordService } from '../src/auth/password.service';
import { EmailRegistry } from '../src/email/email.registry';
import { FakeEmailProvider } from '../src/email/fake.provider';
import { createTestApp, resetDb, type TestApp } from './helpers/app';

const PASSWORD = 'correct horse battery';
const DEVICE = 'device-verify';
const T0 = new Date('2027-03-01T09:00:00.000Z');
const LINK_MS = EMAIL_VERIFICATION_LINK_HOURS * 3_600_000;

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const tokenOf = (text: string): string => {
  const m = /\/verify-email\?token=([A-Za-z0-9_-]+)/.exec(text);
  if (!m) throw new Error(`no verification link in: ${text}`);
  return m[1]!;
};

/**
 * M11 Task 4 (audit gap 9, Rulings M11-a, M11-c, M11-d, M11-e): a self-serve signup starts with a 3-day trial;
 * verifying the signup email restores the 7-day one (creation + 7 days), re-resolving the status, while the
 * company has never paid. The suite runs with EMAIL_PROVIDER=fake (test/setup-env.ts).
 */
describe('email verification and the trial length (M11 Task 4)', () => {
  let ctx: TestApp;
  let fake: FakeEmailProvider;
  let companyId: string;
  let founderId: string;
  let founderToken: string;
  const founderEmail = 'founder@verify.test';

  const http = () => request(ctx.app.getHttpServer());
  const verify = (token: string) => http().post('/auth/verify-email').send({ token });
  const resend = (token = founderToken) => http().post('/me/verification-email').set('Authorization', `Bearer ${token}`).send({});
  const me = (token = founderToken) => http().get('/me').set('Authorization', `Bearer ${token}`).expect(200);
  const sub = () => ctx.owner.subscription.findFirstOrThrow({ where: { companyId } });
  const audits = (action: string) => ctx.owner.auditLog.findMany({ where: { companyId, action }, orderBy: { at: 'asc' } });
  const lastToken = () => tokenOf(fake.sent[fake.sent.length - 1]!.text);

  beforeAll(async () => {
    ctx = await createTestApp();
    const provider = ctx.app.get(EmailRegistry).provider();
    if (!(provider instanceof FakeEmailProvider)) throw new Error('the suite expects EMAIL_PROVIDER=fake');
    fake = provider;
  });
  afterAll(() => ctx.close());

  let signupBody: { user: Record<string, unknown>; company: { id: string }; accessToken: string };

  beforeEach(async () => {
    await resetDb(ctx);
    fake.sent.length = 0;
    ctx.clock.set(T0);
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Verify Co', name: 'Founder', email: founderEmail, password: PASSWORD, locale: 'en' })
      .expect(201);
    signupBody = signup.body;
    companyId = signup.body.company.id;
    founderId = signup.body.user.id;
    founderToken = signup.body.accessToken;
  });

  describe('signup', () => {
    it('starts a 3-day trial, answers emailVerified: false, and sends one verification email bound to the address', async () => {
      const s = await sub();
      expect(s.status).toBe('TRIALING');
      expect(s.trialEndsAt!.toISOString()).toBe(new Date(T0.getTime() + UNVERIFIED_TRIAL_DAYS * DAY_MS).toISOString());
      expect(UNVERIFIED_TRIAL_DAYS).toBe(3);
      // The company's creation is the clock's, so "creation + 7 days" is exact (D-048).
      expect((await ctx.owner.company.findUniqueOrThrow({ where: { id: companyId } })).createdAt.toISOString()).toBe(T0.toISOString());

      expect(signupBody.user.emailVerified).toBe(false);
      const body = (await me()).body;
      expect(body.emailVerified).toBe(false);
      expect(body.company.subscription).toMatchObject({ status: 'TRIALING', daysLeft: UNVERIFIED_TRIAL_DAYS });

      expect(fake.sent).toHaveLength(1);
      const [mail] = fake.sent;
      expect(mail!.to).toBe(founderEmail);
      expect(mail!.subject).not.toMatch(/[؀-ۿ]/);
      expect(mail!.html).toMatch(/\/verify-email\?token=/);
      expect(mail!.text).toContain(`${EMAIL_VERIFICATION_LINK_HOURS} hours`);
      const token = tokenOf(mail!.text);
      expect(Buffer.from(token, 'base64url')).toHaveLength(32);

      const rows = await ctx.owner.emailVerificationToken.findMany({ where: { userId: founderId } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ companyId, email: founderEmail, tokenHash: sha256(token), usedAt: null });
      expect(rows[0]!.expiresAt.getTime() - rows[0]!.createdAt.getTime()).toBe(LINK_MS);
      // The audit trail never carries the token or the address.
      const trail = JSON.stringify(await ctx.owner.auditLog.findMany({ where: { companyId } }));
      expect(trail).not.toContain(token);
      expect(trail).not.toContain(founderEmail);
    });

    it('an Arabic signup gets the Arabic email', async () => {
      await resetDb(ctx);
      fake.sent.length = 0;
      await http()
        .post('/auth/signup')
        .send({ companyName: 'Verify Ar', name: 'Founder', email: 'ar@verify.test', password: PASSWORD, locale: 'ar' })
        .expect(201);
      expect(fake.sent).toHaveLength(1);
      expect(fake.sent[0]!.subject).toMatch(/[؀-ۿ]/);
      expect(fake.sent[0]!.html).toContain('dir="rtl"');
    });

    it('a phone-only signup is refused (D-094): 422 on the email field, nothing written, nothing sent', async () => {
      await resetDb(ctx);
      fake.sent.length = 0;
      const res = await http()
        .post('/auth/signup')
        .send({ companyName: 'Phone Co', name: 'Founder', phone: '+254712345678', password: PASSWORD, locale: 'en' })
        .expect(422);
      expect(res.body.details.fields).toEqual([{ path: 'email', code: 'invalid_type' }]);
      expect(await ctx.owner.company.count()).toBe(0);
      expect(fake.sent).toHaveLength(0);
    });

    it('an owner whose email was removed after signup (a pre-change phone-only owner): a resend is 409 EMAIL_NOT_SET', async () => {
      await resetDb(ctx);
      fake.sent.length = 0;
      ctx.clock.set(T0);
      const signup = await http()
        .post('/auth/signup')
        .send({ companyName: 'Phone Co', name: 'Founder', email: 'phone-co@verify.test', phone: '+254712345678', password: PASSWORD, locale: 'en' })
        .expect(201);
      companyId = signup.body.company.id;
      // Models an owner who signed up phone-only before D-094: signup can no longer create one, so null the email.
      await ctx.owner.user.update({ where: { id: signup.body.user.id }, data: { email: null } });
      fake.sent.length = 0;
      expect(signup.body.user.emailVerified).toBe(false);
      expect((await sub()).trialEndsAt!.toISOString()).toBe(new Date(T0.getTime() + UNVERIFIED_TRIAL_DAYS * DAY_MS).toISOString());
      const res = await resend(signup.body.accessToken).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.EMAIL_NOT_SET);
      expect(fake.sent).toHaveLength(0);
    });
  });

  describe('POST /auth/verify-email', () => {
    it('on day 2: 200 { verified: true, trialRestored: true }, the trial ends at creation + 7 days, TRIALING; audited by ids only', async () => {
      const token = lastToken();
      // Day 2, inside the signup link's 48 hours.
      const DAY_2 = T0.getTime() + 1.5 * DAY_MS;
      ctx.clock.set(new Date(DAY_2));
      const res = await verify(token).expect(200);
      expect(res.body).toEqual({ verified: true, trialRestored: true });
      // Never a session.
      expect(res.headers['set-cookie']).toBeUndefined();

      const s = await sub();
      expect(s.trialEndsAt!.toISOString()).toBe(new Date(T0.getTime() + TRIAL_DAYS * DAY_MS).toISOString());
      expect(s.status).toBe('TRIALING');
      const user = await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } });
      expect(user.emailVerifiedAt?.toISOString()).toBe(new Date(DAY_2).toISOString());
      expect((await ctx.owner.emailVerificationToken.findFirstOrThrow({ where: { tokenHash: sha256(token) } })).usedAt).not.toBeNull();

      const verified = await audits('EMAIL_VERIFIED');
      expect(verified).toHaveLength(1);
      expect(verified[0]).toMatchObject({ entity: 'User', entityId: founderId });
      expect(JSON.stringify(verified)).not.toContain(founderEmail);
      // The status did not change, so there is no status audit.
      expect(await audits('SUBSCRIPTION_STATUS_CHANGED')).toHaveLength(0);

      const body = (await me()).body;
      expect(body.emailVerified).toBe(true);
      expect(body.company.subscription).toMatchObject({ status: 'TRIALING', daysLeft: TRIAL_DAYS - 1 });
    });

    it('on day 5, after the lapse on day 3 was written: TRIALING again, written through and audited with source email-verified', async () => {
      const signupToken = lastToken();
      ctx.clock.set(new Date(T0.getTime() + UNVERIFIED_TRIAL_DAYS * DAY_MS + 1));
      expect((await me()).body.company.subscription.status).toBe('READ_ONLY');
      expect((await sub()).status).toBe('READ_ONLY');

      // Day 5: the signup link is past its 48 hours, so the banner's resend sends a fresh one.
      ctx.clock.set(new Date(T0.getTime() + 5 * DAY_MS));
      await verify(signupToken).expect(400);
      await resend().expect(202);
      expect((await verify(lastToken()).expect(200)).body).toEqual({ verified: true, trialRestored: true });
      const s = await sub();
      expect(s.status).toBe('TRIALING');
      expect(s.trialEndsAt!.toISOString()).toBe(new Date(T0.getTime() + TRIAL_DAYS * DAY_MS).toISOString());

      const changes = await audits('SUBSCRIPTION_STATUS_CHANGED');
      expect(changes).toHaveLength(2);
      expect(changes[0]!.after).toMatchObject({ status: 'READ_ONLY', source: 'clock' });
      expect(changes[1]).toMatchObject({ entity: 'Subscription', entityId: s.id, actorId: null });
      expect(changes[1]!.before).toMatchObject({ status: 'READ_ONLY' });
      expect(changes[1]!.after).toMatchObject({ status: 'TRIALING', source: 'email-verified' });

      const body = (await me()).body;
      expect(body.company.subscription).toMatchObject({ status: 'TRIALING', writable: true, daysLeft: 2 });
      await http().get('/dashboard').set('Authorization', `Bearer ${founderToken}`).expect(200);
    });

    it('on day 8: verified, but the company stays READ_ONLY; the unwritten lapse is audited as the clock\'s', async () => {
      ctx.clock.set(new Date(T0.getTime() + 8 * DAY_MS));
      // Nothing has written the day-3 lapse yet: the stored status is still TRIALING (resend reads no subscription).
      await resend().expect(202);
      expect((await sub()).status).toBe('TRIALING');
      // Verified, but the restored end (creation + 7 days) is already past: the page must not say "restored".
      expect((await verify(lastToken()).expect(200)).body).toEqual({ verified: true, trialRestored: false });
      expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } })).emailVerifiedAt).not.toBeNull();
      const s = await sub();
      expect(s.status).toBe('READ_ONLY');
      expect(s.trialEndsAt!.toISOString()).toBe(new Date(T0.getTime() + TRIAL_DAYS * DAY_MS).toISOString());
      const changes = await audits('SUBSCRIPTION_STATUS_CHANGED');
      expect(changes).toHaveLength(1);
      expect(changes[0]!.before).toMatchObject({ status: 'TRIALING' });
      expect(changes[0]!.after).toMatchObject({ status: 'READ_ONLY', source: 'clock' });
      expect((await me()).body.company.subscription).toMatchObject({ status: 'READ_ONLY', writable: false });
      // /me finds the row already right: no second status audit.
      expect(await audits('SUBSCRIPTION_STATUS_CHANGED')).toHaveLength(1);
    });

    it('never shortens a trial that already ends after creation + 7 days', async () => {
      const later = new Date(T0.getTime() + 10 * DAY_MS);
      await ctx.owner.subscription.update({ where: { companyId }, data: { trialEndsAt: later } });
      ctx.clock.set(new Date(T0.getTime() + DAY_MS));
      await verify(lastToken()).expect(200);
      const s = await sub();
      expect(s.trialEndsAt!.toISOString()).toBe(later.toISOString());
      expect(s.status).toBe('TRIALING');
    });

    it.each([
      ['GRACE', {}],
      ['CANCELLED', { cancelledAt: T0 }],
    ] as const)('a %s company that never paid: verified, the subscription untouched (only TRIALING and READ_ONLY restore)', async (status, extra) => {
      await ctx.owner.subscription.update({ where: { companyId }, data: { status, ...extra } });
      const before = await sub();
      ctx.clock.set(new Date(T0.getTime() + DAY_MS));
      await verify(lastToken()).expect(200);
      expect(await sub()).toEqual(before);
      expect(await audits('SUBSCRIPTION_STATUS_CHANGED')).toHaveLength(0);
      expect(await audits('EMAIL_VERIFIED')).toHaveLength(1);
    });

    it('a lapse written concurrently with the verification still ends TRIALING (the restore re-reads and retries)', async () => {
      // Day 3 + 1 ms: the trial has just lapsed but nothing has written it. The signup link is past 48 h: resend.
      ctx.clock.set(new Date(T0.getTime() + UNVERIFIED_TRIAL_DAYS * DAY_MS + 1));
      await resend().expect(202);
      const token = lastToken();
      expect((await sub()).status).toBe('TRIALING');

      // Another request writes the lapse while the verification is between its read and its write: the admin
      // connection holds the subscription row with the READ_ONLY write uncommitted until the verify waits on it.
      let release!: () => void;
      let held!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const holding = new Promise<void>((r) => (held = r));
      const holder = ctx.owner.$transaction(
        async (tx) => {
          await tx.$executeRaw`UPDATE subscriptions SET status = 'READ_ONLY' WHERE "companyId" = ${companyId}::uuid`;
          held();
          await gate;
        },
        { timeout: 30_000 },
      );
      await holding;
      const pending = verify(token).then((r) => r);
      const start = Date.now();
      for (;;) {
        const rows = await ctx.owner.$queryRaw<{ n: bigint }[]>`
          SELECT count(*) AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query NOT LIKE '%pg_stat_activity%'`;
        if ((rows[0]?.n ?? 0n) >= 1n) break;
        if (Date.now() - start > 5_000) throw new Error('the verification never waited on the subscription row');
        await new Promise((r) => setTimeout(r, 20));
      }
      release();
      await holder;
      expect((await pending).status).toBe(200);

      const s = await sub();
      expect(s.status).toBe('TRIALING');
      expect(s.trialEndsAt!.toISOString()).toBe(new Date(T0.getTime() + TRIAL_DAYS * DAY_MS).toISOString());
      const changes = await audits('SUBSCRIPTION_STATUS_CHANGED');
      expect(changes).toHaveLength(1);
      expect(changes[0]!.before).toMatchObject({ status: 'READ_ONLY' });
      expect(changes[0]!.after).toMatchObject({ status: 'TRIALING', source: 'email-verified' });
    });

    it('after a payment: verified, and the subscription is untouched', async () => {
      const token = lastToken();
      const periodEndsAt = new Date(T0.getTime() + 30 * DAY_MS);
      await ctx.owner.subscription.update({ where: { companyId }, data: { status: 'ACTIVE', periodEndsAt } });
      const before = await sub();
      ctx.clock.set(new Date(T0.getTime() + DAY_MS));
      expect((await verify(token).expect(200)).body).toEqual({ verified: true, trialRestored: false });
      const after = await sub();
      expect(after).toEqual(before);
      expect(await audits('SUBSCRIPTION_STATUS_CHANGED')).toHaveLength(0);
      expect(await audits('EMAIL_VERIFIED')).toHaveLength(1);
    });

    it('a MANAGEMENT user created after the signup is not the signup owner: verified, the trial untouched', async () => {
      const passwords = ctx.app.get(PasswordService);
      const other = await ctx.owner.user.create({
        data: {
          companyId,
          role: Role.MANAGEMENT,
          name: 'Second manager',
          email: 'second@verify.test',
          passwordHash: await passwords.hash(PASSWORD),
          createdAt: new Date(T0.getTime() + 60_000),
        },
      });
      const login = await http().post('/auth/login').send({ identifier: 'second@verify.test', password: PASSWORD, deviceId: DEVICE }).expect(200);
      expect(login.body.user.emailVerified).toBe(false);
      // Ruling R4: only the signup owner may ask for a link. A link for this user (written directly) still verifies.
      const token = 'S'.repeat(43);
      await ctx.owner.emailVerificationToken.create({
        data: { companyId, userId: other.id, tokenHash: sha256(token), email: 'second@verify.test', createdAt: T0, expiresAt: new Date(T0.getTime() + LINK_MS) },
      });
      const before = await sub();
      ctx.clock.set(new Date(T0.getTime() + DAY_MS));
      expect((await verify(token).expect(200)).body).toEqual({ verified: true, trialRestored: false });
      expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: other.id } })).emailVerifiedAt).not.toBeNull();
      expect(await sub()).toEqual(before);
    });

    it('refuses an unknown, reused, expired, re-addressed or deactivated-user token with one identical 400', async () => {
      const bodies: unknown[] = [];
      const refuse = async (token: string) => {
        const res = await verify(token).expect(400);
        expect(res.body.code).toBe(ERROR_CODES.VERIFICATION_TOKEN_INVALID);
        bodies.push({ ...res.body, requestId: undefined });
      };
      const signupToken = lastToken();

      // Unknown.
      await refuse('A'.repeat(43));

      // Expired: at exactly 48 hours the link is dead.
      ctx.clock.set(new Date(T0.getTime() + LINK_MS));
      await refuse(signupToken);
      ctx.clock.set(T0);

      // Re-addressed: the user's email changed since the link was sent (Ruling M11-e).
      await ctx.owner.user.update({ where: { id: founderId }, data: { email: 'moved@verify.test' } });
      await refuse(signupToken);
      await ctx.owner.user.update({ where: { id: founderId }, data: { email: founderEmail } });

      // Deactivated user.
      await ctx.owner.user.update({ where: { id: founderId }, data: { active: false } });
      await refuse(signupToken);
      await ctx.owner.user.update({ where: { id: founderId }, data: { active: true } });

      // Nothing above spent it or verified anyone.
      expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } })).emailVerifiedAt).toBeNull();
      await verify(signupToken).expect(200);

      // Reused.
      await refuse(signupToken);

      expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
      expect(await audits('EMAIL_VERIFIED')).toHaveLength(1);
    });

    it('an already-verified user: a valid unspent link answers 200, spends the link, and changes nothing else', async () => {
      const token = lastToken();
      const verifiedAt = new Date(T0.getTime() - DAY_MS);
      await ctx.owner.user.update({ where: { id: founderId }, data: { emailVerifiedAt: verifiedAt } });
      const before = await sub();
      ctx.clock.set(new Date(T0.getTime() + DAY_MS));
      expect((await verify(token).expect(200)).body).toEqual({ verified: true, trialRestored: false });
      expect(await sub()).toEqual(before);
      expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: founderId } })).emailVerifiedAt?.toISOString()).toBe(verifiedAt.toISOString());
      expect(await audits('EMAIL_VERIFIED')).toHaveLength(0);
      expect(await audits('SUBSCRIPTION_STATUS_CHANGED')).toHaveLength(0);
      // Spent: the same link is now refused.
      await verify(token).expect(400);
    });

    it('a malformed body is refused by validation (422), not looked up', async () => {
      const res = await http().post('/auth/verify-email').send({ token: 'short' }).expect(422);
      expect(res.body.code).not.toBe(ERROR_CODES.VERIFICATION_TOKEN_INVALID);
    });
  });

  describe('POST /me/verification-email (resend)', () => {
    it('202 {}: replaces every unspent link (the old one is refused) and the new one verifies', async () => {
      const first = lastToken();
      const res = await resend().expect(202);
      expect(res.body).toEqual({});
      expect(fake.sent).toHaveLength(2);
      const second = lastToken();
      expect(second).not.toBe(first);
      expect(await ctx.owner.emailVerificationToken.count({ where: { userId: founderId, usedAt: null } })).toBe(1);
      await verify(first).expect(400);
      await verify(second).expect(200);
    });

    it('409 ALREADY_VERIFIED once verified; nothing is sent', async () => {
      await verify(lastToken()).expect(200);
      fake.sent.length = 0;
      const res = await resend().expect(409);
      expect(res.body.code).toBe(ERROR_CODES.ALREADY_VERIFIED);
      expect(fake.sent).toHaveLength(0);
    });

    it('3 an hour per user: the 4th is 429 RATE_LIMITED and sends nothing', async () => {
      for (let i = 0; i < 3; i++) await resend().expect(202);
      const res = await resend().expect(429);
      expect(res.body.code).toBe(ERROR_CODES.RATE_LIMITED);
      expect(fake.sent).toHaveLength(1 + 3);
    });

    it('works while the company is READ_ONLY (the way back to the 7-day trial)', async () => {
      ctx.clock.set(new Date(T0.getTime() + 4 * DAY_MS));
      expect((await me()).body.company.subscription.status).toBe('READ_ONLY');
      await resend().expect(202);
      await verify(lastToken()).expect(200);
      expect((await sub()).status).toBe('TRIALING');
    });
  });

  describe('resend is the signup owner\'s alone (Ruling R4)', () => {
    it('any other user, whatever the role, is refused 403 FORBIDDEN and nothing is sent', async () => {
      const passwords = ctx.app.get(PasswordService);
      for (const [i, role] of [Role.MANAGEMENT, Role.STORES_MANAGER, Role.ACCOUNTANT].entries()) {
        await ctx.owner.user.create({
          data: { companyId, role, name: `Other ${i}`, email: `other${i}@verify.test`, passwordHash: await passwords.hash(PASSWORD), createdAt: new Date(T0.getTime() + (i + 1) * 60_000) },
        });
        const login = await http().post('/auth/login').send({ identifier: `other${i}@verify.test`, password: PASSWORD, deviceId: DEVICE }).expect(200);
        fake.sent.length = 0;
        const res = await resend(login.body.accessToken).expect(403);
        expect(res.body.code).toBe(ERROR_CODES.FORBIDDEN);
        expect(fake.sent).toHaveLength(0);
      }
      expect(await ctx.owner.emailVerificationToken.count({ where: { userId: { not: founderId } } })).toBe(0);
    });
  });

  describe('GET /me trialVerification (Ruling R3)', () => {
    const tv = async (token = founderToken) => (await me(token)).body.trialVerification;

    it("'available' for the unverified signup owner with an email, while creation + 7 days is ahead, READ_ONLY included", async () => {
      expect(await tv()).toBe('available');
      ctx.clock.set(new Date(T0.getTime() + 5 * DAY_MS));
      expect((await me()).body.company.subscription.status).toBe('READ_ONLY');
      expect(await tv()).toBe('available');
    });

    it('null once creation + 7 days has passed, once verified, and once the company has paid', async () => {
      ctx.clock.set(new Date(T0.getTime() + TRIAL_DAYS * DAY_MS));
      expect(await tv()).toBeNull();
      ctx.clock.set(new Date(T0.getTime() + DAY_MS));
      await verify(lastToken()).expect(200);
      expect(await tv()).toBeNull();
      await ctx.owner.user.update({ where: { id: founderId }, data: { emailVerifiedAt: null } });
      expect(await tv()).toBe('available');
      await ctx.owner.subscription.update({ where: { companyId }, data: { status: 'ACTIVE', periodEndsAt: new Date(T0.getTime() + 30 * DAY_MS) } });
      expect(await tv()).toBeNull();
    });

    it('null for any user but the signup owner', async () => {
      const passwords = ctx.app.get(PasswordService);
      await ctx.owner.user.create({
        data: { companyId, role: Role.MANAGEMENT, name: 'Later', email: 'later@verify.test', passwordHash: await passwords.hash(PASSWORD), createdAt: new Date(T0.getTime() + 60_000) },
      });
      const login = await http().post('/auth/login').send({ identifier: 'later@verify.test', password: PASSWORD, deviceId: DEVICE }).expect(200);
      expect((await me(login.body.accessToken)).body).toMatchObject({ emailVerified: false, trialVerification: null });
    });

    it("'phone-only' for a signup owner without an email, until the company pays; past the 7 days too", async () => {
      await resetDb(ctx);
      ctx.clock.set(T0);
      const signup = await http()
        .post('/auth/signup')
        .send({ companyName: 'Phone Co', name: 'Founder', email: 'phone-co2@verify.test', phone: '+254712345679', password: PASSWORD, locale: 'en' })
        .expect(201);
      companyId = signup.body.company.id;
      // Models an owner who signed up phone-only before D-094 (signup can no longer create one): null the email.
      await ctx.owner.user.update({ where: { id: signup.body.user.id }, data: { email: null } });
      expect(await tv(signup.body.accessToken)).toBe('phone-only');
      ctx.clock.set(new Date(T0.getTime() + 8 * DAY_MS));
      expect(await tv(signup.body.accessToken)).toBe('phone-only');
      await ctx.owner.subscription.update({ where: { companyId }, data: { status: 'ACTIVE', periodEndsAt: new Date(T0.getTime() + 30 * DAY_MS) } });
      expect(await tv(signup.body.accessToken)).toBeNull();
    });
  });

  /** M26 (T7): the welcome email goes to the signup owner verifying the address the company signed up with. */
  describe('the welcome email', () => {
    const welcomes = () => fake.sent.filter((m) => /getting-started/.test(m.text));
    /** A link for `address`, written directly (as the M11 manager-created-user case does), for the user `userId`. */
    const linkFor = async (userId: string, address: string): Promise<string> => {
      const token = `W${userId.replace(/-/g, '')}`.padEnd(43, 'x');
      await ctx.owner.emailVerificationToken.create({
        data: { companyId, userId, tokenHash: sha256(token), email: address, createdAt: T0, expiresAt: new Date(T0.getTime() + LINK_MS) },
      });
      return token;
    };

    it("verifying the signup owner's email sends one welcome email in the owner's language", async () => {
      await verify(lastToken()).expect(200);
      expect(fake.sent).toHaveLength(2);
      const [mail] = welcomes();
      expect(mail!.to).toBe(founderEmail);
      expect(mail!.subject).toBe('Welcome to Raseed Stock: your first steps');
      expect(mail!.text).toMatch(/\/help\/getting-started/);

      await resetDb(ctx);
      fake.sent.length = 0;
      await http().post('/auth/signup').send({ companyName: 'Verify Ar', name: 'Founder', email: 'ar2@verify.test', password: PASSWORD, locale: 'ar' }).expect(201);
      await verify(lastToken()).expect(200);
      const [ar] = welcomes();
      expect(ar!.subject).toMatch(/[؀-ۿ]/);
      expect(ar!.html).toContain('dir="rtl"');
    });

    it('opening the same link again sends no second one', async () => {
      const token = lastToken();
      await verify(token).expect(200);
      await verify(token).expect(400);
      expect(welcomes()).toHaveLength(1);
    });

    it('a second valid link of the already-verified owner answers 200 and sends no second welcome', async () => {
      await verify(lastToken()).expect(200);
      expect(welcomes()).toHaveLength(1);
      // Reaches the `emailVerifiedAt !== null` early return: without it this would verify again and send a second one.
      await verify(await linkFor(founderId, founderEmail)).expect(200);
      expect(welcomes()).toHaveLength(1);
    });

    it('verifying an address a manager changed sends none', async () => {
      await verify(lastToken()).expect(200);
      fake.sent.length = 0;
      // Bypasses the service on purpose (the fixture's own write, no mail): the state a manager's change leaves is
      // emailVerifiedAt null (UsersService) and an address that is not the one the company signed up with.
      await ctx.owner.user.update({ where: { id: founderId }, data: { email: 'moved@verify.test', emailVerifiedAt: null } });
      await verify(await linkFor(founderId, 'moved@verify.test')).expect(200);
      expect(fake.sent).toHaveLength(0);
    });

    it('the signup owner verifying a different address than the one signed up with sends none', async () => {
      // Direct write on purpose: no mail from the service, and the link below is written to match this address.
      await ctx.owner.user.update({ where: { id: founderId }, data: { email: 'other-address@verify.test' } });
      fake.sent.length = 0;
      await verify(await linkFor(founderId, 'other-address@verify.test')).expect(200);
      expect(fake.sent).toHaveLength(0);
    });

    it('a user who is not the signup owner verifying sends none, even with the owner\'s identity key', async () => {
      // Created directly (as the M11 case above does): users.email is unique only literally, so `founder+two@` can
      // exist. Its emailIdentityKey equals the company's signupEmailKey, so only the owner-id conjunct stops the send.
      const other = await ctx.owner.user.create({
        data: {
          companyId,
          role: Role.MANAGEMENT,
          name: 'Second manager',
          email: 'founder+two@verify.test',
          passwordHash: await ctx.app.get(PasswordService).hash(PASSWORD),
          createdAt: new Date(T0.getTime() + 60_000),
        },
      });
      fake.sent.length = 0;
      await verify(await linkFor(other.id, 'founder+two@verify.test')).expect(200);
      expect(fake.sent).toHaveLength(0);
    });
  });

  describe('a user the M11 migration marked verified (Ruling M11-d)', () => {
    it('logs in and reads /dashboard as before, and /me says emailVerified: true', async () => {
      await ctx.owner.user.update({ where: { id: founderId }, data: { emailVerifiedAt: new Date() } });
      const login = await http().post('/auth/login').send({ identifier: founderEmail, password: PASSWORD, deviceId: DEVICE }).expect(200);
      expect(login.body.user.emailVerified).toBe(true);
      await http().get('/dashboard').set('Authorization', `Bearer ${login.body.accessToken}`).expect(200);
      expect((await me(login.body.accessToken)).body.emailVerified).toBe(true);
      const res = await resend(login.body.accessToken).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.ALREADY_VERIFIED);
    });
  });
});
