import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { AlertType, URGENT_ALERT_TYPES, addDays, dayInZone, zonedDayBounds, type AlertTypeValue, type RoleValue } from '@raseed/shared';
import { AlertsClock } from '../src/alerts/alerts.clock';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;
const MINUTE = 60_000;
const TZ = 'Africa/Nairobi';

interface Alert {
  type: AlertTypeValue;
  projectId: string | null;
  projectName: string | null;
  itemId?: string;
  itemCode?: string;
  transferId?: string;
  movementId?: string;
  planLineId?: string;
  qty?: string;
  threshold?: string;
  date?: string;
  value?: string;
}

const TYPE_ORDER = Object.values(AlertType);

/** Derived alerts (HANDOVER 7.8, D-027): computed on read, scoped per role and project. */
describe('alerts', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let clock: AlertsClock;
  let companyId: string;
  let projectA: string;
  let projectB: string;
  let projectC: string;
  let itemId: string;
  let categoryId: string;
  let founderToken: string;
  let sm: { id: string; token: string };
  let skA: { id: string; token: string };
  let skB: { id: string; token: string };
  let skC: { id: string; token: string };

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
    clock = app.get(AlertsClock);
  });
  afterAll(() => ctx.close());
  afterEach(() => jest.restoreAllMocks());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t: string) => http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const patch = (path: string, body: object, t: string) => http().patch(path).set('authorization', `Bearer ${t}`).send(body);
  const put = (path: string, body: object, t: string) => http().put(path).set('authorization', `Bearer ${t}`).send(body);
  const get = (path: string, t: string) => http().get(path).set('authorization', `Bearer ${t}`);

  async function newUser(role: RoleValue, homeProjectId: string | null) {
    const user = await ctx.owner.user.create({
      data: {
        companyId,
        homeProjectId,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return { id: user.id, token: forgeAccess(founderToken, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: 'device-x' }) };
  }

  const ago = (ms = 0) => new Date(Date.now() - ms).toISOString();
  const at = (instant: Date) => jest.spyOn(clock, 'now').mockReturnValue(instant);
  const newItem = async (body: Record<string, unknown>) =>
    (await post('/catalog/items', { nameEn: 'Item', categoryId, unit: 'pcs', ...body }, sm.token).expect(201)).body.id as string;
  const receipt = (body: Record<string, unknown>, t = skA.token) =>
    post('/movements/receipt', { projectId: projectA, itemId, qty: '100', unitPrice: '800', occurredAt: ago(10 * HOUR), ...body }, t);
  const issue = (body: Record<string, unknown>, t = sm.token) =>
    post('/movements/issue', { projectId: projectA, itemId, qty: '1', occurredAt: ago(2 * HOUR), ...body }, t);

  /** GET /alerts, with `counts` checked against `alerts` and the documented order on every call. */
  async function alertsOf(t: string): Promise<Alert[]> {
    const body = (await get('/alerts', t).expect(200)).body as { alerts: Alert[]; counts: Record<string, number>; urgent: string[] };
    const expected = Object.fromEntries(TYPE_ORDER.map((type) => [type, body.alerts.filter((a) => a.type === type).length]));
    expect(body.counts).toEqual(expected);
    const ranks = body.alerts.map((a) => TYPE_ORDER.indexOf(a.type));
    expect(ranks).toEqual([...ranks].sort((x, y) => x - y));
    // M29 (D-210): the banner's read is the same counts without the list.
    expect((await get('/alerts?only=counts', t).expect(200)).body).toEqual({ alerts: [], counts: body.counts, urgent: body.urgent });
    // D-223: one id for each urgent alert, all different, and (just above) the same on the next read.
    expect(body.urgent).toHaveLength(body.alerts.filter((a) => URGENT_ALERT_TYPES.includes(a.type)).length);
    expect(new Set(body.urgent).size).toBe(body.urgent.length);
    return body.alerts;
  }
  const ofType = (alerts: Alert[], type: AlertTypeValue) => alerts.filter((a) => a.type === type);

  beforeEach(async () => {
    await resetDb(ctx);
    const email = 'founder@example.com';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Company', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    companyId = signup.body.company.id;
    founderToken = (
      await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: 'device-founder' }).expect(200)
    ).body.accessToken;

    // The storekeepers here enter priced receipts on purpose (the valuation is under test), so storekeepers may enter prices (O3, D-106).
    projectA = (await ctx.owner.project.create({ data: { companyId, name: 'Site A', storekeeperCanEnterPrices: true } })).id;
    projectB = (await ctx.owner.project.create({ data: { companyId, name: 'Site B', storekeeperCanEnterPrices: true } })).id;
    projectC = (await ctx.owner.project.create({ data: { companyId, name: 'Site C', storekeeperCanEnterPrices: true } })).id;
    sm = await newUser('STORES_MANAGER', projectA);
    skA = await newUser('STOREKEEPER', projectA);
    skB = await newUser('STOREKEEPER', projectB);
    skC = await newUser('STOREKEEPER', projectC);

    categoryId = (await post('/catalog/categories', { nameEn: 'General' }, sm.token).expect(201)).body.id;
    itemId = await newItem({ code: 'TIL-01', nameEn: 'Floor tile' });
  });

  it('an empty company has no alerts and every count is zero', async () => {
    expect(await alertsOf(founderToken)).toEqual([]);
  });

  it('MIN_QTY: balance at or below the effective minimum, per project override, active items only', async () => {
    const cement = await newItem({ code: 'CEM-01', minQty: '50' });
    const sand = await newItem({ code: 'SND-01', minQty: '50' });
    await receipt({ itemId: cement, qty: '40' }).expect(201); // A: 40 <= 50
    await receipt({ projectId: projectB, itemId: cement, qty: '60' }, skB.token).expect(201); // B: 60 > 50 ...
    await receipt({ projectId: projectC, itemId: cement, qty: '40' }, skC.token).expect(201); // C: 40 <= 50 ...
    // ... until B's override raises its minimum to exactly the balance (<=), and C's override of 0 beats the default
    // (C would alert on the default of 50; only the override silences it).
    await put(`/items/${cement}/project-settings`, { projectId: projectB, minQty: '60' }, sm.token).expect(200);
    await put(`/items/${cement}/project-settings`, { projectId: projectC, minQty: '0' }, sm.token).expect(200);
    // An inactive item raises nothing, and an item without a minimum raises nothing.
    await receipt({ itemId: sand, qty: '1' }).expect(201);
    await patch(`/catalog/items/${sand}`, { active: false }, sm.token).expect(200);
    await receipt({ qty: '1' }).expect(201);

    const min = ofType(await alertsOf(sm.token), AlertType.MIN_QTY);
    expect(min).toEqual([
      expect.objectContaining({ projectId: projectA, projectName: 'Site A', itemId: cement, itemCode: 'CEM-01', qty: '40', threshold: '50' }),
      expect.objectContaining({ projectId: projectB, projectName: 'Site B', itemId: cement, qty: '60', threshold: '60' }),
    ]);
  });

  it('MIN_QTY: a minimum of 0 raises no alert, even at a balance of 0 (ruling H-R2)', async () => {
    const zero = await newItem({ code: 'ZER-01', minQty: '0' });
    await receipt({ itemId: zero, qty: '5' }).expect(201);
    await issue({ itemId: zero, qty: '5' }).expect(201); // balance row at exactly 0
    const override = await newItem({ code: 'ZER-02', minQty: '10' });
    await receipt({ itemId: override, qty: '3' }).expect(201); // default 10 would alert ...
    await put(`/items/${override}/project-settings`, { projectId: projectA, minQty: '0' }, sm.token).expect(200); // ... override 0 silences
    expect(ofType(await alertsOf(sm.token), AlertType.MIN_QTY)).toEqual([]);
  });

  it('EXPIRY_SOON / EXPIRED in the company day at 00:30 Nairobi; a voided receipt or a zero balance raises none (Review Focus 1, 4)', async () => {
    const milk = await newItem({ code: 'MLK-01', tracksExpiry: true });
    const glue = await newItem({ code: 'GLU-01', tracksExpiry: true });
    const plain = await newItem({ code: 'PLN-01' });
    // 2030-01-15T21:30Z is 00:30 on 2030-01-16 in Nairobi (UTC+3), still the 15th in UTC.
    const now = new Date('2030-01-15T21:30:00Z');
    const r = async (expiryDate: string, extra: Record<string, unknown> = {}) =>
      (await receipt({ itemId: milk, qty: '10', expiryDate, ...extra }).expect(201)).body.id as string;
    const today = await r('2030-01-16'); // the company's today: SOON, not EXPIRED
    const yesterday = await r('2030-01-15'); // one day earlier: EXPIRED
    const edge = await r('2030-02-15'); // today + 30: SOON
    await r('2030-02-16'); // today + 31: nothing yet
    const voided = await r('2030-01-20');
    await post(`/movements/${voided}/void`, { reason: 'entered twice' }, skA.token).expect(201);
    // Expiry on an item that does not track it raises nothing.
    await receipt({ itemId: plain, qty: '5', expiryDate: '2030-01-10' }).expect(201);
    // A zero balance raises nothing: B received glue and issued all of it.
    await receipt({ projectId: projectB, itemId: glue, qty: '5', expiryDate: '2030-01-10' }, skB.token).expect(201);
    await issue({ projectId: projectB, itemId: glue, qty: '5' }).expect(201);

    at(now);
    const alerts = await alertsOf(sm.token);
    expect(ofType(alerts, AlertType.EXPIRY_SOON)).toEqual([
      expect.objectContaining({ projectId: projectA, itemId: milk, itemCode: 'MLK-01', movementId: today, date: '2030-01-16', qty: '10' }),
      expect.objectContaining({ projectId: projectA, itemId: milk, movementId: edge, date: '2030-02-15' }),
    ]);
    expect(ofType(alerts, AlertType.EXPIRED)).toEqual([
      expect.objectContaining({ projectId: projectA, itemId: milk, movementId: yesterday, date: '2030-01-15' }),
    ]);
  });

  it('expiry clears once later receipts cover the balance (ruling M3a-R11, FIFO approximation)', async () => {
    const milk = await newItem({ code: 'MLK-01', tracksExpiry: true });
    const r1 = (await receipt({ itemId: milk, qty: '10', expiryDate: '2030-01-20', occurredAt: ago(10 * HOUR) }).expect(201)).body.id;
    // A later receipt: 20 of stock that is NOT the expiring receipt's.
    await receipt({ itemId: milk, qty: '20', expiryDate: '2031-01-01', occurredAt: ago(5 * HOUR) }).expect(201);
    // An earlier-dated receipt entered afterwards is not "after" R1 in the ledger order.
    await receipt({ itemId: milk, qty: '1', occurredAt: ago(20 * HOUR) }).expect(201);
    await issue({ itemId: milk, qty: '6' }).expect(201);
    at(new Date('2030-01-15T09:00:00Z'));

    // Balance 25 > 20 received after R1: some of R1 may still be on hand.
    expect(ofType(await alertsOf(sm.token), AlertType.EXPIRY_SOON)).toEqual([
      expect.objectContaining({ itemId: milk, movementId: r1, date: '2030-01-20' }),
    ]);

    // Balance 19 <= 20: under FIFO all of R1 has gone out.
    await issue({ itemId: milk, qty: '6' }).expect(201);
    expect(ofType(await alertsOf(sm.token), AlertType.EXPIRY_SOON)).toEqual([]);
  });

  it('PLAN_REACHED / PLAN_EXCEEDED: lines whose actual reaches or passes the plan, from plan vs actual', async () => {
    const reached = (await post('/plans', { projectId: projectA, itemId, block: 'A1', plannedQty: '20' }, sm.token).expect(201)).body.id;
    const exceeded = (await post('/plans', { projectId: projectA, itemId, block: 'B1', plannedQty: '10' }, sm.token).expect(201)).body
      .id;
    await post('/plans', { projectId: projectA, itemId, block: 'C1', plannedQty: '50' }, sm.token).expect(201);
    await receipt({ qty: '100' }).expect(201);
    await issue({ qty: '20', block: 'A1' }).expect(201);
    await issue({ qty: '15', block: 'B1' }).expect(201);
    await issue({ qty: '49', block: 'C1' }).expect(201);

    const alerts = await alertsOf(founderToken);
    expect(ofType(alerts, AlertType.PLAN_REACHED)).toEqual([
      expect.objectContaining({ projectId: projectA, projectName: 'Site A', itemId, itemCode: 'TIL-01', planLineId: reached, qty: '20', threshold: '20' }),
    ]);
    expect(ofType(alerts, AlertType.PLAN_EXCEEDED)).toEqual([
      expect.objectContaining({ projectId: projectA, itemId, planLineId: exceeded, qty: '15', threshold: '10' }),
    ]);
  });

  it('TRANSFER_OVERDUE: dispatched and not received after transferOverdueDays company days; seen from either end', async () => {
    await receipt({ qty: '100' }).expect(201);
    const occurredAt = ago(MINUTE);
    const sent = (
      await post('/transfers', { fromProjectId: projectA, toProjectId: projectB, occurredAt, lines: [{ itemId, qty: '30' }] }, skA.token).expect(
        201,
      )
    ).body;
    const dispatchDay = dayInZone(occurredAt, TZ);

    at(zonedDayBounds(addDays(dispatchDay, 2), TZ).end);
    expect(ofType(await alertsOf(sm.token), AlertType.TRANSFER_OVERDUE)).toEqual([]);

    at(zonedDayBounds(addDays(dispatchDay, 3), TZ).start);
    const overdue = expect.objectContaining({ transferId: sent.id, projectId: projectB, projectName: 'Site B', date: dispatchDay });
    expect(ofType(await alertsOf(sm.token), AlertType.TRANSFER_OVERDUE)).toEqual([overdue]);
    expect(ofType(await alertsOf(skA.token), AlertType.TRANSFER_OVERDUE)).toEqual([overdue]);
    expect(ofType(await alertsOf(skB.token), AlertType.TRANSFER_OVERDUE)).toEqual([overdue]);
    expect(ofType(await alertsOf(skC.token), AlertType.TRANSFER_OVERDUE)).toEqual([]);

    // The setting moves the boundary.
    await patch('/company', { transferOverdueDays: 5 }, founderToken).expect(200);
    expect(ofType(await alertsOf(sm.token), AlertType.TRANSFER_OVERDUE)).toEqual([]);
  });

  it('TRANSFER_SHORT: a short receipt raises its discrepancy value for TRANSFER_SHORT_ALERT_DAYS after receipt', async () => {
    await receipt({ qty: '100' }).expect(201);
    const send = async () =>
      (
        await post(
          '/transfers',
          { fromProjectId: projectA, toProjectId: projectB, occurredAt: ago(5 * HOUR), lines: [{ itemId, qty: '30' }] },
          skA.token,
        ).expect(201)
      ).body as { id: string; lines: { id: string }[] };
    const short = await send();
    const full = await send();
    const receivedAt = ago(4 * HOUR);
    await post(`/transfers/${short.id}/receive`, { occurredAt: receivedAt, lines: [{ lineId: short.lines[0]!.id, receivedQty: '25' }] }, skB.token).expect(
      201,
    );
    await post(`/transfers/${full.id}/receive`, { occurredAt: receivedAt, lines: [{ lineId: full.lines[0]!.id, receivedQty: '30' }] }, skB.token).expect(
      201,
    );
    const detail = (await get(`/transfers/${short.id}`, sm.token).expect(200)).body;
    expect(detail.hasDiscrepancy).toBe(true);
    expect(detail.discrepancyValue).not.toBe('0');
    const receivedDay = dayInZone(receivedAt, TZ);

    at(zonedDayBounds(addDays(receivedDay, 30), TZ).end);
    const alert = expect.objectContaining({ transferId: short.id, projectId: projectB, value: detail.discrepancyValue, date: receivedDay });
    expect(ofType(await alertsOf(sm.token), AlertType.TRANSFER_SHORT)).toEqual([alert]);
    expect(ofType(await alertsOf(skA.token), AlertType.TRANSFER_SHORT)).toEqual([alert]);
    expect(ofType(await alertsOf(skC.token), AlertType.TRANSFER_SHORT)).toEqual([]);

    at(zonedDayBounds(addDays(receivedDay, 31), TZ).start);
    expect(ofType(await alertsOf(sm.token), AlertType.TRANSFER_SHORT)).toEqual([]);
  });

  it('TRANSFER_SHORT: the value follows what is still missing, and the alert goes once the rest is received (D-239)', async () => {
    await receipt({ qty: '100' }).expect(201);
    const sent = (
      await post('/transfers', { fromProjectId: projectA, toProjectId: projectB, occurredAt: ago(5 * HOUR), lines: [{ itemId, qty: '30' }] }, skA.token).expect(201)
    ).body as { id: string; lines: { id: string }[] };
    const lineId = sent.lines[0]!.id;
    await post(`/transfers/${sent.id}/receive`, { occurredAt: ago(4 * HOUR), lines: [{ lineId, receivedQty: '20' }] }, skB.token).expect(201);
    const rest = (qty: string) => post(`/transfers/${sent.id}/receive-rest`, { occurredAt: ago(2 * HOUR), lines: [{ lineId, qty }] }, skB.token).expect(201);
    const values = async () => ofType(await alertsOf(sm.token), AlertType.TRANSFER_SHORT).map((a) => (a as { value?: string }).value);
    expect(await values()).toEqual(['8000']);
    await rest('4');
    expect(await values()).toEqual(['4800']);
    await rest('6');
    expect(await values()).toEqual([]);
  });

  it('an archived project raises no MIN_QTY, expiry, plan or price-pending alert (ruling M3a-R5)', async () => {
    const low = await newItem({ code: 'LOW-01', minQty: '50' });
    const milk = await newItem({ code: 'MLK-01', tracksExpiry: true });
    await receipt({ projectId: projectB, itemId: low, qty: '10' }, skB.token).expect(201);
    await receipt({ projectId: projectB, qty: '10', unitPrice: undefined }, skB.token).expect(201);
    await receipt({ projectId: projectB, itemId: milk, qty: '10', expiryDate: '2030-01-20' }, skB.token).expect(201);
    await post('/plans', { projectId: projectB, itemId: low, plannedQty: '5' }, sm.token).expect(201);
    await issue({ projectId: projectB, itemId: low, qty: '5' }).expect(201);
    const kinds = async () => [...new Set((await alertsOf(sm.token)).map((a) => a.type))];

    at(new Date('2030-01-15T09:00:00Z'));
    expect(await kinds()).toEqual([AlertType.MIN_QTY, AlertType.EXPIRY_SOON, AlertType.PLAN_REACHED, AlertType.PRICE_PENDING]);

    await post(`/projects/${projectB}/archive`, {}, founderToken).expect(201);
    expect(await kinds()).toEqual([]);
    // Plan vs actual for the archived project still reads.
    expect((await get(`/plans/vs-actual?projectId=${projectB}`, sm.token).expect(200)).body.rows).toHaveLength(1);
  });

  it('PRICE_PENDING: one alert per live receipt still waiting for its price', async () => {
    const pending = (await receipt({ qty: '10', unitPrice: undefined }).expect(201)).body.id;
    const voided = (await receipt({ qty: '10', unitPrice: undefined }).expect(201)).body.id;
    await post(`/movements/${voided}/void`, { reason: 'entered twice' }, skA.token).expect(201);
    const priced = (await receipt({ qty: '10', unitPrice: undefined }).expect(201)).body.id;
    await patch(`/movements/${priced}/price`, { unitPrice: '12' }, sm.token).expect(200);
    await receipt({ qty: '10' }).expect(201);

    expect(ofType(await alertsOf(sm.token), AlertType.PRICE_PENDING)).toEqual([
      expect.objectContaining({ projectId: projectA, itemId, itemCode: 'TIL-01', movementId: pending, qty: '10' }),
    ]);
  });

  it('PRICE_PENDING: not to a storekeeper whose project keeps prices from them (D-218)', async () => {
    await receipt({ qty: '10', unitPrice: undefined }).expect(201);
    expect(ofType(await alertsOf(skA.token), AlertType.PRICE_PENDING)).toHaveLength(1);
    await ctx.owner.project.update({ where: { id: projectA }, data: { storekeeperCanEnterPrices: false } });
    expect(ofType(await alertsOf(skA.token), AlertType.PRICE_PENDING)).toEqual([]);
    expect(ofType(await alertsOf(sm.token), AlertType.PRICE_PENDING)).toHaveLength(1);
  });

  it('EDIT_REQUESTS_PENDING: one alert carrying the count, for STORES_MANAGER only', async () => {
    const m1 = (await receipt({ qty: '10' }).expect(201)).body.id;
    const m2 = (await receipt({ qty: '10' }).expect(201)).body.id;
    await post('/edit-requests', { kind: 'VOID', movementId: m1, reason: 'wrong item' }, skA.token).expect(201);
    await post('/edit-requests', { kind: 'VOID', movementId: m2, reason: 'wrong item' }, skA.token).expect(201);

    expect(ofType(await alertsOf(sm.token), AlertType.EDIT_REQUESTS_PENDING)).toEqual([
      { type: AlertType.EDIT_REQUESTS_PENDING, projectId: null, projectName: null, qty: '2' },
    ]);
    expect(ofType(await alertsOf(founderToken), AlertType.EDIT_REQUESTS_PENDING)).toEqual([]);
    expect(ofType(await alertsOf(skA.token), AlertType.EDIT_REQUESTS_PENDING)).toEqual([]);
  });

  it("scope: a storekeeper of A sees none of B's, none of another company's, and no edit-request alert (Review Focus 5)", async () => {
    const low = await newItem({ code: 'LOW-01', minQty: '50' });
    await receipt({ itemId: low, qty: '10' }).expect(201);
    await receipt({ projectId: projectB, itemId: low, qty: '10' }, skB.token).expect(201);
    await receipt({ projectId: projectB, qty: '10', unitPrice: undefined }, skB.token).expect(201);
    const m = (await receipt({ qty: '10', unitPrice: undefined }).expect(201)).body.id;
    await post('/edit-requests', { kind: 'VOID', movementId: m, reason: 'wrong item' }, skA.token).expect(201);

    // Another company with its own low stock and pending price.
    const other = await makeTenant(app, ctx, 'other');
    const otherCat = await ctx.owner.category.create({ data: { companyId: other.companyId, nameEn: 'Other' } });
    const otherItem = await ctx.owner.item.create({
      data: { companyId: other.companyId, code: 'OTH-01', nameEn: 'Other item', categoryId: otherCat.id, unit: 'pcs', minQty: '50' },
    });
    await ctx.owner.movement.create({
      data: {
        companyId: other.companyId,
        projectId: other.projectId,
        itemId: otherItem.id,
        type: 'RECEIPT',
        direction: 'IN',
        qty: '1',
        pricePending: true,
        occurredAt: new Date(ago(HOUR)),
        createdById: other.userId,
      },
    });
    await ctx.owner.itemBalance.create({
      data: { companyId: other.companyId, projectId: other.projectId, itemId: otherItem.id, qty: '1', avgCost: '0', value: '0' },
    });
    expect((await alertsOf(other.token)).map((a) => a.type)).toEqual([AlertType.MIN_QTY, AlertType.PRICE_PENDING]);

    const mine = await alertsOf(skA.token);
    expect(mine.map((a) => [a.type, a.projectId])).toEqual([
      [AlertType.MIN_QTY, projectA],
      [AlertType.PRICE_PENDING, projectA],
    ]);

    // The company-wide view holds both projects, ordered by type, then project, then item.
    const all = await alertsOf(sm.token);
    expect(all.map((a) => [a.type, a.projectName])).toEqual([
      [AlertType.MIN_QTY, 'Site A'],
      [AlertType.MIN_QTY, 'Site B'],
      [AlertType.PRICE_PENDING, 'Site A'],
      [AlertType.PRICE_PENDING, 'Site B'],
      [AlertType.EDIT_REQUESTS_PENDING, null],
    ]);
  });
});
