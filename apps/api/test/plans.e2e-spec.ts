import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;

interface VsRow {
  planLineId: string;
  item: { id: string; code: string };
  block: string | null;
  element: string | null;
  planned: string;
  issued: string;
  returned: string;
  actual: string;
  remaining: string;
  pctUsed: string;
  overrun: boolean;
}

/** Plan lines, plan vs actual, and the stores manager's approval beyond plan (HANDOVER 7.6, D-026). */
describe('plans', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectId: string;
  let itemId: string;
  let founderToken: string;
  let sm: { id: string; token: string };
  let sk: { id: string; token: string };
  let sk2: { id: string; token: string };

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t: string) =>
    http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const patch = (path: string, body: object, t: string) =>
    http().patch(path).set('authorization', `Bearer ${t}`).send(body);
  const del = (path: string, t: string) => http().delete(path).set('authorization', `Bearer ${t}`);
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
  const issueBody = (body: Record<string, unknown> = {}) => ({ projectId, itemId, qty: '1', occurredAt: ago(2 * HOUR), ...body });
  const issue = (body: Record<string, unknown> = {}, t = sk.token) => post('/movements/issue', issueBody(body), t);
  const returnFromSite = (body: Record<string, unknown>, t = sk.token) =>
    post('/movements/return-from-site', { projectId, itemId, occurredAt: ago(HOUR), returnReason: 'EXCESS', ...body }, t);
  const addLine = (body: Record<string, unknown>, t = sm.token) => post('/plans', { projectId, itemId, ...body }, t);
  const vsActual = async (t = sm.token): Promise<VsRow[]> =>
    (await get(`/plans/vs-actual?projectId=${projectId}`, t).expect(200)).body.rows as VsRow[];
  const requireApproval = () =>
    ctx.owner.project.update({ where: { id: projectId }, data: { requireApprovalOverPlan: true } });
  const balanceOf = async () =>
    (await ctx.owner.itemBalance.findUnique({ where: { projectId_itemId: { projectId, itemId } } }))?.qty.toFixed(0) ?? '0';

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
    founderToken = login.body.accessToken;

    projectId = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;
    sm = await newUser('STORES_MANAGER', projectId);
    sk = await newUser('STOREKEEPER', projectId);
    sk2 = await newUser('STOREKEEPER', projectId);

    const categoryId = (await post('/catalog/categories', { nameEn: 'Tiles' }, sm.token).expect(201)).body.id;
    itemId = (await post('/catalog/items', { code: 'TIL-01', nameEn: 'Floor tile', categoryId, unit: 'm2' }, sm.token).expect(201))
      .body.id;
    await post('/movements/receipt', { projectId, itemId, qty: '1000', occurredAt: ago(10 * HOUR) }, sk.token).expect(201);
  });

  it('plan vs actual: lines (item), (item, Block A), (item, Block B, slab); returns count only through the issue they name', async () => {
    const itemLine = (await addLine({ plannedQty: '100' }).expect(201)).body.id;
    const aLine = (await addLine({ block: 'Block A', plannedQty: '50' }).expect(201)).body.id;
    const bSlabLine = (await addLine({ block: 'Block B', element: 'slab', plannedQty: '40' }).expect(201)).body.id;

    const a = (await issue({ qty: '30', block: 'Block A' }).expect(201)).body;
    await issue({ qty: '20', block: 'Block B', element: 'slab' }).expect(201);
    await issue({ qty: '5', block: 'Block B', element: 'columns' }).expect(201);
    // Live rows only: a voided issue to Block A counts nowhere.
    const voided = (await issue({ qty: '7', block: 'Block A' }).expect(201)).body;
    await post(`/movements/${voided.id}/void`, { reason: 'entered twice' }, sk.token).expect(201);
    await returnFromSite({ qty: '10', sourceMovementId: a.id }).expect(201);
    await returnFromSite({ qty: '5' }).expect(201);

    const rows = await vsActual();
    const byId = new Map(rows.map((r) => [r.planLineId, r]));
    expect(byId.get(itemLine)).toMatchObject({
      item: { id: itemId, code: 'TIL-01' },
      block: null,
      element: null,
      planned: '100',
      issued: '55',
      returned: '15',
      actual: '40',
      remaining: '60',
      pctUsed: '40.0',
      overrun: false,
    });
    expect(byId.get(aLine)).toMatchObject({ block: 'Block A', issued: '30', returned: '10', actual: '20', remaining: '30', pctUsed: '40.0' });
    expect(byId.get(bSlabLine)).toMatchObject({ block: 'Block B', element: 'slab', issued: '20', returned: '0', actual: '20', pctUsed: '50.0' });

    // GET /plans lists the lines with their item, scoped as the item card: the storekeeper of the project reads it too.
    const lines = (await get(`/plans?projectId=${projectId}`, sk.token).expect(200)).body;
    expect(lines).toHaveLength(3);
    expect(lines.find((l: { id: string }) => l.id === aLine)).toMatchObject({
      block: 'Block A',
      element: null,
      plannedQty: '50',
      item: { id: itemId, code: 'TIL-01', nameEn: 'Floor tile', unit: 'm2' },
    });
  });

  it('matches block case-insensitively (ruling M3a-R14): line "Block A" counts an issue tagged "block a" while the lists are empty', async () => {
    const line = (await addLine({ block: 'Block A', plannedQty: '10' }).expect(201)).body.id;
    const tagged = (await issue({ qty: '4', block: 'block a' }).expect(201)).body;
    expect(tagged.block).toBe('block a');
    await issue({ qty: '1', block: 'Block B' }).expect(201);
    expect((await vsActual()).find((r) => r.planLineId === line)).toMatchObject({ issued: '4', actual: '4' });
    // A return counts through the source issue's tags, compared the same way.
    await returnFromSite({ qty: '1', sourceMovementId: tagged.id }).expect(201);
    expect((await vsActual()).find((r) => r.planLineId === line)).toMatchObject({ issued: '4', returned: '1', actual: '3' });
    // The over-plan check reads the same actuals.
    await requireApproval();
    const refused = await issue({ qty: '8', block: 'BLOCK A' }).expect(409);
    expect(refused.body.code).toBe(ERROR_CODES.PLAN_APPROVAL_REQUIRED);
  });

  it('overrun flagged when actual > planned', async () => {
    const line = (await addLine({ plannedQty: '10' }).expect(201)).body.id;
    await issue({ qty: '10' }).expect(201);
    expect((await vsActual()).find((r) => r.planLineId === line)).toMatchObject({ actual: '10', remaining: '0', overrun: false, pctUsed: '100.0' });
    await issue({ qty: '2' }).expect(201);
    expect((await vsActual()).find((r) => r.planLineId === line)).toMatchObject({ actual: '12', remaining: '-2', overrun: true, pctUsed: '120.0' });
  });

  it("with requireApprovalOverPlan, a storekeeper issue taking the A-line from 20 to 25 of 22 planned is 409 PLAN_APPROVAL_REQUIRED naming that line; a stores manager's identical issue succeeds", async () => {
    const aLine = (await addLine({ block: 'Block A', plannedQty: '22' }).expect(201)).body.id;
    await addLine({ block: 'Block B', plannedQty: '1' }).expect(201);
    await requireApproval();
    await issue({ qty: '20', block: 'Block A' }).expect(201);

    const refused = await issue({ qty: '5', block: 'Block A' }).expect(409);
    expect(refused.body.code).toBe(ERROR_CODES.PLAN_APPROVAL_REQUIRED);
    expect(refused.body.details).toEqual({ lines: [{ planLineId: aLine, planned: '22', actual: '20', requested: '5' }] });
    expect(await balanceOf()).toBe('980');

    // Up to the plan exactly is within it.
    await issue({ qty: '2', block: 'Block A' }).expect(201);
    // Never blocked: the stores manager is the approver.
    await issue({ qty: '5', block: 'Block A' }, sm.token).expect(201);
    expect(await balanceOf()).toBe('973');
  });

  it('without requireApprovalOverPlan, a storekeeper may issue beyond plan', async () => {
    await addLine({ plannedQty: '1' }).expect(201);
    await issue({ qty: '5' }).expect(201);
  });

  it('two concurrent storekeeper issues of 2 each against 3 remaining: exactly one succeeds', async () => {
    await addLine({ plannedQty: '10' }).expect(201);
    await requireApproval();
    await issue({ qty: '7' }).expect(201);

    // Hold the item row so both requests pass every pre-lock step BEFORE either takes the ledger
    // lock; only the plan check under the lock can then tell them apart (Review Focus 3).
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let held!: () => void;
    const holding = new Promise<void>((r) => (held = r));
    const holder = ctx.owner.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "items" WHERE "id" = ${itemId}::uuid FOR UPDATE`;
        held();
        await released;
      },
      { timeout: 20_000 },
    );
    await holding;

    const pending = Promise.all([issue({ qty: '2' }, sk.token).then((r) => r), issue({ qty: '2' }, sk2.token).then((r) => r)]);
    const start = Date.now();
    for (;;) {
      const rows = await ctx.owner.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND query LIKE '%FROM "items"%FOR NO KEY UPDATE%' AND query NOT LIKE '%pg_stat_activity%'`;
      if ((rows[0]?.n ?? 0n) >= 2n) break;
      if (Date.now() - start > 5_000) {
        release();
        await Promise.allSettled([holder, pending]);
        throw new Error('the two issues never both parked on the ledger lock');
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    release();
    await holder;
    const results = await pending;

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.code).toBe(ERROR_CODES.PLAN_APPROVAL_REQUIRED);
    expect(await balanceOf()).toBe('991');
  });

  describe('refusal order (ruling M3a-R13)', () => {
    it('an over-plan storekeeper issue short of stock is INSUFFICIENT_STOCK, not PLAN_APPROVAL_REQUIRED', async () => {
      await addLine({ plannedQty: '10' }).expect(201);
      await requireApproval();
      const refused = await issue({ qty: '1500' }).expect(409);
      expect(refused.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      expect(await balanceOf()).toBe('1000');
    });

    it('an over-plan storekeeper issue back-dated beyond the limit is BACKDATE_NOT_ALLOWED', async () => {
      await addLine({ plannedQty: '10' }).expect(201);
      await requireApproval();
      const refused = await issue({ qty: '20', occurredAt: ago(30 * 24 * HOUR) }).expect(403);
      expect(refused.body.code).toBe(ERROR_CODES.BACKDATE_NOT_ALLOWED);
      expect(await balanceOf()).toBe('1000');
    });

    it('a refused over-plan issue leaves no row behind (the insert rolls back)', async () => {
      await addLine({ plannedQty: '10' }).expect(201);
      await requireApproval();
      await issue({ qty: '11' }).expect(409);
      expect(await ctx.owner.movement.count({ where: { companyId, type: 'ISSUE' } })).toBe(0);
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'MOVEMENT_CREATED', entity: 'Movement' } })).toBe(1);
    });
  });

  describe('direct corrections (ruling M3a-R10)', () => {
    const correct = (id: string, replacement: Record<string, unknown>, t = sk.token) =>
      post(`/movements/${id}/correct`, { reason: 'wrong quantity', replacement: issueBody(replacement) }, t);
    const ledgerSize = () => ctx.owner.movement.count({ where: { companyId } });

    it("a storekeeper's correction of an issue beyond plan is 409 PLAN_APPROVAL_REQUIRED and writes nothing; a stores manager's succeeds", async () => {
      const line = (await addLine({ plannedQty: '10' }).expect(201)).body.id;
      await requireApproval();
      await issue({ qty: '9' }).expect(201);
      const one = (await issue({ qty: '1' }).expect(201)).body;
      const before = await ledgerSize();

      const refused = await correct(one.id, { qty: '500' }).expect(409);
      expect(refused.body.code).toBe(ERROR_CODES.PLAN_APPROVAL_REQUIRED);
      // The original is voided before the check, so the actual it reports excludes it.
      expect(refused.body.details).toEqual({ lines: [{ planLineId: line, planned: '10', actual: '9', requested: '500' }] });
      expect(await ledgerSize()).toBe(before);
      expect((await ctx.owner.movement.findUniqueOrThrow({ where: { id: one.id } })).voided).toBe(false);
      expect(await balanceOf()).toBe('990');

      // Within plan after the void (9 + 1 = 10): a direct correction still passes.
      await correct(one.id, { qty: '1' }).expect(201);
      const latest = await ctx.owner.movement.findFirstOrThrow({ where: { companyId, replacesMovementId: one.id } });
      // The stores manager is the approver: their identical correction is never held to the plan.
      await correct(latest.id, { qty: '500' }, sm.token).expect(201);
      expect(await balanceOf()).toBe('491');
    });

    it("a storekeeper's correction to another item already over plan is 409 PLAN_APPROVAL_REQUIRED", async () => {
      const categoryId = (await post('/catalog/categories', { nameEn: 'Paint' }, sm.token).expect(201)).body.id;
      const otherItem = (await post('/catalog/items', { code: 'PNT-01', nameEn: 'Paint', categoryId, unit: 'l' }, sm.token).expect(201)).body.id;
      await post('/movements/receipt', { projectId, itemId: otherItem, qty: '100', occurredAt: ago(10 * HOUR) }, sk.token).expect(201);
      await post('/plans', { projectId, itemId: otherItem, plannedQty: '1' }, sm.token).expect(201);
      await requireApproval();
      // A manager's issue takes the other item's line over its plan.
      await issue({ itemId: otherItem, qty: '2' }, sm.token).expect(201);
      const mine = (await issue({ qty: '1' }).expect(201)).body;
      const before = await ledgerSize();

      const refused = await correct(mine.id, { itemId: otherItem, qty: '1' }).expect(409);
      expect(refused.body.code).toBe(ERROR_CODES.PLAN_APPROVAL_REQUIRED);
      expect(await ledgerSize()).toBe(before);
    });
  });

  describe('a correction is held only when it raises an over-plan line (H-R1)', () => {
    const correct = (id: string, replacement: Record<string, unknown>, t = sk.token) =>
      post(`/movements/${id}/correct`, { reason: 'wrong quantity', replacement: issueBody(replacement) }, t);

    // Captures the ledger before a refused correction; the returned check asserts it rolled back.
    const snapshot = async (id: string) => {
      const size = () => ctx.owner.movement.count({ where: { companyId } });
      const audits = () => ctx.owner.auditLog.count({ where: { companyId, action: 'MOVEMENT_CORRECTED' } });
      const [n, a] = [await size(), await audits()];
      return async () => {
        expect(await size()).toBe(n);
        expect(await audits()).toBe(a);
        expect((await ctx.owner.movement.findUniqueOrThrow({ where: { id } })).voided).toBe(false);
      };
    };

    // A line planned at 10: the storekeeper issues 5 (within plan), then a manager 8: 13, over plan.
    const overPlan = async (extra: Record<string, unknown> = {}) => {
      await addLine({ plannedQty: '10', ...extra }).expect(201);
      await requireApproval();
      const mine = (await issue({ qty: '5', ...extra }).expect(201)).body;
      await issue({ qty: '8', ...extra }, sm.token).expect(201);
      return mine;
    };

    it('lowering an issue on an over-plan line is allowed', async () => {
      const five = await overPlan();
      await correct(five.id, { qty: '3' }).expect(201);
    });

    it('a tag-only change on an over-plan line is allowed', async () => {
      const five = await overPlan();
      await correct(five.id, { qty: '5', block: 'Block B' }).expect(201);
    });

    it('raising an issue on an over-plan line is 409', async () => {
      const five = await overPlan();
      const rolledBack = await snapshot(five.id);
      const refused = await correct(five.id, { qty: '6' }).expect(409);
      expect(refused.body.code).toBe(ERROR_CODES.PLAN_APPROVAL_REQUIRED);
      await rolledBack();
    });

    it('a tag-only move onto a block that is already over plan is 409, naming that line', async () => {
      await requireApproval();
      await addLine({ block: 'Block A', plannedQty: '10' }).expect(201);
      const lineB = (await addLine({ block: 'Block B', plannedQty: '5' }).expect(201)).body.id;
      const mine = (await issue({ qty: '3', block: 'Block A' }).expect(201)).body;
      await issue({ qty: '7', block: 'Block B' }, sm.token).expect(201);
      const rolledBack = await snapshot(mine.id);
      const refused = await correct(mine.id, { qty: '3', block: 'Block B' }).expect(409);
      expect(refused.body.code).toBe(ERROR_CODES.PLAN_APPROVAL_REQUIRED);
      expect(refused.body.details.lines.map((l: { planLineId: string }) => l.planLineId)).toEqual([lineB]);
      await rolledBack();
    });

    it('moving an issue onto an item that is over plan is 409', async () => {
      const categoryId = (await post('/catalog/categories', { nameEn: 'Paint' }, sm.token).expect(201)).body.id;
      const otherItem = (await post('/catalog/items', { code: 'PNT-02', nameEn: 'Paint', categoryId, unit: 'l' }, sm.token).expect(201)).body.id;
      await post('/movements/receipt', { projectId, itemId: otherItem, qty: '100', occurredAt: ago(10 * HOUR) }, sk.token).expect(201);
      await post('/plans', { projectId, itemId: otherItem, plannedQty: '1' }, sm.token).expect(201);
      await requireApproval();
      await issue({ itemId: otherItem, qty: '2' }, sm.token).expect(201);
      const mine = (await issue({ qty: '1' }).expect(201)).body;
      const rolledBack = await snapshot(mine.id);
      await correct(mine.id, { itemId: otherItem, qty: '1' }).expect(409);
      await rolledBack();
    });
  });

  describe('ISSUE edit requests', () => {
    const fileIssue = (proposed: Record<string, unknown>, t = sk.token) =>
      post('/edit-requests', { kind: 'ISSUE', reason: 'slab pour needs more', proposed: issueBody(proposed) }, t);

    it('ISSUE edit request: storekeeper files it, manager approves, the issue exists created by the manager, request APPROVED', async () => {
      await addLine({ block: 'Block A', plannedQty: '22' }).expect(201);
      await requireApproval();
      await issue({ qty: '20', block: 'Block A' }).expect(201);
      await issue({ qty: '5', block: 'Block A' }).expect(409);

      const filed = await fileIssue({ qty: '5', block: 'Block A' }).expect(201);
      expect(filed.body).toMatchObject({ kind: 'ISSUE', status: 'PENDING', movement: null, proposed: { qty: '5', block: 'Block A', projectId, itemId } });
      expect(await balanceOf()).toBe('980');

      const listed = (await get('/edit-requests?status=PENDING', sm.token).expect(200)).body.items;
      expect(listed).toHaveLength(1);
      // The manager's queue names the project the issue is for (it has no movement to read it from).
      expect(listed[0]).toMatchObject({
        id: filed.body.id,
        kind: 'ISSUE',
        movement: null,
        proposed: { qty: '5' },
        project: { id: projectId, name: 'Site A' },
      });

      const approved = await post(`/edit-requests/${filed.body.id}/approve`, { note: 'ok' }, sm.token).expect(201);
      expect(approved.body.status).toBe('APPROVED');
      const { replacementMovementId } = await ctx.owner.editRequest.findUniqueOrThrow({ where: { id: filed.body.id } });
      const row = await ctx.owner.movement.findUniqueOrThrow({ where: { id: replacementMovementId! } });
      expect(row).toMatchObject({ type: 'ISSUE', createdById: sm.id, editRequestId: filed.body.id, block: 'Block A', voided: false });
      expect(row.qty.toFixed(0)).toBe('5');
      expect(await balanceOf()).toBe('975');
    });

    it('approval that would overdraw stock stays PENDING with INSUFFICIENT_STOCK', async () => {
      const filed = (await fileIssue({ qty: '1500' }).expect(201)).body;
      const refused = await post(`/edit-requests/${filed.id}/approve`, {}, sm.token).expect(409);
      expect(refused.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      expect((await ctx.owner.editRequest.findUniqueOrThrow({ where: { id: filed.id } })).status).toBe('PENDING');
      expect(await ctx.owner.movement.count({ where: { companyId, type: 'ISSUE' } })).toBe(0);
    });

    it("an ISSUE request for another project is FORBIDDEN, and only a storekeeper files one", async () => {
      const otherId = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
      const forbidden = await fileIssue({ projectId: otherId }).expect(403);
      expect(forbidden.body.code).toBe(ERROR_CODES.FORBIDDEN);
      await fileIssue({}, sm.token).expect(403);
      expect(await ctx.owner.editRequest.count({ where: { companyId } })).toBe(0);
    });
  });

  describe('plan line writes', () => {
    it('duplicate plan line is 409 PLAN_LINE_TAKEN, matched on the project list spelling', async () => {
      await post(`/projects/${projectId}/lists`, { kind: 'BLOCK', value: 'Block A' }, sm.token).expect(201);
      const first = await addLine({ block: 'block a', plannedQty: '5' }).expect(201);
      expect(first.body.block).toBe('Block A');
      const dup = await addLine({ block: 'BLOCK A', plannedQty: '9' }).expect(409);
      expect(dup.body.code).toBe(ERROR_CODES.PLAN_LINE_TAKEN);
      await addLine({ plannedQty: '5' }).expect(201);
      expect((await addLine({ plannedQty: '6' }).expect(409)).body.code).toBe(ERROR_CODES.PLAN_LINE_TAKEN);
      // A block missing from a non-empty list is the lists' own refusal.
      expect((await addLine({ block: 'Block Z', plannedQty: '1' }).expect(422)).body.code).toBe(ERROR_CODES.TAG_NOT_IN_PROJECT_LIST);
    });

    it('with no project list, "Block A" then "block a" on one item is 409 PLAN_LINE_TAKEN', async () => {
      await addLine({ block: 'Block A', element: 'Slab', plannedQty: '5' }).expect(201);
      const dup = await addLine({ block: 'block a', element: 'SLAB', plannedQty: '9' }).expect(409);
      expect(dup.body.code).toBe(ERROR_CODES.PLAN_LINE_TAKEN);
      expect(await ctx.owner.planLine.count({ where: { companyId } })).toBe(1);
      // A different element is a different line.
      await addLine({ block: 'block a', element: 'Column', plannedQty: '2' }).expect(201);
    });

    it('storekeeper cannot write plan lines (403)', async () => {
      await addLine({ plannedQty: '5' }, sk.token).expect(403);
      const id = (await addLine({ plannedQty: '5' }).expect(201)).body.id;
      await patch(`/plans/${id}`, { plannedQty: '6' }, sk.token).expect(403);
      await del(`/plans/${id}`, sk.token).expect(403);
    });

    it('a stores manager updates and deletes a line, each audited', async () => {
      const id = (await addLine({ plannedQty: '5' }).expect(201)).body.id;
      expect((await patch(`/plans/${id}`, { plannedQty: '7.5' }, sm.token).expect(200)).body.plannedQty).toBe('7.5');
      await del(`/plans/${id}`, sm.token).expect(204);
      expect(await ctx.owner.planLine.count({ where: { companyId } })).toBe(0);
      const actions = (await ctx.owner.auditLog.findMany({ where: { companyId, entity: 'PlanLine' } })).map((a) => a.action);
      expect(actions.sort()).toEqual(['PLAN_LINE_CREATED', 'PLAN_LINE_DELETED', 'PLAN_LINE_UPDATED']);
    });
  });
});
