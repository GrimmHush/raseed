import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

interface CardRow {
  id: string;
  type: string;
  voided: boolean;
}

/** Edit requests (HANDOVER section 7.4, D-021) through HTTP. */
describe('edit requests', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectId: string;
  let itemId: string;
  let founderToken: string;
  let sm: { id: string; token: string };
  let sm2: { id: string; token: string };
  let sk: { id: string; token: string };
  let sk2: { id: string; token: string };
  let acc: { id: string; token: string };

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t: string) =>
    http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const get = (path: string, t: string) => http().get(path).set('authorization', `Bearer ${t}`);

  async function newUser(role: RoleValue, homeProjectId: string | null, forCompany = companyId, base = founderToken) {
    const user = await ctx.owner.user.create({
      data: {
        companyId: forCompany,
        homeProjectId,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return { id: user.id, token: forgeAccess(base, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: 'device-x' }) };
  }

  const ago = (ms = 0) => new Date(Date.now() - ms).toISOString();
  const receiptBody = (body: Record<string, unknown> = {}) => ({
    projectId,
    itemId,
    qty: '100',
    unitPrice: '800',
    occurredAt: ago(3 * DAY),
    ...body,
  });
  const issueBody = (body: Record<string, unknown> = {}) => ({ projectId, itemId, qty: '10', occurredAt: ago(2 * DAY), ...body });

  const age = (id: string, ms: number) =>
    ctx.owner.movement.update({ where: { id }, data: { createdAt: new Date(Date.now() - ms) } });

  /** A movement the storekeeper entered two days ago, so the 24h window is closed. */
  async function oldReceipt(t = sk.token) {
    const row = (await post('/movements/receipt', receiptBody(), t).expect(201)).body;
    await age(row.id, 2 * DAY);
    return row;
  }
  async function oldIssue() {
    await oldReceipt(sm.token);
    const row = (await post('/movements/issue', issueBody(), sk.token).expect(201)).body;
    await age(row.id, 2 * DAY);
    return row;
  }

  const requestVoid = (movementId: string, t = sk.token, reason = 'entered twice') =>
    post('/edit-requests', { kind: 'VOID', movementId, reason }, t);
  const requestCorrect = (movementId: string, replacement: unknown, t = sk.token) =>
    post('/edit-requests', { kind: 'CORRECT', movementId, reason: 'wrong quantity', replacement }, t);
  const approve = (id: string, t = sm.token) => post(`/edit-requests/${id}/approve`, {}, t);
  const reject = (id: string, t = sm.token, note = 'not needed') => post(`/edit-requests/${id}/reject`, { note }, t);
  const cancel = (id: string, t = sk.token) => post(`/edit-requests/${id}/cancel`, {}, t);

  const voidRows = () => ctx.owner.movement.count({ where: { companyId, type: 'VOID' } });
  const balanceOf = async () =>
    (await ctx.owner.itemBalance.findUnique({ where: { projectId_itemId: { projectId, itemId } } }))?.qty.toFixed(0) ?? '0';
  const requestRow = (id: string) => ctx.owner.editRequest.findUniqueOrThrow({ where: { id } });
  const auditCount = (action: string) => ctx.owner.auditLog.count({ where: { companyId, action } });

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

    // This spec's storekeeper enters priced receipts (and requests corrections of them), so storekeepers may enter prices (O3, D-106).
    projectId = (await ctx.owner.project.create({ data: { companyId, name: 'Site A', storekeeperCanEnterPrices: true } })).id;
    sm = await newUser('STORES_MANAGER', projectId);
    sm2 = await newUser('STORES_MANAGER', projectId);
    sk = await newUser('STOREKEEPER', projectId);
    sk2 = await newUser('STOREKEEPER', projectId);
    acc = await newUser('ACCOUNTANT', projectId);

    const categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }, sm.token).expect(201)).body.id;
    itemId = (await post('/catalog/items', { code: 'CEM-01', nameEn: 'Cement 50kg', categoryId, unit: 'bag' }, sm.token).expect(201))
      .body.id;
  });

  it('refuses filing a request against a movement of an archived project, VOID and CORRECT alike (H-R5)', async () => {
    const received = await oldReceipt();
    await ctx.owner.project.update({ where: { id: projectId }, data: { status: 'ARCHIVED' } });

    const voided = await requestVoid(received.id).expect(409);
    expect(voided.body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
    const corrected = await requestCorrect(received.id, receiptBody({ qty: '90', occurredAt: received.occurredAt })).expect(409);
    expect(corrected.body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
    expect(await ctx.owner.editRequest.count({ where: { companyId } })).toBe(0);
  });

  it('full approval flow: storekeeper corrects a 2-day-old issue via request; manager approves; card shows the original struck through and the replacement; both rows carry editRequestId', async () => {
    const issued = await oldIssue();
    expect(await balanceOf()).toBe('90');

    // The window is closed: the direct route refuses, the request is accepted.
    await post(`/movements/${issued.id}/correct`, { reason: 'wrong quantity', replacement: issueBody({ qty: '4' }) }, sk.token).expect(403);
    const created = await requestCorrect(issued.id, issueBody({ qty: '4', occurredAt: issued.occurredAt })).expect(201);
    expect(created.body).toMatchObject({
      kind: 'CORRECT',
      status: 'PENDING',
      reason: 'wrong quantity',
      requestedBy: { id: sk.id },
      project: { id: projectId, name: 'Site A' },
    });
    expect(created.body.movement).toMatchObject({ id: issued.id, item: { code: 'CEM-01' } });
    expect(await auditCount('EDIT_REQUEST_CREATED')).toBe(1);

    const approved = await approve(created.body.id).expect(201);
    expect(approved.body).toMatchObject({ status: 'APPROVED', decidedBy: { id: sm.id } });
    expect(await balanceOf()).toBe('96');
    expect(await auditCount('EDIT_REQUEST_APPROVED')).toBe(1);

    const stored = await requestRow(created.body.id);
    expect(stored.status).toBe('APPROVED');
    expect(stored.decidedById).toBe(sm.id);
    expect(stored.voidMovementId).not.toBeNull();
    expect(stored.replacementMovementId).not.toBeNull();
    const voidRow = await ctx.owner.movement.findUniqueOrThrow({ where: { id: stored.voidMovementId! } });
    const replacement = await ctx.owner.movement.findUniqueOrThrow({ where: { id: stored.replacementMovementId! } });
    expect(voidRow.editRequestId).toBe(created.body.id);
    expect(replacement.editRequestId).toBe(created.body.id);
    expect(voidRow.createdById).toBe(sm.id);
    // Ruling R7: an approved replacement keeps the original's window start, not the approval's moment.
    const original = await ctx.owner.movement.findUniqueOrThrow({ where: { id: issued.id } });
    expect(replacement.editWindowFrom?.toISOString()).toBe(original.createdAt.toISOString());

    const card = (await get(`/items/${itemId}/card?projectId=${projectId}`, sm.token).expect(200)).body.rows as CardRow[];
    expect(card.find((r) => r.id === issued.id)).toMatchObject({ voided: true });
    expect(card.find((r) => r.id === replacement.id)).toMatchObject({ type: 'ISSUE', voided: false });
  });

  it('a VOID request approved voids the movement', async () => {
    const rec = await oldReceipt();
    const created = await requestVoid(rec.id).expect(201);
    expect(created.body.proposed ?? null).toBeNull();
    await approve(created.body.id).expect(201);
    expect((await ctx.owner.movement.findUniqueOrThrow({ where: { id: rec.id } })).voided).toBe(true);
    expect(await voidRows()).toBe(1);
    expect(await balanceOf()).toBe('0');
    expect((await requestRow(created.body.id)).replacementMovementId).toBeNull();
  });

  it('reject leaves the ledger untouched', async () => {
    const rec = await oldReceipt();
    const created = await requestVoid(rec.id).expect(201);
    const res = await reject(created.body.id, sm.token, 'it is correct').expect(201);
    expect(res.body).toMatchObject({ status: 'REJECTED', decisionNote: 'it is correct' });
    expect(await voidRows()).toBe(0);
    expect(await balanceOf()).toBe('100');
    expect(await auditCount('EDIT_REQUEST_REJECTED')).toBe(1);
    // Decided requests cannot be decided again.
    expect((await approve(created.body.id).expect(409)).body.code).toBe(ERROR_CODES.EDIT_REQUEST_NOT_PENDING);
  });

  it('the requester cancels their pending request; a second user cannot (403)', async () => {
    const rec = await oldReceipt();
    const created = await requestVoid(rec.id).expect(201);
    await cancel(created.body.id, sk2.token).expect(403);
    expect((await requestRow(created.body.id)).status).toBe('PENDING');
    // A manager decides; they do not cancel.
    await cancel(created.body.id, sm.token).expect(403);

    const res = await cancel(created.body.id).expect(201);
    expect(res.body.status).toBe('CANCELLED');
    expect(await auditCount('EDIT_REQUEST_CANCELLED')).toBe(1);
    expect((await cancel(created.body.id).expect(409)).body.code).toBe(ERROR_CODES.EDIT_REQUEST_NOT_PENDING);
  });

  it('a second pending request on one movement is EDIT_REQUEST_PENDING; after rejection a new one is accepted', async () => {
    const rec = await oldReceipt();
    const first = await requestVoid(rec.id).expect(201);
    expect((await requestVoid(rec.id).expect(409)).body.code).toBe(ERROR_CODES.EDIT_REQUEST_PENDING);
    await reject(first.body.id).expect(201);
    await requestVoid(rec.id).expect(201);
  });

  it("a request for someone else's movement is FORBIDDEN", async () => {
    const rec = await oldReceipt(sk2.token);
    expect((await requestVoid(rec.id).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
  });

  it('the API accepts a request inside the 24h window too, so no clock edge strands one (D-021)', async () => {
    const rec = (await post('/movements/receipt', receiptBody(), sk.token).expect(201)).body;
    await requestVoid(rec.id).expect(201);
  });

  it('an already voided target cannot be requested against', async () => {
    const rec = await oldReceipt();
    await post(`/movements/${rec.id}/void`, { reason: 'dup' }, sm.token).expect(201);
    expect((await requestVoid(rec.id).expect(409)).body.code).toBe(ERROR_CODES.MOVEMENT_ALREADY_VOIDED);
  });

  it('the card says a change was requested and offers no second one until it is decided (D-218)', async () => {
    const issued = await oldIssue();
    const onCard = async () => ((await get(`/items/${itemId}/card?projectId=${projectId}`, sk.token).expect(200)).body.rows as { id: string }[]).find((r) => r.id === issued.id);
    expect(await onCard()).toMatchObject({ changeRequested: false, actions: { requestEdit: true } });
    const request = (await requestVoid(issued.id).expect(201)).body;
    expect(await onCard()).toMatchObject({ changeRequested: true, actions: { requestEdit: false } });
    await reject(request.id).expect(201);
    expect(await onCard()).toMatchObject({ changeRequested: false, actions: { requestEdit: true } });
  });

  it('an answer is an alert for its requester alone, until their screen has shown it (D-219)', async () => {
    const decided = async (t: string) => (await get('/alerts?only=counts', t).expect(200)).body.counts.EDIT_REQUESTS_DECIDED as number;
    const seen = (ids: string[], t = sk.token) => post('/edit-requests/seen', { ids }, t);
    const request = (await requestVoid((await oldIssue()).id).expect(201)).body;
    expect(await decided(sk.token)).toBe(0);
    await seen([request.id]).expect(204); // Not decided yet: nothing to have seen.
    await reject(request.id).expect(201);
    expect(await decided(sk.token)).toBe(1);
    expect(await decided(sm.token)).toBe(0);

    // Nobody else can mark it, in this company or another.
    await seen([request.id], sm.token).expect(403);
    const colleague = await ctx.owner.editRequest.update({ where: { id: request.id }, data: { requestedById: sm.id } });
    await seen([request.id]).expect(204);
    expect((await ctx.owner.editRequest.findUniqueOrThrow({ where: { id: colleague.id } })).decisionSeenAt).toBeNull();
    await ctx.owner.editRequest.update({ where: { id: request.id }, data: { requestedById: sk.id } });

    const listed = async () => (await get('/edit-requests', sk.token).expect(200)).body.items[0];
    expect(await listed()).toMatchObject({ id: request.id, decisionNew: true });
    await seen([request.id]).expect(204);
    expect(await decided(sk.token)).toBe(0);
    expect(await listed()).toMatchObject({ decisionNew: false });
  });

  it('an ISSUE that a live return names cannot be requested: MOVEMENT_HAS_DEPENDENTS, no request created', async () => {
    const issued = await oldIssue();
    await post(
      '/movements/return-from-site',
      { projectId, itemId, qty: '2', occurredAt: ago(HOUR), returnReason: 'EXCESS', sourceMovementId: issued.id },
      sk.token,
    ).expect(201);
    const res = await requestVoid(issued.id).expect(409);
    expect(res.body.code).toBe(ERROR_CODES.MOVEMENT_HAS_DEPENDENTS);
    expect(await ctx.owner.editRequest.count({ where: { companyId } })).toBe(0);
  });

  it('an invalid replacement is 422 at submit time', async () => {
    const rec = await oldReceipt();
    const res = await requestCorrect(rec.id, { projectId, itemId, qty: '-3', unitPrice: '800', occurredAt: rec.occurredAt }).expect(422);
    expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    expect(JSON.stringify(res.body.details)).toContain('replacement.qty');
    expect(await ctx.owner.editRequest.count({ where: { companyId } })).toBe(0);
  });

  it('two concurrent approvals: one APPROVED, one EDIT_REQUEST_NOT_PENDING, exactly one VOID row', async () => {
    const rec = await oldReceipt();
    const created = await requestVoid(rec.id).expect(201);

    // Hold the request row so both approvals are parked on it before either reads its status.
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let held!: () => void;
    const holding = new Promise<void>((r) => (held = r));
    const holder = ctx.owner.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "edit_requests" WHERE "id" = ${created.body.id}::uuid FOR UPDATE`;
        held();
        await released;
      },
      { timeout: 20_000 },
    );
    await holding;

    const pending = Promise.all([approve(created.body.id, sm.token).then((r) => r), approve(created.body.id, sm2.token).then((r) => r)]);
    const start = Date.now();
    for (;;) {
      const rows = await ctx.owner.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'
          AND query LIKE '%FROM "edit_requests"%FOR UPDATE%' AND query NOT LIKE '%pg_stat_activity%'`;
      if ((rows[0]?.n ?? 0n) >= 2n) break;
      if (Date.now() - start > 5_000) {
        release();
        await Promise.allSettled([holder, pending]);
        throw new Error('the two approvals never both parked on the request lock');
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    release();
    await holder;
    const results = await pending;

    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.code).toBe(ERROR_CODES.EDIT_REQUEST_NOT_PENDING);
    expect(await voidRows()).toBe(1);
    expect(await balanceOf()).toBe('0');
  });

  it('approving after a direct void is MOVEMENT_ALREADY_VOIDED and the request stays PENDING', async () => {
    const rec = await oldReceipt();
    const created = await requestVoid(rec.id).expect(201);
    await post(`/movements/${rec.id}/void`, { reason: 'dup' }, sm.token).expect(201);

    const res = await approve(created.body.id).expect(409);
    expect(res.body.code).toBe(ERROR_CODES.MOVEMENT_ALREADY_VOIDED);
    expect((await requestRow(created.body.id)).status).toBe('PENDING');
    expect(await voidRows()).toBe(1);
    // The manager can still reject it.
    await reject(created.body.id).expect(201);
  });

  it('an approval that would go negative is INSUFFICIENT_STOCK and the request stays PENDING', async () => {
    const rec = await oldReceipt();
    await post('/movements/issue', issueBody({ qty: '90', occurredAt: ago(DAY) }), sk.token).expect(201);
    const created = await requestVoid(rec.id).expect(201);

    const res = await approve(created.body.id).expect(409);
    expect(res.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
    const stored = await requestRow(created.body.id);
    expect(stored.status).toBe('PENDING');
    expect(stored.decidedById).toBeNull();
    expect(await voidRows()).toBe(0);
    expect(await balanceOf()).toBe('10');
  });

  it('a storekeeper lists only their own requests; an accountant gets 403', async () => {
    const a = await oldReceipt();
    const b = await oldReceipt(sk2.token);
    const mine = await requestVoid(a.id).expect(201);
    await requestVoid(b.id, sk2.token).expect(201);

    const own = (await get('/edit-requests', sk.token).expect(200)).body;
    expect(own.items.map((r: { id: string }) => r.id)).toEqual([mine.body.id]);
    const all = (await get('/edit-requests?status=PENDING', sm.token).expect(200)).body;
    expect(all.items).toHaveLength(2);
    await get('/edit-requests', acc.token).expect(403);

    expect((await get('/edit-requests/pending-count', sm.token).expect(200)).body).toEqual({ count: 2 });
    await get('/edit-requests/pending-count', sk.token).expect(403);
  });

  it('the list refuses a cursor whose date the database cannot hold with 422, never a 500', async () => {
    for (const far of ['+275760-09-13T00:00:00.000Z', '-271821-04-20T00:00:00.000Z', '+010000-01-01T00:00:00.000Z']) {
      const cursor = Buffer.from(JSON.stringify([far, itemId])).toString('base64url');
      const res = await get(`/edit-requests?cursor=${cursor}`, sm.token).expect(422);
      expect(res.body).toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED, details: { fields: [{ path: 'cursor' }] } });
    }
  });

  it('the list refuses a cursor whose id is no uuid with 422, never a 500', async () => {
    for (const id of ['-'.repeat(36), 'a'.repeat(36)]) {
      const cursor = Buffer.from(JSON.stringify([new Date().toISOString(), id])).toString('base64url');
      const res = await get(`/edit-requests?cursor=${cursor}`, sm.token).expect(422);
      expect(res.body).toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED, details: { fields: [{ path: 'cursor' }] } });
    }
  });

  it("cross-tenant: another company's request id is NOT_FOUND on approve", async () => {
    const rec = await oldReceipt();
    const created = await requestVoid(rec.id).expect(201);

    const email = 'founder-b@example.com';
    const signupB = await http()
      .post('/auth/signup')
      .send({ companyName: 'Company B', name: 'Founder B', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    const loginB = await http()
      .post('/auth/login')
      .send({ identifier: email, password: PASSWORD, deviceId: 'device-founder-b' })
      .expect(200);
    const projectB = (await ctx.owner.project.create({ data: { companyId: signupB.body.company.id, name: 'Site B' } })).id;
    const smB = await newUser('STORES_MANAGER', projectB, signupB.body.company.id, loginB.body.accessToken);

    expect((await approve(created.body.id, smB.token).expect(404)).body.code).toBe(ERROR_CODES.NOT_FOUND);
    expect((await requestRow(created.body.id)).status).toBe('PENDING');
  });
});
