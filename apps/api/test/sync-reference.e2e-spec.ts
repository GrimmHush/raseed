import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { syncReferenceSchema, type RoleValue, type SyncReference } from '@raseed/shared';
import { Prisma } from '@prisma/client';
import { CustomFieldsService } from '../src/custom-fields/custom-fields.service';
import { MovementsService } from '../src/movements/movements.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { ProjectListsService } from '../src/project-lists/project-lists.service';
import { SyncReferenceService } from '../src/sync/sync-reference.service';
import { TransfersService } from '../src/transfers/transfers.service';
import { ValuationService } from '../src/valuation/valuation.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const DEVICE = 'device-x';
const PERF_BUDGET_MS = 1_000;

const perf = process.env.SKIP_PERF === '1' ? it.skip : it;
type AnyFn = (...args: unknown[]) => unknown;

/** Wraps an instance method to sum the time spent in it (the imports-perf pattern). */
function timeMethod<T extends object>(target: T, name: keyof T & string) {
  const stats = { calls: 0, ms: 0 };
  const original = (target[name] as (...args: unknown[]) => Promise<unknown>).bind(target);
  jest.spyOn(target, name as never).mockImplementation((async (...args: unknown[]) => {
    const t0 = performance.now();
    try {
      return await original(...args);
    } finally {
      stats.calls += 1;
      stats.ms += performance.now() - t0;
    }
  }) as never);
  return stats;
}

/** A node of `EXPLAIN (ANALYZE, FORMAT JSON)`, the fields read here. */
interface PlanNode {
  'Node Type': string;
  'Actual Loops'?: number;
  'Subplan Name'?: string;
  Plans?: PlanNode[];
}

/** The nodes of a plan that ran more than once or are a SubPlan: the rescans that pay JIT per row (D-200). */
function rescannedNodes(node: PlanNode): string[] {
  const own = (node['Actual Loops'] ?? 1) > 1 || node['Subplan Name'] !== undefined ? [`${node['Node Type']} x${node['Actual Loops'] ?? 1}`] : [];
  return [...own, ...(node.Plans ?? []).flatMap(rescannedNodes)];
}

interface Company {
  companyId: string;
  projectA: string;
  projectB: string;
  archived: string;
  categoryId: string;
  cem: string;
  snd: string;
  old: string;
  founderToken: string;
  sm: string;
  skA: string;
  mgmt: string;
  accountant: string;
}

