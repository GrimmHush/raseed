import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ACTIVATION, addDays, apiErrorSchema, dayInZone, dec, zonedDayBounds, type DashboardSetup, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

interface Mover {
  itemId: string;
  code: string;
  nameEn: string | null;
  nameAr: string | null;
  unit: string;
  issuedQty: string;
}
interface Dashboard {
  totalStockValue: string;
  valueByProject: { projectId: string; name: string; value: string }[];
  topMovers: Mover[];
  bottomMovers: Mover[];
  openAlertsCount: number;
  inTransitValue: string;
  provisional: boolean;
  setup: DashboardSetup;
  moversFrom?: string;
  moversTo?: string;
}

/** GET /dashboard (D-034, HANDOVER 8.3). */
describe('dashboard', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectA: string;
  let projectB: string;
  let founder: { id: string; token: string };
  let sm: { id: string; token: string };
  let sk: { id: string; token: string };
  let acc: { id: string; token: string };
  let cat: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t: string) => http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const get = (path: string, t: string) => http().get(path).set('authorization', `Bearer ${t}`);
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const dash = async (t = sm.token): Promise<Dashboard> => (await get('/dashboard', t).expect(200)).body as Dashboard;

  async function newUser(role: RoleValue, homeProjectId: string | null) {
    const user = await ctx.owner.user.create({
      data: {
        companyId,
        homeProjectId,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
        passwordHash: 'not-a-real-hash',
        locale: 'en',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return {
      id: user.id,
      token: forgeAccess(founder.token, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: 'device-x' }),
    };
  }

  const newItem = async (code: string, nameEn: string, nameAr: string) =>
    (await post('/catalog/items', { code, nameEn, nameAr, unit: 'pcs', categoryId: cat }, sm.token).expect(201)).body.id as string;
  const receipt = (projectId: string, itemId: string, qty: string, unitPrice: string | undefined, occurredAt = ago(40 * DAY)) =>
    post('/movements/receipt', { projectId, itemId, qty, ...(unitPrice ? { unitPrice } : {}), occurredAt }, sm.token).expect(201);
  const issue = (projectId: string, itemId: string, qty: string, occurredAt = ago(2 * HOUR)) =>
    post('/movements/issue', { projectId, itemId, qty, occurredAt }, sm.token).expect(201);

  beforeEach(async () => {
    await resetDb(ctx);
    const email = 'founder@example.com';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Company', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    companyId = signup.body.company.id;
    const login = await http()
      .post('/auth/login')
      .send({ identifier: email, password: PASSWORD, deviceId: 'device-founder' })
      .expect(200);
    founder = { id: signup.body.user.id, token: login.body.accessToken };
    projectA = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;
    projectB = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
    sm = await newUser('STORES_MANAGER', projectA);
    sk = await newUser('STOREKEEPER', projectA);
    acc = await newUser('ACCOUNTANT', projectA);
    cat = (await post('/catalog/categories', { nameEn: 'General', nameAr: 'عام' }, sm.token).expect(201)).body.id;
  });

  it('is for MANAGEMENT and STORES_MANAGER only', async () => {
    await get('/dashboard', sk.token).expect(403);
    await get('/dashboard', acc.token).expect(403);
    await get('/dashboard', sm.token).expect(200);
    await get('/dashboard', founder.token).expect(200);
    await http().get('/dashboard').expect(401);
  });

  it('totals equal the stock on hand totals, per project and overall', async () => {
    const a = await newItem('A-1', 'Alpha', 'ألفا');
    const b = await newItem('B-1', 'Beta', 'بيتا');
    await receipt(projectA, a, '100', '10');
    await receipt(projectA, b, '10', '3.333');
    await receipt(projectB, a, '20', '16');
    await issue(projectA, a, '60');

    const d = await dash();
    const soh = async (projectId?: string) =>
      (await get(`/reports/STOCK_ON_HAND${projectId ? `?projectId=${projectId}` : ''}`, sm.token).expect(200)).body.totals.value as string;
    expect(d.totalStockValue).toBe(await soh());
    const byProject = new Map(d.valueByProject.map((p) => [p.projectId, p]));
    expect(byProject.get(projectA)).toMatchObject({ name: 'Site A', value: await soh(projectA) });
    expect(byProject.get(projectB)).toMatchObject({ name: 'Site B', value: await soh(projectB) });
    expect(d.provisional).toBe(false);
  });

  it('ranks top and bottom movers over the last 30 company days, with both names', async () => {
    const items: string[] = [];
    for (let i = 1; i <= 12; i += 1) items.push(await newItem(`I-${String(i).padStart(2, '0')}`, `Item ${i}`, `صنف ${i}`));
    for (const id of items) await receipt(projectA, id, '1000', '1');
    // Item i is issued i units in the window; item 1 also has an old issue that must not count.
    for (let i = 0; i < 12; i += 1) await issue(projectA, items[i]!, String(i + 1));
    await issue(projectA, items[0]!, '500', ago(35 * DAY));
    // Stocked but never issued, and an item without stock at all (not a bottom mover).
    const idle = await newItem('IDLE', 'Idle', 'راكد');
    await receipt(projectA, idle, '5', '1');
    await newItem('GHOST', 'Ghost', 'شبح');

    const d = await dash();
    expect(d.topMovers).toHaveLength(10);
    expect(d.topMovers.map((m) => m.code)).toEqual(['I-12', 'I-11', 'I-10', 'I-09', 'I-08', 'I-07', 'I-06', 'I-05', 'I-04', 'I-03']);
    expect(d.topMovers[0]).toMatchObject({ nameEn: 'Item 12', nameAr: 'صنف 12', unit: 'pcs', issuedQty: '12' });
    // Bottom: stock, fewest issued first; the idle item leads, then item 1 (1 in the window, not 501).
    expect(d.bottomMovers.map((m) => m.code)).toEqual(['IDLE', 'I-01', 'I-02']);
    expect(d.bottomMovers[0]).toMatchObject({ issuedQty: '0' });
    expect(d.bottomMovers[1]).toMatchObject({ issuedQty: '1' });
  });

  // M23 T9 (ruling 10): an opt-in movers window, in company days (the test company is in Africa/Nairobi).
  describe('the movers window', () => {
    const TZ = 'Africa/Nairobi';
    const today = () => dayInZone(new Date(), TZ);
    const movers = async (query: string) => ((await get(`/dashboard${query}`, sm.token).expect(200)).body as Dashboard);
    const issuedOf = (d: Dashboard, itemId: string) => d.topMovers.find((m) => m.itemId === itemId)?.issuedQty;

    it('with no query the movers cover the last 30 days and the answer says so', async () => {
      const before = today();
      const d = await dash();
      const after = today();
      expect([addDays(before, -29), addDays(after, -29)]).toContain(d.moversFrom);
      expect([before, after]).toContain(d.moversTo);
    });

    it('with from and to the movers count only issues in that window', async () => {
      const a = await newItem('W-1', 'Windowed', 'نافذة');
      await receipt(projectA, a, '1000', '1', ago(60 * DAY));
      await issue(projectA, a, '7', ago(40 * DAY));
      await issue(projectA, a, '2');
      // By default the 40-day-old issue is outside the 30 days.
      expect(issuedOf(await dash(), a)).toBe('2');
      const wide = await movers(`?from=${addDays(today(), -45)}&to=${today()}`);
      expect(issuedOf(wide, a)).toBe('9');
      expect(wide).toMatchObject({ moversFrom: addDays(today(), -45), moversTo: today() });
      // A window that holds only the old issue.
      const old = await movers(`?from=${addDays(today(), -45)}&to=${addDays(today(), -35)}`);
      expect(issuedOf(old, a)).toBe('7');
      // The window leaves the other figures alone.
      expect(old.totalStockValue).toBe((await dash()).totalStockValue);
    });

    it('an issue at 23:59 company time on the to day is counted, one a minute later is not', async () => {
      const a = await newItem('W-2', 'Edge', 'حافة');
      await receipt(projectA, a, '100', '1', ago(60 * DAY));
      const to = addDays(today(), -5);
      const { end } = zonedDayBounds(to, TZ);
      await issue(projectA, a, '4', new Date(end.getTime() - 30_000).toISOString()); // 23:59:29 on the to day
      await issue(projectA, a, '9', new Date(end.getTime() + 30_000).toISOString()); // 00:00:29 the next day
      const d = await movers(`?from=${addDays(to, -2)}&to=${to}`);
      expect(issuedOf(d, a)).toBe('4');
    });

    it('from without to is 422 VALIDATION_FAILED on to, and to without from on from', async () => {
      const noTo = await get('/dashboard?from=2026-01-01', sm.token).expect(422);
      expect(apiErrorSchema.parse(noTo.body).code).toBe('VALIDATION_FAILED');
      expect(noTo.body.details.fields).toEqual([{ path: 'to', code: 'custom' }]);
      const noFrom = await get('/dashboard?to=2026-01-01', sm.token).expect(422);
      expect(apiErrorSchema.parse(noFrom.body).code).toBe('VALIDATION_FAILED');
      expect(noFrom.body.details.fields).toEqual([{ path: 'from', code: 'custom' }]);
    });

    it('from after to is 422, and so is an impossible day', async () => {
      const res = await get('/dashboard?from=2026-02-01&to=2026-01-01', sm.token).expect(422);
      expect(apiErrorSchema.parse(res.body).code).toBe('VALIDATION_FAILED');
      expect(res.body.details.fields).toEqual([{ path: 'from', code: 'custom' }]);
      const bad = await get('/dashboard?from=2026-02-30&to=2026-03-01', sm.token).expect(422);
      expect(apiErrorSchema.parse(bad.body).code).toBe('VALIDATION_FAILED');
    });

    it('a scoped role is still refused, with or without a window', async () => {
      await get('/dashboard?from=2026-01-01&to=2026-01-31', sk.token).expect(403);
      await get('/dashboard?from=2026-01-01&to=2026-01-31', acc.token).expect(403);
    });
  });

  it('bottom movers never repeat a top mover: three stocked items all in the top leave the bottom empty', async () => {
    for (const [i, code] of ['X-1', 'X-2', 'X-3'].entries()) {
      const id = await newItem(code, code, code);
      await receipt(projectA, id, '50', '1');
      await issue(projectA, id, String(i + 1));
    }
    const d = await dash();
    expect(d.topMovers.map((m) => m.code)).toEqual(['X-3', 'X-2', 'X-1']);
    expect(d.bottomMovers).toEqual([]);
  });

  it('open alerts equal the /alerts counts total', async () => {
    const a = await newItem('A-1', 'Alpha', 'ألفا');
    await receipt(projectA, a, '10', undefined); // price pending
    const alerts = (await get('/alerts', sm.token).expect(200)).body as { counts: Record<string, number> };
    const total = Object.values(alerts.counts).reduce((s, n) => s + n, 0);
    expect(total).toBeGreaterThan(0);
    const d = await dash();
    expect(d.openAlertsCount).toBe(total);
    expect(d.provisional).toBe(true);
  });

  it('in-transit value is the sum of sent qty x line unit cost over dispatched transfers, by hand', async () => {
    const a = await newItem('A-1', 'Alpha', 'ألفا');
    const b = await newItem('B-1', 'Beta', 'بيتا');
    await receipt(projectA, a, '100', '10.5');
    await receipt(projectA, b, '10', '3.333');
    await post(
      '/transfers',
      { fromProjectId: projectA, toProjectId: projectB, occurredAt: ago(HOUR), lines: [{ itemId: a, qty: '4' }, { itemId: b, qty: '3' }] },
      sm.token,
    ).expect(201);
    // A second transfer, received in full: no longer in transit.
    const t2 = (
      await post('/transfers', { fromProjectId: projectA, toProjectId: projectB, occurredAt: ago(HOUR), lines: [{ itemId: a, qty: '1' }] }, sm.token).expect(201)
    ).body;
    await post(
      `/transfers/${t2.id}/receive`,
      { occurredAt: ago(HOUR / 2), lines: t2.lines.map((l: { id: string; sentQty: string }) => ({ lineId: l.id, receivedQty: l.sentQty })) },
      sm.token,
    ).expect(201);

    // 4 x 10.5 = 42.00 and 3 x 3.333 = 9.999 -> 10.00 (each line rounded to money like a short value): 52.00.
    expect((await dash()).inTransitValue).toBe(dec('42').plus('10').toString());
  });

  // M18 Task 9 (D-173): the setup checklist's facts. Both company-wide roles read the same object.
  describe('setup', () => {
    it('starts from the fixture: projects and users counted only as far as their steps read, nothing else done', async () => {
      // Two projects and four active users, capped at 1 and 2 (the steps read `>= 1` and `> 1`).
      const expected: DashboardSetup = { companySaved: false, projects: 1, users: 2, items: 0, firstReceipt: false, storekeeperMovements: 0 };
      expect((await dash(founder.token)).setup).toEqual(expected);
      expect((await dash(sm.token)).setup).toEqual(expected);
      // Deactivated users are not counted: with everyone but the founder deactivated, the founder alone is no team.
      await ctx.owner.user.updateMany({ where: { companyId, id: { not: founder.id } }, data: { active: false } });
      expect((await dash(founder.token)).setup.users).toBe(1);
    });

    it('counts the company saved after a save that changes nothing (no COMPANY_UPDATED row is written)', async () => {
      await http().patch('/company').set('authorization', `Bearer ${founder.token}`).send({ version: 0 }).expect(200);
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'COMPANY_UPDATED' } })).toBe(0);
      expect((await dash()).setup.companySaved).toBe(true);
    });

    it('counts the company saved from a COMPANY_UPDATED row alone (a save from before D-128 left version 0)', async () => {
      expect((await ctx.owner.company.findUniqueOrThrow({ where: { id: companyId } })).version).toBe(0);
      await ctx.owner.auditLog.create({
        data: { companyId, actorId: founder.id, action: 'COMPANY_UPDATED', entity: 'Company', entityId: companyId, before: { timezone: 'UTC' }, after: { timezone: 'Africa/Nairobi' } } as never,
      });
      expect((await dash()).setup.companySaved).toBe(true);
    });

    it('counts items, and a first receipt only while one is not voided', async () => {
      const a = await newItem('A-1', 'Alpha', 'ألفا');
      expect((await dash()).setup).toMatchObject({ items: 1, firstReceipt: false });
      const mistaken = (await receipt(projectA, a, '5', '1', ago(HOUR))).body.id as string;
      expect((await dash()).setup.firstReceipt).toBe(true);
      await post(`/movements/${mistaken}/void`, { reason: 'Entered twice' }, sm.token).expect(201);
      expect((await dash()).setup.firstReceipt).toBe(false);
      await receipt(projectA, a, '5', '1', ago(HOUR));
      expect((await dash()).setup.firstReceipt).toBe(true);
    });

    it("counts the storekeepers' movements together, outside the activation window, up to the threshold", async () => {
      const a = await newItem('A-1', 'Alpha', 'ألفا');
      await receipt(projectA, a, '1000', '1', ago(DAY));
      const keeper2 = await newUser('STOREKEEPER', projectA);
      const skIssue = (token: string) => post('/movements/issue', { projectId: projectA, itemId: a, qty: '1', occurredAt: ago(HOUR) }, token).expect(201);
      await skIssue(sk.token);
      await skIssue(keeper2.token);
      // The stores manager's issue and receipt are not a storekeeper's.
      await issue(projectA, a, '1', ago(HOUR));
      expect((await dash()).setup.storekeeperMovements).toBe(2);
      for (let i = 2; i < ACTIVATION.movements + 3; i += 1) await skIssue(i % 2 ? sk.token : keeper2.token);
      // Signed up four days ago (set after the writes, so no age-based gate sees it): every movement is outside the
      // 72-hour window, and the checklist still counts them (unwindowed). Thirteen recorded; the answer stops at the
      // threshold, all the step shows.
      await ctx.owner.company.update({ where: { id: companyId }, data: { createdAt: new Date(Date.now() - 4 * DAY) } });
      expect((await dash()).setup.storekeeperMovements).toBe(ACTIVATION.movements);
    });
  });
});
