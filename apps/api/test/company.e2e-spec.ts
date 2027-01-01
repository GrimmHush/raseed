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
      currency: 'KES',
      backdateLimitDays: 7,
      expiryAlertDays: DEFAULT_EXPIRY_ALERT_DAYS,
      transferOverdueDays: DEFAULT_TRANSFER_OVERDUE_DAYS,
      hiddenIssueFields: [],
      autoItemCodes: false,
      currencyLocked: false,
      version: 0,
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

  it('management turns automatic item codes on, audited (M37, D-235)', async () => {
    expect((await patch({ autoItemCodes: true }).expect(200)).body.autoItemCodes).toBe(true);
    const audit = await ctx.owner.auditLog.findFirstOrThrow({ where: { companyId, action: 'COMPANY_UPDATED' } });
    expect(audit).toMatchObject({ before: { autoItemCodes: false }, after: { autoItemCodes: true } });
  });

  it('a stores manager turns automatic item codes on and off, and changes nothing else (M37, D-235)', async () => {
    const manager = await tokenFor('STORES_MANAGER');
    const set = (body: object, t: string) => http().patch('/company/item-codes').set('authorization', `Bearer ${t}`).send(body);
    const before = (await get().expect(200)).body;
    await set({ autoItemCodes: true, name: 'Renamed' }, manager).expect(200);
    expect((await get().expect(200)).body).toEqual({ ...before, autoItemCodes: true, version: before.version + 1 });
    // An open settings form is out of date now, so its save cannot quietly turn the setting back.
    await patch({ autoItemCodes: false, version: before.version }).expect(409);
    await set({ autoItemCodes: false }, manager).expect(200);
    await set({}, manager).expect(422);
    await set({ autoItemCodes: true }, await tokenFor('STOREKEEPER')).expect(403);
  });

  describe('hiddenIssueFields (D-036)', () => {
    it('stores a deduplicated set, refuses unknown fields, and is management only', async () => {
      await patch({ hiddenIssueFields: ['supervisor', 'floor', 'floor'] }).expect(200);
      expect([...(await get().expect(200)).body.hiddenIssueFields].sort()).toEqual(['floor', 'supervisor']);
      const res = await patch({ hiddenIssueFields: ['colour'] }).expect(422);
      expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      await patch({ hiddenIssueFields: [] }).expect(200);
      expect((await get().expect(200)).body.hiddenIssueFields).toEqual([]);
      await patch({ hiddenIssueFields: ['floor'] }, await tokenFor('STORES_MANAGER')).expect(403);
    });

    it('audits the change as COMPANY_UPDATED', async () => {
      await patch({ hiddenIssueFields: ['block'] }).expect(200);
      await patch({ hiddenIssueFields: ['block'] }).expect(200); // unchanged: no second entry
      const rows = await ctx.owner.auditLog.findMany({ where: { companyId, action: 'COMPANY_UPDATED' } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ before: { hiddenIssueFields: [] }, after: { hiddenIssueFields: ['block'] } });
    });

    it('is presentation only: an issue still stores a hidden field the client sends', async () => {
      await patch({ hiddenIssueFields: ['floor'] }).expect(200);
      const sk = await tokenFor('STOREKEEPER');
      const hdr = { authorization: `Bearer ${sk}` };
      const sm = await tokenFor('STORES_MANAGER');
      const projectId = (await ctx.owner.user.findFirstOrThrow({ where: { companyId, role: 'STOREKEEPER' } })).homeProjectId;
      const categoryId = (await http().post('/catalog/categories').set('authorization', `Bearer ${sm}`).send({ nameEn: 'Cement' }).expect(201)).body.id;
      const itemId = (
        await http().post('/catalog/items').set('authorization', `Bearer ${sm}`).send({ code: 'CEM-01', nameEn: 'Cement', categoryId, unit: 'bag' }).expect(201)
      ).body.id;
      const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
      await http().post('/movements/receipt').set(hdr).send({ projectId, itemId, qty: '10', occurredAt: ago(10 * 3_600_000) }).expect(201);
      const issued = await http().post('/movements/issue').set(hdr).send({ projectId, itemId, qty: '1', floor: '3', occurredAt: ago(3_600_000) }).expect(201);
      const row = await ctx.owner.movement.findUniqueOrThrow({ where: { id: issued.body.id } });
      expect(row.floor).toBe('3');
    });
  });

  describe('currency (M8 R7)', () => {
    async function oneMovement() {
      const project = await ctx.owner.project.create({ data: { companyId, name: 'Site C' } });
      const category = await ctx.owner.category.create({ data: { companyId, nameEn: 'Cement' } });
      const item = await ctx.owner.item.create({ data: { companyId, code: 'CEM', nameEn: 'Cement', categoryId: category.id, unit: 'bag' } });
      const user = await ctx.owner.user.findFirstOrThrow({ where: { companyId } });
      await ctx.owner.movement.create({
        data: { companyId, projectId: project.id, itemId: item.id, type: 'RECEIPT', direction: 'IN', qty: '5', unitPrice: '1', occurredAt: new Date(), createdById: user.id },
      });
    }

    it('changes on a company with no movements; login, /me and the sync reference carry it; audited', async () => {
      const res = await patch({ currency: 'EGP' }).expect(200);
      expect(res.body.currency).toBe('EGP');
      expect((await get().expect(200)).body.currency).toBe('EGP');
      const login = await http().post('/auth/login').send({ identifier: 'founder@example.com', password: PASSWORD, deviceId: 'device-2' }).expect(200);
      expect(login.body.company.currency).toBe('EGP');
      const auth = { authorization: `Bearer ${login.body.accessToken}` };
      expect((await http().get('/me').set(auth).expect(200)).body.company.currency).toBe('EGP');
      expect((await http().get('/sync/reference').set(auth).expect(200)).body.company.currency).toBe('EGP');
      const audit = await ctx.owner.auditLog.findFirstOrThrow({ where: { companyId, action: 'COMPANY_UPDATED' } });
      expect(audit).toMatchObject({ before: { currency: 'KES' }, after: { currency: 'EGP' } });
    });

    it('signup returns KES for a new company', async () => {
      const res = await http().post('/auth/signup').send({ companyName: 'Other Co', name: 'Other Owner', email: 'o@example.com', password: PASSWORD, locale: 'en' }).expect(201);
      expect(res.body.company.currency).toBe('KES');
    });

    it('is refused 409 CURRENCY_LOCKED with the movement count once a movement exists, and stays unchanged', async () => {
      await oneMovement();
      const res = await patch({ currency: 'TRY' }).expect(409);
      expect(res.body).toMatchObject({ code: ERROR_CODES.CURRENCY_LOCKED, details: { movements: 1 } });
      expect((await get().expect(200)).body.currency).toBe('KES');
      // Other settings still save, and re-sending the current currency is not a change.
      await patch({ currency: 'KES', expiryAlertDays: 20 }).expect(200);
    });

    it('refuses a currency outside the set with 422', async () => {
      await patch({ currency: 'EUR' }).expect(422);
    });

    it('is MANAGEMENT only', async () => {
      await patch({ currency: 'EGP' }, await tokenFor('STORES_MANAGER')).expect(403);
      await patch({ currency: 'EGP' }, await tokenFor('STOREKEEPER')).expect(403);
      expect((await get().expect(200)).body.currency).toBe('KES');
    });

    it('the database CHECK refuses a currency outside the set', async () => {
      await expect(ctx.owner.$executeRaw`UPDATE companies SET currency = 'EUR' WHERE id = ${companyId}::uuid`).rejects.toThrow();
    });
  });

  describe('stale saves (O8, D-128)', () => {
    const stored = () => ctx.owner.company.findUniqueOrThrow({ where: { id: companyId } });

    it('two saves from the same version: 200 then 409 STALE_WRITE with the current row', async () => {
      const loaded = (await get().expect(200)).body;
      const first = await patch({ expiryAlertDays: 14, version: loaded.version }).expect(200);
      expect(first.body).toMatchObject({ expiryAlertDays: 14, version: loaded.version + 1 });

      // The second save changes another setting, so only the version condition can refuse it.
      const second = await patch({ transferOverdueDays: 9, version: loaded.version }).expect(409);
      expect(second.body).toMatchObject({
        code: ERROR_CODES.STALE_WRITE,
        details: {
          current: {
            name: 'Coastal Builders',
            expiryAlertDays: 14,
            transferOverdueDays: DEFAULT_TRANSFER_OVERDUE_DAYS,
            version: loaded.version + 1,
          },
        },
      });
      expect(await stored()).toMatchObject({ expiryAlertDays: 14, transferOverdueDays: DEFAULT_TRANSFER_OVERDUE_DAYS, version: 1 });
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'COMPANY_UPDATED' } })).toBe(1);

      await patch({ transferOverdueDays: 9, version: loaded.version + 1 }).expect(200);
      expect(await stored()).toMatchObject({ transferOverdueDays: 9, version: 2 });
    });

    it('a save without version still succeeds (old client) and bumps the version', async () => {
      const res = await patch({ name: 'Renamed Builders' }).expect(200);
      expect(res.body).toMatchObject({ name: 'Renamed Builders', version: 1 });
      await patch({ expiryAlertDays: 20 }).expect(200);
      expect(await stored()).toMatchObject({ name: 'Renamed Builders', expiryAlertDays: 20, version: 2 });
    });

    it('creating an invoice does not make a company settings save stale', async () => {
      const loaded = (await get().expect(200)).body;
      const numberBefore = (await stored()).nextInvoiceNumber;
      // A checkout creates an invoice, which takes the next invoice number from the company row.
      await http().post('/billing/checkout').set('authorization', `Bearer ${founderToken}`).send({ planId: 'BASIC', interval: 'MONTHLY' }).expect(201);
      const after = await stored();
      expect(after.nextInvoiceNumber).toBe(numberBefore + 1);
      expect(after.version).toBe(loaded.version);
      await patch({ expiryAlertDays: 21, version: loaded.version }).expect(200);
      expect(await stored()).toMatchObject({ expiryAlertDays: 21, version: loaded.version + 1 });
    });

    it('a stale currency change is refused and changes nothing', async () => {
      await patch({ name: 'Renamed Builders' }).expect(200);
      const res = await patch({ currency: 'EGP', version: 0 }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.STALE_WRITE);
      expect(await stored()).toMatchObject({ currency: 'KES', version: 1 });
    });
  });
});
