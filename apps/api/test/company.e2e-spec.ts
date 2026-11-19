import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { DEFAULT_EXPIRY_ALERT_DAYS, DEFAULT_TIMEZONE, DEFAULT_TRANSFER_OVERDUE_DAYS, ERROR_CODES, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';

/** GET and PATCH /company (D-024): the company's name, timezone and day settings. */
describe('/company', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let founderToken: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const get = (t = founderToken) => http().get('/company').set('authorization', `Bearer ${t}`);
  const patch = (body: object, t = founderToken) => http().patch('/company').set('authorization', `Bearer ${t}`).send(body);

  async function tokenFor(role: RoleValue) {
    const projectId = (await ctx.owner.project.create({ data: { companyId, name: `Site ${role}` } })).id;
    const user = await ctx.owner.user.create({
      data: {
        companyId,
        homeProjectId: projectId,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return forgeAccess(founderToken, { sub: user.id, role, hpid: projectId, sv: 1, did: 'device-x' });
  }

  beforeEach(async () => {
    await resetDb(ctx);
    const email = 'founder@example.com';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Coastal Builders', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    companyId = signup.body.company.id;
    founderToken = (
      await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: 'device-founder' }).expect(200)
    ).body.accessToken;
  });

  it('returns the name, timezone and the three day settings, with their defaults', async () => {
    const res = await get().expect(200);
    expect(res.body).toEqual({
      name: 'Coastal Builders',
      timezone: DEFAULT_TIMEZONE,
      backdateLimitDays: 7,
      expiryAlertDays: DEFAULT_EXPIRY_ALERT_DAYS,
      transferOverdueDays: DEFAULT_TRANSFER_OVERDUE_DAYS,
    });
  });

  it('lets management change the timezone and settings, and audits the change', async () => {
    const res = await patch({ timezone: 'Asia/Dubai', expiryAlertDays: 14, transferOverdueDays: 5 }).expect(200);
    expect(res.body).toMatchObject({ timezone: 'Asia/Dubai', expiryAlertDays: 14, transferOverdueDays: 5, backdateLimitDays: 7 });
    expect((await get().expect(200)).body.timezone).toBe('Asia/Dubai');

    const audit = await ctx.owner.auditLog.findFirstOrThrow({ where: { companyId, action: 'COMPANY_UPDATED' } });
    expect(audit).toMatchObject({
      entity: 'Company',
      entityId: companyId,
      before: { timezone: DEFAULT_TIMEZONE, expiryAlertDays: DEFAULT_EXPIRY_ALERT_DAYS, transferOverdueDays: DEFAULT_TRANSFER_OVERDUE_DAYS },
      after: { timezone: 'Asia/Dubai', expiryAlertDays: 14, transferOverdueDays: 5 },
    });
  });

  it('carries the timezone on /me and on the session a login returns', async () => {
    await patch({ timezone: 'Asia/Riyadh' }).expect(200);
    const me = await http().get('/me').set('authorization', `Bearer ${founderToken}`).expect(200);
    expect(me.body.company.timezone).toBe('Asia/Riyadh');
    const login = await http()
      .post('/auth/login')
      .send({ identifier: 'founder@example.com', password: PASSWORD, deviceId: 'device-founder' })
      .expect(200);
    expect(login.body.company.timezone).toBe('Asia/Riyadh');
  });

  it('gives a storekeeper 200 on GET and 403 on PATCH', async () => {
    const sk = await tokenFor('STOREKEEPER');
    expect((await get(sk).expect(200)).body.timezone).toBe(DEFAULT_TIMEZONE);
    const res = await patch({ timezone: 'UTC' }, sk).expect(403);
    expect(res.body.code).toBe(ERROR_CODES.FORBIDDEN);
    expect((await get().expect(200)).body.timezone).toBe(DEFAULT_TIMEZONE);
  });

  it.each(['STORES_MANAGER', 'ACCOUNTANT'] as const)('refuses PATCH to a %s', async (role) => {
    await patch({ name: 'Renamed' }, await tokenFor(role)).expect(403);
  });

  it('refuses an unknown timezone with 422 INVALID_TIMEZONE and changes nothing', async () => {
    const res = await patch({ timezone: 'Mars/Base' }).expect(422);
    expect(res.body.code).toBe(ERROR_CODES.INVALID_TIMEZONE);
    expect((await get().expect(200)).body.timezone).toBe(DEFAULT_TIMEZONE);
  });

  it('refuses an out-of-range setting with VALIDATION_FAILED', async () => {
    const res = await patch({ expiryAlertDays: 0 }).expect(422);
    expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });
});