/** D-045: GET /sync/reference, the offline cache's read-only snapshot (Amendments B4, B8). */
describe('sync reference snapshot', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let a: Company;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());
  afterEach(() => jest.restoreAllMocks());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t: string) => http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const get = (path: string, t: string) => http().get(path).set('authorization', `Bearer ${t}`);
  const ago = (ms = 0) => new Date(Date.now() - ms).toISOString();

  /** The snapshot, parsed with the shared schema (strict, so an unlisted field fails), and equal to the body as sent. */
  async function snapshot(token: string): Promise<SyncReference> {
    const res = await get('/sync/reference', token).expect(200);
    const parsed = syncReferenceSchema.parse(res.body);
    expect(parsed).toEqual(res.body);
    return parsed;
  }

  async function setupCompany(slug: string): Promise<Company> {
    const email = `founder-${slug}@example.com`;
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: `Company ${slug}`, name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    const companyId: string = signup.body.company.id;
    const login = await http()
      .post('/auth/login')
      .send({ identifier: email, password: PASSWORD, deviceId: `device-founder-${slug}` })
      .expect(200);
    const founderToken: string = login.body.accessToken;
    const projectA = (await ctx.owner.project.create({ data: { companyId, name: `Site A ${slug}` } })).id;
    const projectB = (await ctx.owner.project.create({ data: { companyId, name: `Site B ${slug}` } })).id;
    const archived = (await ctx.owner.project.create({ data: { companyId, name: `Old site ${slug}`, status: 'ARCHIVED' } })).id;

    const newUser = async (role: RoleValue, homeProjectId: string | null) => {
      const user = await ctx.owner.user.create({
        data: {
          companyId,
          homeProjectId,
          role,
          name: `${role} user`,
          email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
          passwordHash: 'not-a-real-hash',
          sessionVersion: 1,
          activeDeviceId: DEVICE,
        },
      });
      return forgeAccess(founderToken, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: DEVICE });
    };
    const sm = await newUser('STORES_MANAGER', projectA);
    const skA = await newUser('STOREKEEPER', projectA);
    const mgmt = await newUser('MANAGEMENT', null);
    const accountant = await newUser('ACCOUNTANT', projectA);
    const categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }, sm).expect(201)).body.id;
    const item = async (code: string) => (await post('/catalog/items', { code, nameEn: `Item ${code}`, categoryId, unit: 'bag' }, sm).expect(201)).body.id as string;
    const cem = await item('CEM-01');
    const snd = await item('SND-01');
    const old = await item('OLD-01');
    await ctx.owner.item.update({ where: { id: old }, data: { active: false } });
    return { companyId, projectA, projectB, archived, categoryId, cem, snd, old, founderToken, sm, skA, mgmt, accountant };
  }

  const receipt = (projectId: string, itemId: string, qty: string, at = ago(5 * HOUR), t = a.sm) =>
    post('/movements/receipt', { projectId, itemId, qty, unitPrice: '10', occurredAt: at }, t).expect(201);
  const issue = (projectId: string, itemId: string, qty: string, extra: object = {}, t = a.sm) =>
    post('/movements/issue', { projectId, itemId, qty, occurredAt: ago(4 * HOUR), ...extra }, t).expect(201);
  const dispatch = (from: string, to: string, itemId: string, qty: string) =>
    post('/transfers', { fromProjectId: from, toProjectId: to, occurredAt: ago(3 * HOUR), lines: [{ itemId, qty }] }, a.sm).expect(201);

  beforeEach(async () => {
    await resetDb(ctx);
    a = await setupCompany('a');
  });

  it('a STOREKEEPER gets only the home project: its lists, balances, returnable issues and incoming DISPATCHED transfers, all active items and fields, and the company settings', async () => {
    await ctx.owner.company.update({ where: { id: a.companyId }, data: { backdateLimitDays: 3, hiddenIssueFields: ['apartment'] } });
    await post(`/projects/${a.projectA}/lists`, { kind: 'BLOCK', value: 'B1' }, a.sm).expect(201);
    await post(`/projects/${a.projectA}/lists`, { kind: 'ELEMENT', value: 'Slab' }, a.sm).expect(201);
    await post(`/projects/${a.projectB}/lists`, { kind: 'BLOCK', value: 'Other' }, a.sm).expect(201);
    await post('/custom-fields', { entity: 'ITEM', key: 'brand', labelEn: 'Brand', type: 'TEXT' }, a.mgmt).expect(201);
    await post('/custom-fields', { entity: 'MOVEMENT', key: 'truck', labelEn: 'Truck', type: 'TEXT' }, a.mgmt).expect(201);
    const retired = (await post('/custom-fields', { entity: 'ITEM', key: 'retired', labelEn: 'Retired', type: 'TEXT' }, a.mgmt).expect(201)).body.id;
    await http().patch(`/custom-fields/${retired}`).set('authorization', `Bearer ${a.mgmt}`).send({ active: false }).expect(200);

    await receipt(a.projectA, a.cem, '100');
    await receipt(a.projectB, a.cem, '100');
    await receipt(a.projectB, a.snd, '40');
    const iss = (await issue(a.projectA, a.cem, '10', { block: 'B1' })).body.id;
    await issue(a.projectB, a.cem, '5');

    // Incoming to A: one in transit (listed), one received and one cancelled (not listed). A->B is outgoing (not listed).
    const incoming = (await dispatch(a.projectB, a.projectA, a.cem, '7')).body;
    const received = (await dispatch(a.projectB, a.projectA, a.snd, '3')).body;
    await post(`/transfers/${received.id}/receive`, { occurredAt: ago(2 * HOUR), lines: [{ lineId: received.lines[0].id, receivedQty: '3' }] }, a.sm).expect(201);
    const cancelled = (await dispatch(a.projectB, a.projectA, a.snd, '2')).body;
    await post(`/transfers/${cancelled.id}/cancel`, { reason: 'wrong site' }, a.sm).expect(201);
    await dispatch(a.projectA, a.projectB, a.cem, '1');

    const snap = await snapshot(a.skA);
    expect(Date.parse(snap.asOf)).toBeGreaterThan(Date.now() - 60_000);
    expect(snap.company).toEqual({ name: 'Company a', timezone: 'Africa/Nairobi', currency: 'KES', backdateLimitDays: 3, hiddenIssueFields: ['apartment'] });
    expect(snap.projects.map((p) => p.id)).toEqual([a.projectA]);
    expect(Object.keys(snap.projectLists)).toEqual([a.projectA]);
    expect(snap.projectLists[a.projectA]).toEqual((await get(`/projects/${a.projectA}/lists`, a.skA).expect(200)).body);
    expect(snap.projectLists[a.projectA]!.BLOCK.map((e) => e.value)).toEqual(['B1']);

    expect(snap.items.map((i) => i.code).sort()).toEqual(['CEM-01', 'SND-01']);
    expect(snap.items.find((i) => i.id === a.cem)).toEqual({
      id: a.cem,
      code: 'CEM-01',
      nameEn: 'Item CEM-01',
      nameAr: null,
      unit: 'bag',
      tracksExpiry: false,
      customFields: null,
    });
    expect(snap.customFields.map((f) => `${f.entity}:${f.key}`).sort()).toEqual(['ITEM:brand', 'MOVEMENT:truck']);

    // Home project only. A CEM: 100 in, 10 issued, 1 dispatched to B (in transit stock into A is not on hand). A SND: 3 received.
    expect(snap.balances.every((b) => b.projectId === a.projectA)).toBe(true);
    expect(snap.balances.find((b) => b.itemId === a.cem)?.qty).toBe('89');
    expect(snap.balances.find((b) => b.itemId === a.snd)?.qty).toBe('3');

    expect(snap.returnableIssues.map((r) => r.id)).toEqual([iss]);
    expect(snap.returnableIssues[0]).toMatchObject({ projectId: a.projectA, itemId: a.cem, qty: '10', returnedQty: '0', returnableQty: '10', block: 'B1' });

    expect(snap.incomingTransfers.map((t) => t.id)).toEqual([incoming.id]);
    // The existing TransferView, with canReceive decided for the caller.
    const detail = (await get(`/transfers/${incoming.id}`, a.skA).expect(200)).body;
    expect(snap.incomingTransfers[0]).toEqual(detail);
    expect(snap.incomingTransfers[0]!.canReceive).toBe(true);
  });

  it('a STORES_MANAGER gets every ACTIVE project (no archived one), and every in-transit transfer into them', async () => {
    await receipt(a.projectA, a.cem, '20');
    await receipt(a.projectB, a.cem, '20');
    const toA = (await dispatch(a.projectB, a.projectA, a.cem, '2')).body.id;
    const toB = (await dispatch(a.projectA, a.projectB, a.cem, '3')).body.id;
    // A ledger in the archived project, movement and balance row written directly (an archived project takes no writes).
    const user = await ctx.owner.user.findFirstOrThrow({ where: { companyId: a.companyId, role: 'STORES_MANAGER' } });
    await ctx.owner.movement.create({
      data: { companyId: a.companyId, projectId: a.archived, itemId: a.snd, type: 'RECEIPT', direction: 'IN', qty: '5', unitPrice: '1', occurredAt: new Date(), createdById: user.id },
    });
    await ctx.owner.itemBalance.create({ data: { companyId: a.companyId, projectId: a.archived, itemId: a.snd, qty: '5', avgCost: '1', value: '5' } });

    // An inactive item's ledger is left out, as the item is.
    await ctx.owner.item.update({ where: { id: a.old }, data: { active: true } });
    await receipt(a.projectA, a.old, '4');
    await ctx.owner.item.update({ where: { id: a.old }, data: { active: false } });

    const snap = await snapshot(a.sm);
    expect(snap.balances.some((b) => b.itemId === a.old)).toBe(false);
    expect(snap.projects.map((p) => p.id).sort()).toEqual([a.projectA, a.projectB].sort());
    expect(Object.keys(snap.projectLists).sort()).toEqual([a.projectA, a.projectB].sort());
    expect(snap.balances.some((b) => b.projectId === a.archived)).toBe(false);
    expect(snap.incomingTransfers.map((t) => t.id).sort()).toEqual([toA, toB].sort());
    expect(snap.incomingTransfers.every((t) => t.canReceive)).toBe(true);
  });

  it('balances equal GET /stock/balance per ledger: plain, voided, corrected, an outbound adjustment and a transfer out', async () => {
    const ledgers: [string, string][] = [];
    // Plain: receipt and issue.
    await receipt(a.projectA, a.cem, '50');
    await issue(a.projectA, a.cem, '12.5');
    ledgers.push([a.projectA, a.cem]);
    // Voided: an issue voided.
    await receipt(a.projectA, a.snd, '30');
    const voided = (await issue(a.projectA, a.snd, '8')).body.id;
    await post(`/movements/${voided}/void`, { reason: 'entered twice' }, a.sm).expect(201);
    ledgers.push([a.projectA, a.snd]);
    // Corrected: a receipt replaced with a smaller one.
    const rec = (await receipt(a.projectB, a.cem, '40')).body;
    await post(`/movements/${rec.id}/correct`, { reason: 'wrong quantity', replacement: { projectId: a.projectB, itemId: a.cem, qty: '35', unitPrice: '10', occurredAt: rec.occurredAt } }, a.sm).expect(201);
    ledgers.push([a.projectB, a.cem]);
    // Outbound adjustment, then a transfer out (received at A's side, so both ledgers move).
    await receipt(a.projectB, a.snd, '20');
    await post('/movements/adjustment', { projectId: a.projectB, itemId: a.snd, qty: '2', direction: 'OUT', reason: 'count', occurredAt: ago(4 * HOUR) }, a.sm).expect(201);
    const sent = (await dispatch(a.projectB, a.projectA, a.snd, '6')).body;
    await post(`/transfers/${sent.id}/receive`, { occurredAt: ago(2 * HOUR), lines: [{ lineId: sent.lines[0].id, receivedQty: '6' }] }, a.sm).expect(201);
    ledgers.push([a.projectB, a.snd]);

    const snap = await snapshot(a.sm);
    for (const [projectId, itemId] of ledgers) {
      const online = (await get(`/stock/balance?projectId=${projectId}&itemId=${itemId}`, a.sm).expect(200)).body;
      expect({ projectId, itemId, qty: snap.balances.find((b) => b.projectId === projectId && b.itemId === itemId)?.qty }).toEqual({ projectId, itemId, qty: online.qty });
    }
    expect(snap.balances.find((b) => b.projectId === a.projectA && b.itemId === a.cem)?.qty).toBe('37.5');
    expect(snap.balances.find((b) => b.projectId === a.projectA && b.itemId === a.snd)?.qty).toBe('36');
    expect(snap.balances.find((b) => b.projectId === a.projectB && b.itemId === a.cem)?.qty).toBe('35');
    expect(snap.balances.find((b) => b.projectId === a.projectB && b.itemId === a.snd)?.qty).toBe('12');
  });

  it('returnable issues are what GET /movements/returnable-issues lists, limited to the last 90 days', async () => {
    await receipt(a.projectA, a.cem, '100', ago(100 * DAY));
    const ancient = (await issue(a.projectA, a.cem, '5', { occurredAt: ago(95 * DAY) })).body.id;
    const partly = (await issue(a.projectA, a.cem, '10', { element: 'Slab' })).body.id;
    const fully = (await issue(a.projectA, a.cem, '4', { occurredAt: ago(3 * HOUR) })).body.id;
    const voided = (await issue(a.projectA, a.cem, '2', { occurredAt: ago(150 * 60_000) })).body.id;
    await post(`/movements/${voided}/void`, { reason: 'entered twice' }, a.sm).expect(201);
    const ret = (sourceMovementId: string, qty: string) =>
      post('/movements/return-from-site', { projectId: a.projectA, itemId: a.cem, qty, occurredAt: ago(HOUR), returnReason: 'EXCESS', sourceMovementId }, a.sm).expect(201);
    await ret(partly, '3');
    await ret(fully, '4');

    const online = (await get(`/movements/returnable-issues?projectId=${a.projectA}&itemId=${a.cem}`, a.skA).expect(200)).body as { id: string; occurredAt: string }[];
    expect(online.map((r) => r.id)).toEqual([partly, ancient]);
    const snap = await snapshot(a.skA);
    const within = online.filter((r) => Date.parse(r.occurredAt) >= Date.now() - 90 * DAY);
    expect(snap.returnableIssues.map(({ projectId: _p, itemId: _i, ...rest }) => rest)).toEqual(within);
    expect(snap.returnableIssues[0]).toMatchObject({ id: partly, qty: '10', returnedQty: '3', returnableQty: '7', element: 'Slab', block: null });
  });

  it('MANAGEMENT and ACCOUNTANT, who cannot list returnable issues online, get none; ACCOUNTANT stays in the home project', async () => {
    await receipt(a.projectA, a.cem, '10');
    await issue(a.projectA, a.cem, '2');
    await receipt(a.projectB, a.snd, '10');
    const toA = (await dispatch(a.projectB, a.projectA, a.snd, '1')).body.id;
    await dispatch(a.projectA, a.projectB, a.cem, '1');
    expect((await snapshot(a.mgmt)).returnableIssues).toEqual([]);
    const acc = await snapshot(a.accountant);
    expect(acc.returnableIssues).toEqual([]);
    expect(acc.projects.map((p) => p.id)).toEqual([a.projectA]);
    expect(Object.keys(acc.projectLists)).toEqual([a.projectA]);
    expect(acc.balances.map((b) => [b.projectId, b.itemId])).toEqual([[a.projectA, a.cem]]);
    expect(acc.incomingTransfers.map((t) => t.id)).toEqual([toA]);
    expect(acc.incomingTransfers[0]!.canReceive).toBe(false);
  });

  it('returnable issues stop at 500 per project, newest first (B4)', async () => {
    const user = await ctx.owner.user.findFirstOrThrow({ where: { companyId: a.companyId, role: 'STORES_MANAGER' } });
    const base = Date.now() - 10 * DAY;
    await ctx.owner.movement.create({
      data: { companyId: a.companyId, projectId: a.projectA, itemId: a.cem, type: 'RECEIPT', direction: 'IN', qty: '1000', unitPrice: '1', occurredAt: new Date(base - HOUR), createdById: user.id },
    });
    // 501 live issues, one minute apart; the oldest is the one past the cap.
    await ctx.owner.movement.createMany({
      data: Array.from({ length: 501 }, (_, k) => ({
        companyId: a.companyId, projectId: a.projectA, itemId: a.cem, type: 'ISSUE' as const, direction: 'OUT' as const, qty: '1', occurredAt: new Date(base + k * 60_000), createdById: user.id,
      })),
    });
    const all = await ctx.owner.movement.findMany({ where: { companyId: a.companyId, type: 'ISSUE' }, orderBy: { occurredAt: 'desc' }, select: { id: true } });

    const snap = await snapshot(a.sm);
    expect(snap.returnableIssues).toHaveLength(500);
    expect(snap.returnableIssues.map((r) => r.id)).toEqual(all.slice(0, 500).map((m) => m.id));
    const times = snap.returnableIssues.map((r) => Date.parse(r.occurredAt));
    expect(times).toEqual([...times].sort((x, y) => y - x));
  });

  it("company B sees none of company A's data", async () => {
    await receipt(a.projectA, a.cem, '10');
    await issue(a.projectA, a.cem, '2');
    await dispatch(a.projectA, a.projectB, a.cem, '1');
    await post(`/projects/${a.projectA}/lists`, { kind: 'BLOCK', value: 'B1' }, a.sm).expect(201);
    await post('/custom-fields', { entity: 'ITEM', key: 'brand', labelEn: 'Brand', type: 'TEXT' }, a.mgmt).expect(201);
    const aIds = new Set([a.companyId, a.projectA, a.projectB, a.archived, a.cem, a.snd, a.old]);

    const b = await setupCompany('b');
    const snapB = await snapshot(b.sm);
    const text = JSON.stringify(snapB);
    for (const id of aIds) expect(text).not.toContain(id);
    expect(snapB.company.name).toBe('Company b');
    expect(snapB.balances).toEqual([]);
    expect(snapB.returnableIssues).toEqual([]);
    expect(snapB.incomingTransfers).toEqual([]);
    expect(snapB.customFields).toEqual([]);
    expect(snapB.items.map((i) => i.code).sort()).toEqual(['CEM-01', 'SND-01']);
  });

  perf('2,000 items x 5 projects answers in under 1,000 ms (B8, logged)', async () => {
    const { companyId, categoryId } = a;
    const user = await ctx.owner.user.findFirstOrThrow({ where: { companyId, role: 'STORES_MANAGER' } });
    await ctx.owner.project.createMany({ data: [1, 2, 3].map((n) => ({ companyId, name: `Perf site ${n}` })) });
    const projects = await ctx.owner.project.findMany({ where: { companyId, status: 'ACTIVE' }, select: { id: true } });
    expect(projects).toHaveLength(5);
    await ctx.owner.item.createMany({
      data: Array.from({ length: 1_998 }, (_, k) => ({ companyId, code: `P-${String(k).padStart(4, '0')}`, nameEn: `Item ${k}`, categoryId, unit: 'pc' })),
    });
    const items = await ctx.owner.item.findMany({ where: { companyId, active: true }, select: { id: true } });
    expect(items).toHaveLength(2_000);

    // Every ledger gets a receipt; 400 per project also get an issue (returnable), one in four of those a partial return.
    const at = new Date(Date.now() - 2 * DAY);
    const receipts = projects.flatMap((p) =>
      items.map((i) => ({ companyId, projectId: p.id, itemId: i.id, type: 'RECEIPT' as const, direction: 'IN' as const, qty: '100', unitPrice: '5', occurredAt: at, createdById: user.id })),
    );
    await ctx.owner.movement.createMany({ data: receipts });
    const issues = projects.flatMap((p) =>
      items.slice(0, 400).map((i) => ({ companyId, projectId: p.id, itemId: i.id, type: 'ISSUE' as const, direction: 'OUT' as const, qty: '10', occurredAt: new Date(at.getTime() + HOUR), createdById: user.id })),
    );
    await ctx.owner.movement.createMany({ data: issues });
    const issued = await ctx.owner.movement.findMany({ where: { companyId, type: 'ISSUE' }, select: { id: true, projectId: true, itemId: true } });
    await ctx.owner.movement.createMany({
      data: issued
        .filter((_, k) => k % 4 === 0)
        .map((m) => ({ companyId, projectId: m.projectId, itemId: m.itemId, type: 'RETURN_FROM_SITE' as const, direction: 'IN' as const, qty: '2', returnReason: 'EXCESS' as const, sourceMovementId: m.id, occurredAt: new Date(at.getTime() + 2 * HOUR), createdById: user.id })),
    });

    // The balances the replay would store: 100 in each ledger, less 10 issued and 2 returned where they were.
    const qtyOf = new Map<string, number>();
    for (const r of receipts) qtyOf.set(`${r.projectId}:${r.itemId}`, 100);
    for (const m of issues) qtyOf.set(`${m.projectId}:${m.itemId}`, qtyOf.get(`${m.projectId}:${m.itemId}`)! - 10);
    issued.filter((_, k) => k % 4 === 0).forEach((m) => qtyOf.set(`${m.projectId}:${m.itemId}`, qtyOf.get(`${m.projectId}:${m.itemId}`)! + 2));
    await ctx.owner.itemBalance.createMany({
      data: [...qtyOf].map(([key, qty]) => {
        const [projectId, itemId] = key.split(':') as [string, string];
        return { companyId, projectId, itemId, qty: String(qty), avgCost: '5', value: String(qty * 5) };
      }),
    });

    // Where the time goes, logged on every run: each snapshot part, the whole service, and the request
    // around it (interceptor, transaction, serialisation). The raw SQL each request runs is captured so
    // an over-budget run can print its plans (below): a slow environment is diagnosed from the log.
    const timing = {
      snapshot: timeMethod(ctx.app.get(SyncReferenceService, { strict: false }), 'snapshot'),
      balances: timeMethod(ctx.app.get(ValuationService, { strict: false }), 'ledgerQuantities'),
      returnable: timeMethod(ctx.app.get(MovementsService, { strict: false }), 'returnableIssuesIn'),
      transfers: timeMethod(ctx.app.get(TransfersService, { strict: false }), 'inTransitTo'),
      lists: timeMethod(ctx.app.get(ProjectListsService, { strict: false }), 'listsOf'),
      fields: timeMethod(ctx.app.get(CustomFieldsService, { strict: false }), 'listActive'),
    };
    const rawSql = new Map<string, { sql: Prisma.Sql; ms: number; calls: number }>();
    const prisma = ctx.app.get(PrismaService, { strict: false });
    const dbGetter = Object.getOwnPropertyDescriptor(PrismaService.prototype, 'db')!.get!;
    jest.spyOn(prisma, 'db', 'get').mockImplementation(function (this: PrismaService) {
      const db = dbGetter.call(this) as Record<string, unknown>;
      return new Proxy(db, {
        get(target, prop) {
          const value = Reflect.get(target, prop, target) as unknown;
          if (prop !== '$queryRaw' || typeof value !== 'function') return typeof value === 'function' ? (value as AnyFn).bind(target) : value;
          return async (strings: TemplateStringsArray, ...values: unknown[]) => {
            const sql = Prisma.sql(strings, ...values);
            const t0 = performance.now();
            try {
              return await (value as AnyFn).call(target, strings, ...values);
            } finally {
              const key = sql.sql.replace(/\s+/g, ' ').slice(0, 80);
              const entry = rawSql.get(key) ?? { sql, ms: 0, calls: 0 };
              entry.ms += performance.now() - t0;
              entry.calls += 1;
              rawSql.set(key, entry);
            }
          };
        },
      }) as never;
    });

    await get('/sync/reference', a.sm).expect(200); // warm-up: the first request pays for connection and plan setup
    for (const t of Object.values(timing)) Object.assign(t, { calls: 0, ms: 0 });
    for (const entry of rawSql.values()) Object.assign(entry, { calls: 0, ms: 0 });
    // Best of three, all logged, against machine noise; a slow plan or query is slow all three times.
    const runs: { ms: number; res: request.Response }[] = [];
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      const res = await get('/sync/reference', a.sm).expect(200);
      runs.push({ ms: Math.round(performance.now() - t0), res });
    }
    const ms = Math.min(...runs.map((r) => r.ms));
    const res = runs[0]!.res;
    // eslint-disable-next-line no-console -- the measured time is this spec's output (D-045, B8)
    console.log(`[perf] GET /sync/reference 2,000 items x 5 projects: best ${ms} ms of [${runs.map((r) => r.ms).join(', ')}] (budget ${PERF_BUDGET_MS}), ${Math.round(res.text.length / 1024)} KiB`);
    const per = (t: { ms: number }) => Math.round(t.ms / runs.length);
    const parts = per(timing.balances) + per(timing.returnable) + per(timing.transfers) + per(timing.lists) + per(timing.fields);
    // eslint-disable-next-line no-console -- the breakdown is this spec's diagnosis (D-045)
    console.log(
      `[perf] per request (mean of ${runs.length}): request ${Math.round(runs.reduce((n, r) => n + r.ms, 0) / runs.length)} ms, snapshot ${per(timing.snapshot)} ms ` +
        `(balances ${per(timing.balances)}, returnable ${per(timing.returnable)}, transfers ${per(timing.transfers)}, lists ${per(timing.lists)}, fields ${per(timing.fields)}, ` +
        `projects/company/items ${per(timing.snapshot) - parts}); raw SQL: ${[...rawSql].map(([k, e]) => `${Math.round(e.ms / runs.length)} ms "${k}"`).join('; ')}`,
    );
    if (ms >= PERF_BUDGET_MS) {
      // Over budget: the plans of the raw SQL as the app role runs it, and the planner's view of the tables.
      const sm = await ctx.owner.user.findFirstOrThrow({ where: { companyId, role: 'STORES_MANAGER' } });
      const plans = await prisma.runInTenant({ companyId, userId: sm.id, role: 'STORES_MANAGER', homeProjectId: sm.homeProjectId }, async (db) => {
        const out: string[] = [];
        for (const [key, { sql }] of rawSql) {
          const rows = await db.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(`EXPLAIN (ANALYZE, BUFFERS) ${sql.text}`, ...sql.values);
          out.push(`-- ${key}\n${rows.map((r) => r['QUERY PLAN']).join('\n')}`);
        }
        return out;
      });
      const stats = await ctx.owner.$queryRawUnsafe(
        `SELECT c.relname, c.reltuples::float8 AS reltuples, c.relpages, s.n_live_tup::int AS n_live_tup, s.last_analyze, s.last_autoanalyze, s.autoanalyze_count::int AS autoanalyze_count
         FROM pg_class c JOIN pg_stat_user_tables s ON s.relid = c.oid
         WHERE c.relname IN ('movements', 'item_balances', 'items', 'projects', 'transfers', 'project_list_entries', 'field_definitions')`,
      );
      // eslint-disable-next-line no-console -- the over-budget diagnosis (D-045)
      console.log(`[perf] OVER BUDGET. Table statistics:\n${JSON.stringify(stats, null, 1)}\n[perf] Plans:\n${plans.join('\n\n')}`);
    }

    const snap = syncReferenceSchema.parse(res.body);
    expect(snap.items).toHaveLength(2_000);
    expect(snap.balances).toHaveLength(10_000);
    expect(snap.returnableIssues).toHaveLength(2_000);
    expect(ms).toBeLessThan(PERF_BUDGET_MS);

    // The same snapshot with Postgres JIT forced on, as it is wherever the planner's estimate passes
    // `jit_above_cost` (CI's fresh statistics did). A query that rescans a subplan per row pays for JIT
    // on every rescan: the first returnable-issues query took 1.9 s here, against 2.8 s in CI.
    //
    // D-200: what this leg guards is a cost paid on EVERY execution (JIT per rescan), so it is asserted two ways
    // that a one-time cost cannot fail: (1) the raw queries' plans under forced JIT rescan nothing (every node runs
    // once, no SubPlan), the shape the 1.9 s query had and these two reads do not; (2) the budget holds for the second
    // of two forced-JIT snapshots in the same backend. The first is timed and logged only: it also pays the backend's
    // one-time JIT costs (the LLVM library and the code it pages in), which measured 95 ms to 1,222 ms in CI on the
    // same code, by the runner, not by the snapshot (D-200 has the runs).
    jest.restoreAllMocks();
    const sm = await ctx.owner.user.findFirstOrThrow({ where: { companyId, role: 'STORES_MANAGER' } });
    const service = ctx.app.get(SyncReferenceService, { strict: false });
    const jit = await prisma.runInTenant({ companyId, userId: sm.id, role: 'STORES_MANAGER', homeProjectId: sm.homeProjectId }, async (db) => {
      const available = (await db.$queryRawUnsafe<{ available: boolean }[]>('SELECT pg_jit_available() AS available'))[0]?.available ?? false;
      await db.$executeRawUnsafe('SET LOCAL jit = on');
      await db.$executeRawUnsafe('SET LOCAL jit_above_cost = 0');
      const timed: number[] = [];
      for (let k = 0; k < 2; k++) {
        const t0 = performance.now();
        await service.snapshot();
        timed.push(Math.round(performance.now() - t0));
      }
      const plans: { key: string; rescans: string[]; jitMs: number | null }[] = [];
      for (const [key, { sql }] of rawSql) {
        const rows = await db.$queryRawUnsafe<{ 'QUERY PLAN': [{ Plan: PlanNode; JIT?: { Timing?: { Total?: number } } }] }[]>(
          `EXPLAIN (ANALYZE, FORMAT JSON) ${sql.text}`,
          ...sql.values,
        );
        const [top] = rows[0]!['QUERY PLAN'];
        plans.push({ key, rescans: rescannedNodes(top.Plan), jitMs: top.JIT?.Timing?.Total ?? null });
      }
      return { available, timed, plans };
    });
    const [firstMs, steadyMs] = jit.timed as [number, number];
    // eslint-disable-next-line no-console -- the measured time is this spec's output (D-045, D-200)
    console.log(
      `[perf] snapshot with JIT forced (jit available: ${jit.available}): first ${firstMs} ms (logged), second ${steadyMs} ms (budget ${PERF_BUDGET_MS}); ` +
        `JIT per raw query: ${jit.plans.map((p) => `${p.jitMs === null ? 'none' : `${Math.round(p.jitMs)} ms`} "${p.key}"`).join('; ')}`,
    );
    expect(jit.plans).toHaveLength(3);
    expect(jit.plans.filter((p) => p.rescans.length > 0)).toEqual([]);
    expect(steadyMs).toBeLessThan(PERF_BUDGET_MS);
  });
});
