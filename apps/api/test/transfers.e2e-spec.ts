import request from 'supertest';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, transferViewSchema, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;

interface CardRow {
  id: string;
  type: string;
  voided: boolean;
  transferId: string | null;
  actions: { void: boolean; correct: boolean; requestEdit: boolean };
}

/** Two-step transfers between projects (HANDOVER section 7.5, D-018, D-022), through HTTP. */
describe('transfers', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectA: string;
  let projectB: string;
  let projectC: string;
  let itemId: string;
  let item2Id: string;
  let founderToken: string;
  let sm: { id: string; token: string };
  let skA: { id: string; token: string };
  let skB: { id: string; token: string };
  let skC: { id: string; token: string };
  let mgmt: { id: string; token: string };

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t: string) => http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const patch = (path: string, body: object, t: string) => http().patch(path).set('authorization', `Bearer ${t}`).send(body);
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

  const receipt = (body: Record<string, unknown> = {}, t = skA.token) =>
    post('/movements/receipt', { projectId: projectA, itemId, qty: '100', unitPrice: '800', occurredAt: ago(10 * HOUR), ...body }, t);
  const dispatch = (body: Record<string, unknown> = {}, t = skA.token) =>
    post(
      '/transfers',
      { fromProjectId: projectA, toProjectId: projectB, occurredAt: ago(5 * HOUR), lines: [{ itemId, qty: '30' }], ...body },
      t,
    );
  const receive = (id: string, lines: { lineId: string; receivedQty: string }[], t = skB.token, occurredAt = ago(4 * HOUR)) =>
    post(`/transfers/${id}/receive`, { occurredAt, lines }, t);
  const cancel = (id: string, t = skA.token, reason = 'sent to the wrong site') => post(`/transfers/${id}/cancel`, { reason }, t);

  /** Every line received in full. */
  const allOf = (transfer: { lines: { id: string; sentQty: string }[] }) =>
    transfer.lines.map((l) => ({ lineId: l.id, receivedQty: l.sentQty }));

  const balanceRow = (projectId: string, item = itemId) =>
    ctx.owner.itemBalance.findUnique({ where: { projectId_itemId: { projectId, itemId: item } } });
  const qtyOf = async (projectId: string, item = itemId) => (await balanceRow(projectId, item))?.qty.toFixed(0) ?? '0';
  const stockBalance = async (projectId: string, t: string, item = itemId) =>
    (await get(`/stock/balance?itemId=${item}&projectId=${projectId}`, t).expect(200)).body as {
      qty: string;
      inTransitQty: string;
    };
  /** The cost stored on a transfer line: no answer carries it (D-211). */
  const lineCost = async (id: string) => (await ctx.owner.transferLine.findUniqueOrThrow({ where: { id } })).unitCost?.toString() ?? null;
  const transferIns = (transferId: string) =>
    ctx.owner.movement.findMany({ where: { type: 'TRANSFER_IN', transferLine: { transferId } } });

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

    // The storekeepers here enter priced receipts on purpose (the valuation is under test), so storekeepers may enter prices (O3, D-106).
    projectA = (await ctx.owner.project.create({ data: { companyId, name: 'Site A', storekeeperCanEnterPrices: true } })).id;
    projectB = (await ctx.owner.project.create({ data: { companyId, name: 'Site B', storekeeperCanEnterPrices: true } })).id;
    projectC = (await ctx.owner.project.create({ data: { companyId, name: 'Site C', storekeeperCanEnterPrices: true } })).id;
    sm = await newUser('STORES_MANAGER', projectA);
    skA = await newUser('STOREKEEPER', projectA);
    skB = await newUser('STOREKEEPER', projectB);
    skC = await newUser('STOREKEEPER', projectC);
    mgmt = await newUser('MANAGEMENT', null);

    const categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }, sm.token).expect(201)).body.id;
    itemId = (await post('/catalog/items', { code: 'CEM-01', nameEn: 'Cement 50kg', categoryId, unit: 'bag' }, sm.token).expect(201))
      .body.id;
    item2Id = (await post('/catalog/items', { code: 'SND-01', nameEn: 'Sand', categoryId, unit: 'm3' }, sm.token).expect(201)).body.id;
  });

  describe('dispatch and receive', () => {
    it('full flow: dispatch 2 lines from A to B; A drops; in-transit shows; B receives one line short; PARTIALLY_RECEIVED at A\'s average; discrepancy = short x unitCost', async () => {
      await receipt().expect(201);
      await receipt({ itemId: item2Id, qty: '50', unitPrice: '10' }).expect(201);

      const sent = await dispatch({
        lines: [
          { itemId, qty: '30' },
          { itemId: item2Id, qty: '20' },
        ],
      }).expect(201);
      // M15 Task 13 (C8, D-129): dispatch, detail, receipt and cancel answers parse strictly with the shared schema.
      transferViewSchema.parse(sent.body);
      expect(sent.body).toMatchObject({
        status: 'DISPATCHED',
        from: { id: projectA, name: 'Site A' },
        to: { id: projectB, name: 'Site B' },
        canReceive: false,
        canCancel: true,
      });
      const line1 = sent.body.lines.find((l: { item: { id: string } }) => l.item.id === itemId);
      const line2 = sent.body.lines.find((l: { item: { id: string } }) => l.item.id === item2Id);
      expect(line1).toMatchObject({ sentQty: '30', receivedQty: null, shortQty: null, shortValue: null });
      expect(line2).toMatchObject({ sentQty: '20', item: { code: 'SND-01', unit: 'm3' } });
      // D-211: the sending project's cost is in no answer; the line and the audit row keep it.
      for (const line of sent.body.lines) expect(line).not.toHaveProperty('unitCost');
      expect(await lineCost(line1.id)).toBe('800');
      expect(await lineCost(line2.id)).toBe('10');
      const dispatched = await ctx.owner.auditLog.findFirstOrThrow({ where: { action: 'TRANSFER_DISPATCHED', entityId: sent.body.id } });
      expect((dispatched.after as { lines: { lineId: string; unitCost: string }[] }).lines).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ lineId: line1.id, unitCost: '800' }),
          expect.objectContaining({ lineId: line2.id, unitCost: '10' }),
        ]),
      );

      expect(await qtyOf(projectA)).toBe('70');
      expect(await qtyOf(projectA, item2Id)).toBe('30');
      // In transit belongs to neither store (section 7.5): reported beside qty, on both sides.
      expect(await stockBalance(projectA, skA.token)).toMatchObject({ qty: '70', inTransitQty: '30' });
      expect(await stockBalance(projectB, skB.token)).toMatchObject({ qty: '0', inTransitQty: '30' });
      expect(await stockBalance(projectC, skC.token)).toMatchObject({ inTransitQty: '0' });
      expect((await get(`/stock/balance?itemId=${itemId}`, mgmt.token).expect(200)).body).toMatchObject({ qty: '70', inTransitQty: '30' });

      const asB = transferViewSchema.parse((await get(`/transfers/${sent.body.id}`, skB.token).expect(200)).body);
      expect(asB).toMatchObject({ canReceive: true, canCancel: false });

      const res = await receive(sent.body.id, [
        { lineId: line1.id, receivedQty: '30' },
        { lineId: line2.id, receivedQty: '15' },
      ]).expect(201);
      transferViewSchema.parse(res.body);
      expect(res.body.status).toBe('PARTIALLY_RECEIVED');
      expect(res.body).toMatchObject({ canReceive: false, canCancel: false, hasDiscrepancy: true, discrepancyValue: '50' });
      expect(res.body.lines.find((l: { id: string }) => l.id === line2.id)).toMatchObject({
        receivedQty: '15',
        shortQty: '5',
        shortValue: '50',
      });
      expect(res.body.lines.find((l: { id: string }) => l.id === line1.id)).toMatchObject({ shortQty: '0', shortValue: '0' });

      const ins = await transferIns(sent.body.id);
      expect(ins).toHaveLength(2);
      const in1 = ins.find((m) => m.itemId === itemId)!;
      expect(in1.projectId).toBe(projectB);
      expect(in1.unitCost!.toString()).toBe('800');
      expect(in1.sourceUnitCost!.toString()).toBe('800');
      const out1 = await ctx.owner.movement.findFirstOrThrow({ where: { type: 'TRANSFER_OUT', transferLineId: line1.id } });
      expect(in1.sourceMovementId).toBe(out1.id);
      expect(in1.createdById).toBe(skB.id);

      expect(await qtyOf(projectB)).toBe('30');
      expect(await qtyOf(projectB, item2Id)).toBe('15');
      expect((await balanceRow(projectB))!.avgCost.toString()).toBe('800');
      expect(await stockBalance(projectA, skA.token)).toMatchObject({ inTransitQty: '0' });

      const list = (await get('/transfers', mgmt.token).expect(200)).body;
      expect(list.items).toHaveLength(1);
      expect(list.items[0]).toMatchObject({
        id: sent.body.id,
        status: 'PARTIALLY_RECEIVED',
        from: { id: projectA, name: 'Site A' },
        to: { id: projectB, name: 'Site B' },
        lineCount: 2,
        hasDiscrepancy: true,
        discrepancyValue: '50',
      });
      expect(list.items[0].receivedAt).not.toBeNull();
    });

    it('full receipt gives RECEIVED and no discrepancy', async () => {
      await receipt().expect(201);
      const sent = (await dispatch().expect(201)).body;
      const res = await receive(sent.id, allOf(sent)).expect(201);
      expect(res.body).toMatchObject({ status: 'RECEIVED', hasDiscrepancy: false, discrepancyValue: '0' });
      expect(await qtyOf(projectB)).toBe('30');
    });

    it('a zero-received line gets receivedQty 0 and no movement', async () => {
      await receipt().expect(201);
      await receipt({ itemId: item2Id, qty: '50', unitPrice: '10' }).expect(201);
      const sent = (
        await dispatch({
          lines: [
            { itemId, qty: '30' },
            { itemId: item2Id, qty: '20' },
          ],
        }).expect(201)
      ).body;
      const line2 = sent.lines.find((l: { item: { id: string } }) => l.item.id === item2Id);
      const res = await receive(
        sent.id,
        sent.lines.map((l: { id: string; sentQty: string }) => ({ lineId: l.id, receivedQty: l.id === line2.id ? '0' : l.sentQty })),
      ).expect(201);
      expect(res.body.status).toBe('PARTIALLY_RECEIVED');
      expect(res.body.lines.find((l: { id: string }) => l.id === line2.id)).toMatchObject({ receivedQty: '0', shortQty: '20', shortValue: '200' });
      expect((await transferIns(sent.id)).map((m) => m.itemId)).toEqual([itemId]);
    });

    it('an inactive item can be dispatched and received', async () => {
      await receipt().expect(201);
      await patch(`/catalog/items/${itemId}`, { active: false }, sm.token).expect(200);
      const sent = (await dispatch().expect(201)).body;
      await receive(sent.id, allOf(sent)).expect(201);
      expect(await qtyOf(projectB)).toBe('30');
    });
  });

  describe('idempotent dispatch (C11, A2)', () => {
    const transferOuts = (transferId: string) =>
      ctx.owner.movement.findMany({ where: { type: 'TRANSFER_OUT', transferLine: { transferId } } });

    it('a replayed dispatch answers 200 with the same transfer and one set of TRANSFER_OUT rows', async () => {
      await receipt().expect(201);
      const clientCommandId = randomUUID();
      const first = await dispatch({ clientCommandId }).expect(201);
      const replay = await dispatch({ clientCommandId }).expect(200);
      expect(replay.body).toEqual(first.body);
      expect(await ctx.owner.transfer.count({ where: { companyId } })).toBe(1);
      expect(await transferOuts(first.body.id)).toHaveLength(1);
      expect(await qtyOf(projectA)).toBe('70');
    });

    it('the id used by another user or for a RECEIPT is SYNC_ID_CONFLICT', async () => {
      await receipt().expect(201);
      const clientCommandId = randomUUID();
      await dispatch({ clientCommandId }).expect(201);
      const otherUser = await dispatch({ clientCommandId }, sm.token).expect(409);
      expect(otherUser.body.code).toBe(ERROR_CODES.SYNC_ID_CONFLICT);

      const asReceipt = randomUUID();
      await receipt({ clientCommandId: asReceipt }).expect(201);
      const reused = await dispatch({ clientCommandId: asReceipt }).expect(409);
      expect(reused.body.code).toBe(ERROR_CODES.SYNC_ID_CONFLICT);
      expect(await ctx.owner.transfer.count({ where: { companyId } })).toBe(1);
    });

    it('a first attempt that failed records nothing: a retry under the same id applies fresh (201), then replays (T10 minor)', async () => {
      const clientCommandId = randomUUID();
      // No stock yet: the first attempt is refused, and its ledger row rolls back with it.
      const refused = await dispatch({ clientCommandId }).expect(409);
      expect(refused.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      expect(await ctx.owner.syncCommand.count({ where: { companyId, id: clientCommandId } })).toBe(0);
      expect(await ctx.owner.transfer.count({ where: { companyId } })).toBe(0);
      await receipt().expect(201);
      const applied = await dispatch({ clientCommandId }).expect(201);
      expect(await ctx.owner.syncCommand.count({ where: { companyId, id: clientCommandId, type: 'TRANSFER_DISPATCH' } })).toBe(1);
      const replay = await dispatch({ clientCommandId }).expect(200);
      expect(replay.body).toEqual(applied.body);
      expect(await transferOuts(applied.body.id)).toHaveLength(1);
      expect(await qtyOf(projectA)).toBe('70');
    });

    it('a multi-line dispatch replays as the same transfer with one TRANSFER_OUT per line (T10 minor)', async () => {
      await receipt().expect(201);
      await receipt({ itemId: item2Id, qty: '50' }).expect(201);
      const clientCommandId = randomUUID();
      const lines = [
        { itemId, qty: '30' },
        { itemId: item2Id, qty: '20' },
      ];
      const first = await dispatch({ clientCommandId, lines }).expect(201);
      expect(first.body.lines).toHaveLength(2);
      const replay = await dispatch({ clientCommandId, lines }).expect(200);
      expect(replay.body).toEqual(first.body);
      expect(await ctx.owner.transfer.count({ where: { companyId } })).toBe(1);
      expect((await transferOuts(first.body.id)).map((m) => m.itemId).sort()).toEqual([itemId, item2Id].sort());
    });

    it('ids in capitals: the same item twice is 422 as in small letters, one line of it is sent, and the command id is one command', async () => {
      await receipt().expect(201);
      const twice = await dispatch({ lines: [{ itemId, qty: '1' }, { itemId: itemId.toUpperCase(), qty: '1' }] }).expect(422);
      expect(twice.body).toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED, details: { fields: [{ path: 'lines', code: 'custom' }] } });
      const x = randomUUID();
      const shouted = { fromProjectId: projectA.toUpperCase(), toProjectId: projectB.toUpperCase(), lines: [{ itemId: itemId.toUpperCase(), qty: '30' }], clientCommandId: x.toUpperCase() };
      const first = await dispatch(shouted).expect(201);
      const replay = await dispatch({ clientCommandId: x }).expect(200);
      expect(replay.body).toEqual(first.body);
      const received = await receive(first.body.id.toUpperCase(), [{ lineId: first.body.lines[0].id.toUpperCase(), receivedQty: '30' }]).expect(201);
      expect(received.body.status).toBe('RECEIVED');
      expect([await qtyOf(projectA), await qtyOf(projectB)]).toEqual(['70', '30']);
    });

    it('without clientCommandId two posts make two transfers (old client)', async () => {
      await receipt().expect(201);
      const a = await dispatch().expect(201);
      const b = await dispatch().expect(201);
      expect(a.body.id).not.toBe(b.body.id);
      expect(await ctx.owner.transfer.count({ where: { companyId } })).toBe(2);
    });
  });

  describe('cancel', () => {
    it('cancel restores A\'s balance and leaves the transfer CANCELLED; the out rows are struck through on A\'s card', async () => {
      await receipt().expect(201);
      const sent = (await dispatch().expect(201)).body;
      expect(await qtyOf(projectA)).toBe('70');

      const res = await cancel(sent.id).expect(201);
      expect(transferViewSchema.parse(res.body)).toMatchObject({ status: 'CANCELLED', cancelReason: 'sent to the wrong site', canReceive: false, canCancel: false });
      expect(res.body.cancelledAt).not.toBeNull();
      expect(await qtyOf(projectA)).toBe('100');
      expect(await stockBalance(projectA, skA.token)).toMatchObject({ qty: '100', inTransitQty: '0' });

      const rows = (await get(`/items/${itemId}/card?projectId=${projectA}`, skA.token).expect(200)).body.rows as CardRow[];
      const out = rows.find((r) => r.type === 'TRANSFER_OUT')!;
      expect(out).toMatchObject({ voided: true, transferId: sent.id, actions: { void: false, correct: false, requestEdit: false } });
      const voidRow = await ctx.owner.movement.findFirstOrThrow({ where: { type: 'VOID', voidsMovementId: out.id } });
      expect(voidRow).toMatchObject({ direction: 'IN', reason: 'sent to the wrong site', projectId: projectA });
      expect(voidRow.occurredAt.toISOString()).toBe(sent.occurredAt);

      // Once cancelled, nothing more happens to it.
      expect((await receive(sent.id, allOf(sent)).expect(409)).body.code).toBe(ERROR_CODES.TRANSFER_NOT_IN_TRANSIT);
      expect((await cancel(sent.id).expect(409)).body.code).toBe(ERROR_CODES.TRANSFER_NOT_IN_TRANSIT);
    });

    it('a received transfer cannot be cancelled', async () => {
      await receipt().expect(201);
      const sent = (await dispatch().expect(201)).body;
      await receive(sent.id, allOf(sent)).expect(201);
      expect((await cancel(sent.id).expect(409)).body.code).toBe(ERROR_CODES.TRANSFER_NOT_IN_TRANSIT);
    });

    it('receive and cancel racing: one wins, the other is TRANSFER_NOT_IN_TRANSIT; never both', async () => {
      await receipt().expect(201);
      const sent = (await dispatch().expect(201)).body;

      // Hold the transfer row so both requests are parked on its lock before either reads its status.
      let release!: () => void;
      const released = new Promise<void>((r) => (release = r));
      let held!: () => void;
      const holding = new Promise<void>((r) => (held = r));
      const holder = ctx.owner.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "transfers" WHERE "id" = ${sent.id}::uuid FOR UPDATE`;
          held();
          await released;
        },
        { timeout: 20_000 },
      );
      await holding;

      const pending = Promise.all([receive(sent.id, allOf(sent)).then((r) => r), cancel(sent.id).then((r) => r)]);
      const start = Date.now();
      for (;;) {
        const rows = await ctx.owner.$queryRaw<{ n: bigint }[]>`
          SELECT count(*) AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'
            AND query LIKE '%FROM "transfers"%FOR UPDATE%' AND query NOT LIKE '%pg_stat_activity%'`;
        if ((rows[0]?.n ?? 0n) >= 2n) break;
        if (Date.now() - start > 5_000) {
          release();
          await Promise.allSettled([holder, pending]);
          throw new Error('receive and cancel never both parked on the transfer lock');
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      release();
      await holder;
      const results = await pending;

      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.code).toBe(ERROR_CODES.TRANSFER_NOT_IN_TRANSIT);
      const status = (await ctx.owner.transfer.findUniqueOrThrow({ where: { id: sent.id } })).status;
      const ins = (await transferIns(sent.id)).length;
      const voids = await ctx.owner.movement.count({ where: { companyId, type: 'VOID' } });
      if (status === 'RECEIVED') {
        expect([ins, voids]).toEqual([1, 0]);
        expect([await qtyOf(projectA), await qtyOf(projectB)]).toEqual(['70', '30']);
      } else {
        expect(status).toBe('CANCELLED');
        expect([ins, voids]).toEqual([0, 1]);
        expect([await qtyOf(projectA), await qtyOf(projectB)]).toEqual(['100', '0']);
      }
    });
  });

  describe('two receives racing (audit-18 B3)', () => {
    it('two receives of one transfer with different clientCommandIds: exactly one 201, the other TRANSFER_NOT_IN_TRANSIT; one receipt only', async () => {
      await receipt().expect(201);
      const sent = (await dispatch().expect(201)).body;

      // Hold the ITEM row (the ledger lock, which receive takes after the transfer row lock) rather than the transfer
      // row: with the transfer lock in place the first receive takes it, reads DISPATCHED and parks on the item while
      // the second parks on the transfer row; without it both read DISPATCHED and park on the item. Either way both are
      // in flight together before either decides, so the outcome below is the transfer lock's, not the scheduler's.
      let release!: () => void;
      const released = new Promise<void>((r) => (release = r));
      let held!: () => void;
      const holding = new Promise<void>((r) => (held = r));
      let holderPid = 0;
      const holder = ctx.owner.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "items" WHERE "id" = ${itemId}::uuid FOR UPDATE`;
          holderPid = (await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`)[0]!.pid;
          held();
          await released;
        },
        { timeout: 20_000 },
      );
      // A holder that fails before it holds rejects here instead of leaving `holding` pending for ever.
      await Promise.race([holding, holder]);

      const receiveOnce = () =>
        post(`/transfers/${sent.id}/receive`, { occurredAt: ago(4 * HOUR), lines: allOf(sent), clientCommandId: randomUUID() }, skB.token).then((r) => r);
      const pending = Promise.all([receiveOnce(), receiveOnce()]);
      let results: Awaited<typeof pending>;
      // The holder is released and both receives settled on every path, so a throw below cannot leave the holder's
      // transaction (and its row lock) open for the next test.
      try {
        // Counted in the database: backends waiting on a lock that the holder is, directly or through another waiter,
        // the reason for (the first receive parks on the item the holder holds, the second on the transfer row the
        // first holds). Any other blocked backend (the pool, another connection) is not counted.
        const start = Date.now();
        for (;;) {
          const rows = await ctx.owner.$queryRaw<{ n: bigint }[]>`
            WITH RECURSIVE waiting(pid) AS (
              SELECT a.pid FROM pg_stat_activity a WHERE pg_blocking_pids(a.pid) @> ARRAY[${holderPid}::int]
              UNION
              SELECT a.pid FROM pg_stat_activity a JOIN waiting w ON pg_blocking_pids(a.pid) @> ARRAY[w.pid]
            )
            SELECT count(*) AS n FROM waiting`;
          if ((rows[0]?.n ?? 0n) >= 2n) break;
          if (Date.now() - start > 5_000) throw new Error('the two receives never both parked behind the holder');
          await new Promise((r) => setTimeout(r, 20));
        }
        release();
        await holder;
        results = await pending;
      } finally {
        release();
        await Promise.allSettled([holder, pending]);
      }

      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.code).toBe(ERROR_CODES.TRANSFER_NOT_IN_TRANSIT);
      expect((await ctx.owner.transfer.findUniqueOrThrow({ where: { id: sent.id } })).status).toBe('RECEIVED');
      expect(await transferIns(sent.id)).toHaveLength(1);
      expect([await qtyOf(projectA), await qtyOf(projectB)]).toEqual(['70', '30']);
      // Only the winner's id is recorded: the refused receive wrote nothing.
      expect(await ctx.owner.syncCommand.count({ where: { companyId, type: 'TRANSFER_RECEIVE' } })).toBe(1);
    });
  });

  describe('the rest of a short transfer (D-239)', () => {
    const rest = (id: string, lines: { lineId: string; qty: string; missingQty?: string }[], t = skB.token, body: Record<string, unknown> = {}) =>
      post(`/transfers/${id}/receive-rest`, { occurredAt: ago(2 * HOUR), lines, ...body }, t);
    const statusOf = async (id: string) => (await ctx.owner.transfer.findUniqueOrThrow({ where: { id } })).status;

    /** 30 sent from A at 800 and `received` of them taken in at B. */
    async function short(received = '20') {
      await receipt().expect(201);
      const sent = (await dispatch().expect(201)).body;
      const lineId = sent.lines[0].id as string;
      const view = (await receive(sent.id, [{ lineId, receivedQty: received }]).expect(201)).body;
      return { id: sent.id as string, lineId, view };
    }

    it('two parts complete it: the missing quantity and value shrink, then it is RECEIVED, and the first receipt stays the record', async () => {
      const { id, lineId, view } = await short();
      expect(view).toMatchObject({ status: 'PARTIALLY_RECEIVED', canReceive: false, canReceiveRest: true, discrepancyValue: '8000' });

      const first = transferViewSchema.parse((await rest(id, [{ lineId, qty: '4' }]).expect(201)).body);
      expect(first).toMatchObject({ status: 'PARTIALLY_RECEIVED', canReceiveRest: true, hasDiscrepancy: true, discrepancyValue: '4800' });
      expect(first.lines[0]).toMatchObject({ sentQty: '30', receivedQty: '24', shortQty: '6', shortValue: '4800' });
      expect(await qtyOf(projectB)).toBe('24');

      const second = transferViewSchema.parse((await rest(id, [{ lineId, qty: '6' }], sm.token, { occurredAt: ago(HOUR) }).expect(201)).body);
      expect(second).toMatchObject({ status: 'RECEIVED', canReceiveRest: false, hasDiscrepancy: false, discrepancyValue: '0' });
      expect(second.lines[0]).toMatchObject({ receivedQty: '30', shortQty: '0', shortValue: '0' });
      expect([second.receivedAt, second.receivedBy]).toEqual([view.receivedAt, view.receivedBy]);

      const ins = await ctx.owner.movement.findMany({ where: { type: 'TRANSFER_IN', transferLineId: lineId }, orderBy: { createdAt: 'asc' } });
      const out = await ctx.owner.movement.findFirstOrThrow({ where: { type: 'TRANSFER_OUT', transferLineId: lineId } });
      expect(ins.map((m) => [m.qty.toFixed(0), m.unitCost!.toString(), m.sourceMovementId, m.createdById])).toEqual([
        ['20', '800', out.id, skB.id],
        ['4', '800', out.id, skB.id],
        ['6', '800', out.id, sm.id],
      ]);
      const b = (await balanceRow(projectB))!;
      expect([b.qty.toFixed(0), b.avgCost.toString(), b.value.toString()]).toEqual(['30', '800', '24000']);
      expect(await qtyOf(projectA)).toBe('70');

      expect((await rest(id, [{ lineId, qty: '1' }]).expect(409)).body).toMatchObject({ code: ERROR_CODES.TRANSFER_NOT_SHORT, details: { status: 'RECEIVED' } });
      const audits = await ctx.owner.auditLog.findMany({ where: { action: 'TRANSFER_REST_RECEIVED', entityId: id }, orderBy: { at: 'asc' } });
      expect(audits.map((a) => a.after)).toEqual([
        expect.objectContaining({ status: 'PARTIALLY_RECEIVED', lines: [{ lineId, itemId, qty: '4', shortQty: '6' }] }),
        expect.objectContaining({ status: 'RECEIVED', lines: [{ lineId, itemId, qty: '6', shortQty: '0' }] }),
      ]);
      // The list and B's card follow.
      expect((await get('/transfers', mgmt.token).expect(200)).body.items[0]).toMatchObject({ status: 'RECEIVED', hasDiscrepancy: false });
      const card = (await get(`/items/${itemId}/card?projectId=${projectB}`, skB.token).expect(200)).body.rows as CardRow[];
      expect(card.filter((r) => r.type === 'TRANSFER_IN').map((r) => r.transferId)).toEqual([id, id, id]);
    });

    it('takes any of the short lines, one that had arrived at zero included; the others stay short', async () => {
      await receipt().expect(201);
      await receipt({ itemId: item2Id, qty: '50', unitPrice: '10' }).expect(201);
      const sent = (await dispatch({ lines: [{ itemId, qty: '30' }, { itemId: item2Id, qty: '20' }] }).expect(201)).body;
      const lineOf = (item: string) => sent.lines.find((l: { item: { id: string } }) => l.item.id === item).id as string;
      await receive(sent.id, [{ lineId: lineOf(itemId), receivedQty: '29' }, { lineId: lineOf(item2Id), receivedQty: '0' }]).expect(201);

      const one = (await rest(sent.id, [{ lineId: lineOf(item2Id), qty: '20' }]).expect(201)).body;
      expect(one).toMatchObject({ status: 'PARTIALLY_RECEIVED', discrepancyValue: '800' });
      expect(await qtyOf(projectB, item2Id)).toBe('20');
      expect((await rest(sent.id, [{ lineId: lineOf(itemId), qty: '1' }]).expect(201)).body.status).toBe('RECEIVED');
    });

    it('a quantity edited after a lost answer is not added to the one that landed', async () => {
      const { id, lineId } = await short();
      await rest(id, [{ lineId, qty: '4', missingQty: '10' }]).expect(201);
      const again = await rest(id, [{ lineId, qty: '5', missingQty: '10' }]).expect(422);
      expect(again.body.details.fields).toEqual([{ path: 'lines.0.qty', code: 'custom' }]);
      expect(await transferIns(id)).toHaveLength(2);
      await rest(id, [{ lineId, qty: '5', missingQty: '6.000' }]).expect(201);
    });

    it('more than is missing is refused and writes nothing; so is a line of another transfer', async () => {
      const { id, lineId } = await short();
      const over = await rest(id, [{ lineId, qty: '10.001' }]).expect(422);
      expect(over.body.details.fields).toEqual([{ path: 'lines.0.qty', code: 'custom' }]);
      await rest(id, [{ lineId, qty: '0' }]).expect(422);
      const other = (await dispatch({ lines: [{ itemId, qty: '5' }] }).expect(201)).body;
      expect((await rest(id, [{ lineId: other.lines[0].id, qty: '1' }]).expect(409)).body.code).toBe(ERROR_CODES.TRANSFER_LINES_MISMATCH);
      expect(await transferIns(id)).toHaveLength(1);
      expect(await qtyOf(projectB)).toBe('20');
      expect(await statusOf(id)).toBe('PARTIALLY_RECEIVED');
    });

    it('a date before the first receipt is refused, and the same instant is taken', async () => {
      const { id, lineId, view } = await short();
      const first = new Date(view.receivedAt as string);
      const early = await rest(id, [{ lineId, qty: '1' }], skB.token, { occurredAt: new Date(first.getTime() - 1).toISOString() }).expect(422);
      expect(early.body.details.fields).toEqual([{ path: 'occurredAt', code: 'custom' }]);
      // A past day is sent as its last millisecond, so both parts of one past day carry the same instant.
      await rest(id, [{ lineId, qty: '1' }], skB.token, { occurredAt: first.toISOString() }).expect(201);
    });

    it('a transfer in transit, or cancelled, has no rest to receive', async () => {
      await receipt().expect(201);
      const sent = (await dispatch().expect(201)).body;
      expect(sent.canReceiveRest).toBe(false);
      const lines = [{ lineId: sent.lines[0].id as string, qty: '1' }];
      expect((await rest(sent.id, lines).expect(409)).body).toMatchObject({ code: ERROR_CODES.TRANSFER_NOT_SHORT, details: { status: 'DISPATCHED' } });
      await cancel(sent.id).expect(201);
      expect((await rest(sent.id, lines).expect(409)).body.code).toBe(ERROR_CODES.TRANSFER_NOT_SHORT);
    });

    it("only the destination's people may: A's storekeeper, C's and management are refused, and the view says so", async () => {
      const { id, lineId } = await short();
      for (const t of [skA.token, skC.token, mgmt.token]) {
        expect((await rest(id, [{ lineId, qty: '1' }], t).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
      }
      const canReceiveRest = async (t: string) => (await get(`/transfers/${id}`, t).expect(200)).body.canReceiveRest as boolean;
      expect([await canReceiveRest(skA.token), await canReceiveRest(mgmt.token), await canReceiveRest(skB.token), await canReceiveRest(sm.token)]).toEqual([false, false, true, true]);
      expect(await qtyOf(projectB)).toBe('20');
    });

    it('an archived destination refuses it and the view does not offer it; after the restore it is received', async () => {
      const { id, lineId } = await short();
      await ctx.owner.subscription.update({ where: { companyId }, data: { planId: 'PROFESSIONAL' } });
      await post(`/projects/${projectB}/archive`, {}, mgmt.token).expect(201);
      expect((await get(`/transfers/${id}`, skB.token).expect(200)).body).toMatchObject({ canReceiveRest: false, toArchived: true });
      expect((await rest(id, [{ lineId, qty: '10' }]).expect(409)).body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
      await post(`/projects/${projectB}/restore`, {}, mgmt.token).expect(201);
      expect((await rest(id, [{ lineId, qty: '10' }]).expect(201)).body).toMatchObject({ status: 'RECEIVED', toArchived: false });
    });

    it('a read-only company is refused', async () => {
      const { id, lineId } = await short();
      await ctx.owner.subscription.update({ where: { companyId }, data: { trialEndsAt: new Date(Date.now() - 24 * HOUR) } });
      expect((await rest(id, [{ lineId, qty: '10' }]).expect(403)).body.code).toBe(ERROR_CODES.SUBSCRIPTION_READ_ONLY);
    });

    it('a replayed clientCommandId answers 200 and receives once; the id of a first receipt is SYNC_ID_CONFLICT', async () => {
      await receipt().expect(201);
      const sent = (await dispatch().expect(201)).body;
      const lineId = sent.lines[0].id as string;
      const receiptId = randomUUID();
      await post(`/transfers/${sent.id}/receive`, { occurredAt: ago(4 * HOUR), lines: [{ lineId, receivedQty: '20' }], clientCommandId: receiptId }, skB.token).expect(201);
      const clientCommandId = randomUUID();
      const first = await rest(sent.id, [{ lineId, qty: '4' }], skB.token, { clientCommandId }).expect(201);
      const replay = await rest(sent.id, [{ lineId, qty: '4' }], skB.token, { clientCommandId }).expect(200);
      expect(replay.body).toEqual(first.body);
      expect(await qtyOf(projectB)).toBe('24');
      expect((await rest(sent.id, [{ lineId, qty: '4' }], skB.token, { clientCommandId: receiptId }).expect(409)).body.code).toBe(ERROR_CODES.SYNC_ID_CONFLICT);
      expect(await ctx.owner.syncCommand.count({ where: { companyId, type: 'TRANSFER_RECEIVE_REST' } })).toBe(1);
    });

    it('two at once for the whole missing quantity: one is received, the other refused, never more than was sent', async () => {
      const { id, lineId } = await short();
      // Hold the transfer row, so both wait on it before either reads what is missing.
      let release!: () => void;
      const released = new Promise<void>((r) => (release = r));
      let held!: () => void;
      const holding = new Promise<void>((r) => (held = r));
      const holder = ctx.owner.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT "id" FROM "transfers" WHERE "id" = ${id}::uuid FOR UPDATE`;
          held();
          await released;
        },
        { timeout: 20_000 },
      );
      await Promise.race([holding, holder]);
      const pending = Promise.all([1, 2].map(() => rest(id, [{ lineId, qty: '10' }]).then((r) => r)));
      let results: Awaited<typeof pending>;
      try {
        const start = Date.now();
        for (;;) {
          const rows = await ctx.owner.$queryRaw<{ n: bigint }[]>`
            SELECT count(*) AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND query LIKE '%FROM "transfers"%FOR UPDATE%' AND query NOT LIKE '%pg_stat_activity%'`;
          if ((rows[0]?.n ?? 0n) >= 2n) break;
          if (Date.now() - start > 5_000) throw new Error('the two receipts never both waited on the transfer');
          await new Promise((r) => setTimeout(r, 20));
        }
        release();
        await holder;
        results = await pending;
      } finally {
        release();
        await Promise.allSettled([holder, pending]);
      }
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.code).toBe(ERROR_CODES.TRANSFER_NOT_SHORT);
      expect(await qtyOf(projectB)).toBe('30');
      expect(await transferIns(id)).toHaveLength(2);
    });

    it("a late price at A re-costs both parts, B's balance and an issue made between them", async () => {
      await receipt({ qty: '100', unitPrice: '800', occurredAt: ago(10 * HOUR) }).expect(201);
      const pendingReceipt = (await receipt({ qty: '100', unitPrice: undefined, occurredAt: ago(9 * HOUR) }).expect(201)).body;
      const sent = (await dispatch({ lines: [{ itemId, qty: '40' }] }).expect(201)).body;
      const lineId = sent.lines[0].id as string;
      await receive(sent.id, [{ lineId, receivedQty: '25' }]).expect(201);
      const issue = (await post('/movements/issue', { projectId: projectB, itemId, qty: '10', occurredAt: ago(3 * HOUR) }, skB.token).expect(201)).body;
      await rest(sent.id, [{ lineId, qty: '10' }]).expect(201);

      // (80,000 + 100,000) / 200 = 900; it was 400 while the price was missing.
      await patch(`/movements/${pendingReceipt.id}/price`, { unitPrice: '1000' }, sm.token).expect(200);
      expect(await lineCost(lineId)).toBe('900');
      const ins = await ctx.owner.movement.findMany({ where: { type: 'TRANSFER_IN', transferLineId: lineId }, orderBy: { createdAt: 'asc' } });
      expect(ins.map((m) => [m.sourceUnitCost!.toString(), m.unitCost!.toString(), m.totalValue!.toString()])).toEqual([
        ['900', '900', '22500'],
        ['900', '900', '9000'],
      ]);
      expect((await ctx.owner.movement.findUniqueOrThrow({ where: { id: issue.id } })).unitCost!.toString()).toBe('900');
      const b = (await balanceRow(projectB))!;
      expect([b.qty.toFixed(0), b.avgCost.toString(), b.value.toString()]).toEqual(['25', '900', '22500']);
      // What is still missing is valued at the new cost as well.
      expect((await get(`/transfers/${sent.id}`, skB.token).expect(200)).body.discrepancyValue).toBe('4500');
    });
  });

  describe('cost propagation (D-018)', () => {
    it('a late price on A\'s pending receipt after B received revalues B\'s TRANSFER_IN, B\'s balance, and an issue B made from it', async () => {
      await receipt({ qty: '100', unitPrice: '800', occurredAt: ago(10 * HOUR) }).expect(201);
      const pendingReceipt = (await receipt({ qty: '100', unitPrice: undefined, occurredAt: ago(9 * HOUR) }).expect(201)).body;
      // 100 @ 800 + 100 pending (enters at zero): the provisional average is 400.
      const sent = (await dispatch({ lines: [{ itemId, qty: '40' }] }).expect(201)).body;
      expect(await lineCost(sent.lines[0].id)).toBe('400');
      await receive(sent.id, allOf(sent)).expect(201);
      const issue = (
        await post('/movements/issue', { projectId: projectB, itemId, qty: '10', occurredAt: ago(3 * HOUR) }, skB.token).expect(201)
      ).body;
      expect(issue.unitCost).toBe('400');

      // The accountant's price arrives at A: the average there becomes (80,000 + 100,000) / 200 = 900.
      await patch(`/movements/${pendingReceipt.id}/price`, { unitPrice: '1000' }, sm.token).expect(200);

      const out = await ctx.owner.movement.findFirstOrThrow({ where: { type: 'TRANSFER_OUT', transferLineId: sent.lines[0].id } });
      expect(out.unitCost!.toString()).toBe('900');
      const line = await ctx.owner.transferLine.findUniqueOrThrow({ where: { id: sent.lines[0].id } });
      expect(line.unitCost!.toString()).toBe('900');
      const [tin] = await transferIns(sent.id);
      expect(tin!.sourceUnitCost!.toString()).toBe('900');
      expect(tin!.unitCost!.toString()).toBe('900');
      expect(tin!.totalValue!.toString()).toBe('36000');

      const issued = await ctx.owner.movement.findUniqueOrThrow({ where: { id: issue.id } });
      expect(issued.unitCost!.toString()).toBe('900');
      expect(issued.totalValue!.toString()).toBe('9000');
      const b = (await balanceRow(projectB))!;
      expect([b.qty.toFixed(0), b.avgCost.toString(), b.value.toString()]).toEqual(['30', '900', '27000']);
    });

    it('a late price keeps an in-transit line\'s unitCost equal to its TRANSFER_OUT', async () => {
      await receipt({ qty: '100', unitPrice: undefined, occurredAt: ago(10 * HOUR) }).expect(201);
      const pendingReceipt = (await ctx.owner.movement.findFirstOrThrow({ where: { type: 'RECEIPT' } })).id;
      const sent = (await dispatch().expect(201)).body;
      expect(await lineCost(sent.lines[0].id)).toBe('0');
      await patch(`/movements/${pendingReceipt}/price`, { unitPrice: '700' }, sm.token).expect(200);
      expect(await lineCost(sent.lines[0].id)).toBe('700');
      const out = await ctx.owner.movement.findFirstOrThrow({ where: { type: 'TRANSFER_OUT', transferLineId: sent.lines[0].id } });
      expect(out.unitCost!.toString()).toBe('700');
    });
  });

  describe('refusals', () => {
    it('dispatch beyond A\'s balance is INSUFFICIENT_STOCK and creates no transfer', async () => {
      await receipt().expect(201);
      const res = await dispatch({ lines: [{ itemId, qty: '150' }] }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      expect(await ctx.owner.transfer.count()).toBe(0);
      expect(await ctx.owner.transferLine.count()).toBe(0);
      expect(await qtyOf(projectA)).toBe('100');
    });

    it('dispatch to the same project is 422; to another company\'s project is NOT_FOUND; to an archived one is PROJECT_ARCHIVED', async () => {
      await receipt().expect(201);
      const same = await dispatch({ toProjectId: projectA }).expect(422);
      expect(same.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);

      const other = await http()
        .post('/auth/signup')
        .send({ companyName: 'Other', name: 'Other', email: 'other@example.com', password: PASSWORD, locale: 'en' })
        .expect(201);
      const foreign = (await ctx.owner.project.create({ data: { companyId: other.body.company.id, name: 'Theirs' } })).id;
      expect((await dispatch({ toProjectId: foreign }).expect(404)).body.code).toBe(ERROR_CODES.NOT_FOUND);

      await ctx.owner.project.update({ where: { id: projectC }, data: { status: 'ARCHIVED' } });
      expect((await dispatch({ toProjectId: projectC }).expect(409)).body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
      expect(await ctx.owner.transfer.count()).toBe(0);
    });

    it('B\'s storekeeper cannot dispatch from A (403) and cannot cancel (403); A\'s storekeeper cannot receive (403)', async () => {
      await receipt().expect(201);
      expect((await dispatch({}, skB.token).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
      const sent = (await dispatch().expect(201)).body;
      expect((await cancel(sent.id, skB.token).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
      expect((await receive(sent.id, allOf(sent), skA.token).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
      // C's storekeeper may not even read it.
      await get(`/transfers/${sent.id}`, skC.token).expect(403);
    });

    it('receive with a missing line is TRANSFER_LINES_MISMATCH; receivedQty > sent is 422; dated before dispatch is 422', async () => {
      await receipt().expect(201);
      await receipt({ itemId: item2Id, qty: '50', unitPrice: '10' }).expect(201);
      const sent = (
        await dispatch({
          lines: [
            { itemId, qty: '30' },
            { itemId: item2Id, qty: '20' },
          ],
        }).expect(201)
      ).body;
      const [first] = allOf(sent);

      const missing = await receive(sent.id, [first!]).expect(409);
      expect(missing.body.code).toBe(ERROR_CODES.TRANSFER_LINES_MISMATCH);

      // The second line of the body is the over-received one, so the path names index 1.
      const [l0, l1] = allOf(sent);
      const over = await receive(sent.id, [l0!, { ...l1!, receivedQty: '21' }]).expect(422);
      expect(over.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect(over.body.details.fields).toEqual([{ path: 'lines.1.receivedQty', code: 'custom' }]);

      const early = await receive(sent.id, allOf(sent), skB.token, ago(6 * HOUR)).expect(422);
      expect(early.body.details.fields).toEqual([{ path: 'occurredAt', code: 'custom' }]);

      expect((await ctx.owner.transfer.findUniqueOrThrow({ where: { id: sent.id } })).status).toBe('DISPATCHED');
      expect(await transferIns(sent.id)).toHaveLength(0);
    });

    it('voiding a TRANSFER_OUT directly is MOVEMENT_NOT_VOIDABLE', async () => {
      await receipt().expect(201);
      const sent = (await dispatch().expect(201)).body;
      const out = await ctx.owner.movement.findFirstOrThrow({ where: { type: 'TRANSFER_OUT', transferLineId: sent.lines[0].id } });
      const res = await post(`/movements/${out.id}/void`, { reason: 'trying it' }, sm.token).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.MOVEMENT_NOT_VOIDABLE);
    });
  });

  describe('archive guard (Review Focus 5)', () => {
    it('archiving A or B with a DISPATCHED transfer is PROJECT_HAS_TRANSFERS_IN_TRANSIT; after receipt it succeeds', async () => {
      await receipt().expect(201);
      const sent = (await dispatch().expect(201)).body;
      for (const id of [projectA, projectB]) {
        const res = await post(`/projects/${id}/archive`, {}, mgmt.token).expect(409);
        expect(res.body.code).toBe(ERROR_CODES.PROJECT_HAS_TRANSFERS_IN_TRANSIT);
      }
      // A project the transfer does not name is unaffected.
      await post(`/projects/${projectC}/archive`, {}, mgmt.token).expect(201);

      await receive(sent.id, allOf(sent)).expect(201);
      await post(`/projects/${projectA}/archive`, {}, mgmt.token).expect(201);
      await post(`/projects/${projectB}/archive`, {}, mgmt.token).expect(201);
    });
  });

  describe('destinations', () => {
    it("a storekeeper of A gets the other active projects (not A, not an archived one, not another company's); B's storekeeper cannot ask for A; an accountant is refused", async () => {
      const archived = (await ctx.owner.project.create({ data: { companyId, name: 'Site D', status: 'ARCHIVED' } })).id;
      const other = await http()
        .post('/auth/signup')
        .send({ companyName: 'Other', name: 'Other', email: 'other@example.com', password: PASSWORD, locale: 'en' })
        .expect(201);
      await ctx.owner.project.create({ data: { companyId: other.body.company.id, name: 'Theirs' } });

      const res = await get(`/transfers/destinations?fromProjectId=${projectA}`, skA.token).expect(200);
      expect(res.body).toEqual([
        { id: projectB, name: 'Site B' },
        { id: projectC, name: 'Site C' },
      ]);
      expect(res.body.map((p: { id: string }) => p.id)).not.toContain(archived);

      expect((await get(`/transfers/destinations?fromProjectId=${projectB}`, skA.token).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
      const acct = await newUser('ACCOUNTANT', projectA);
      await get(`/transfers/destinations?fromProjectId=${projectA}`, acct.token).expect(403);
      await get('/transfers/destinations', skA.token).expect(422);
      // A manager may ask for any source.
      expect((await get(`/transfers/destinations?fromProjectId=${projectB}`, sm.token).expect(200)).body).toHaveLength(2);
    });
  });

  describe('lists', () => {
    it('A\'s storekeeper lists A\'s outgoing; B\'s sees it incoming; C\'s storekeeper sees neither', async () => {
      await receipt().expect(201);
      const sent = (await dispatch().expect(201)).body;
      const ids = async (t: string, query = '') => ((await get(`/transfers${query}`, t).expect(200)).body.items as { id: string }[]).map((r) => r.id);

      expect(await ids(skA.token)).toEqual([sent.id]);
      expect(await ids(skA.token, '?direction=outgoing')).toEqual([sent.id]);
      expect(await ids(skA.token, '?direction=incoming')).toEqual([]);
      expect(await ids(skB.token, '?direction=incoming')).toEqual([sent.id]);
      expect(await ids(skC.token)).toEqual([]);
      expect(await ids(mgmt.token)).toEqual([sent.id]);
      expect(await ids(mgmt.token, `?projectId=${projectC}`)).toEqual([]);
      expect(await ids(mgmt.token, `?projectId=${projectB}&direction=incoming`)).toEqual([sent.id]);
      expect(await ids(mgmt.token, '?status=RECEIVED')).toEqual([]);
      // A scoped role naming another project is refused, not silently re-scoped.
      await get(`/transfers?projectId=${projectA}`, skC.token).expect(403);
    });

    it('pages with a cursor, newest first', async () => {
      await receipt().expect(201);
      const first = (await dispatch({ lines: [{ itemId, qty: '1' }] }).expect(201)).body.id;
      const second = (await dispatch({ lines: [{ itemId, qty: '1' }] }).expect(201)).body.id;
      const page1 = (await get('/transfers?limit=1', mgmt.token).expect(200)).body;
      expect(page1.items.map((r: { id: string }) => r.id)).toEqual([second]);
      const page2 = (await get(`/transfers?limit=1&cursor=${page1.nextCursor}`, mgmt.token).expect(200)).body;
      expect(page2.items.map((r: { id: string }) => r.id)).toEqual([first]);
      expect(page2.nextCursor).toBeNull();
    });

    it('refuses a cursor whose date the database cannot hold with 422, never a 500', async () => {
      for (const far of ['+275760-09-13T00:00:00.000Z', '-271821-04-20T00:00:00.000Z', '+010000-01-01T00:00:00.000Z']) {
        const cursor = Buffer.from(JSON.stringify([far, itemId])).toString('base64url');
        const res = await get(`/transfers?cursor=${cursor}`, mgmt.token).expect(422);
        expect(res.body).toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED, details: { fields: [{ path: 'cursor' }] } });
      }
    });

    it('the list refuses a cursor whose id is no uuid with 422, never a 500', async () => {
      for (const id of ['-'.repeat(36), 'a'.repeat(36)]) {
        const cursor = Buffer.from(JSON.stringify([new Date().toISOString(), id])).toString('base64url');
        const res = await get(`/transfers?cursor=${cursor}`, mgmt.token).expect(422);
        expect(res.body).toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED, details: { fields: [{ path: 'cursor' }] } });
      }
    });
  });

  describe('audit', () => {
    it('writes a row for dispatch, receipt (with discrepancies) and cancel', async () => {
      await receipt().expect(201);
      const a = (await dispatch({ lines: [{ itemId, qty: '30' }] }).expect(201)).body;
      await receive(a.id, [{ lineId: a.lines[0].id, receivedQty: '25' }]).expect(201);
      const b = (await dispatch({ lines: [{ itemId, qty: '10' }] }).expect(201)).body;
      await cancel(b.id).expect(201);

      const rows = await ctx.owner.auditLog.findMany({ where: { companyId, entity: 'Transfer' }, orderBy: { at: 'asc' } });
      expect(rows.map((r) => [r.action, r.entityId])).toEqual([
        ['TRANSFER_DISPATCHED', a.id],
        ['TRANSFER_RECEIVED', a.id],
        ['TRANSFER_DISPATCHED', b.id],
        ['TRANSFER_CANCELLED', b.id],
      ]);
      expect(rows[1]!.after).toMatchObject({
        status: 'PARTIALLY_RECEIVED',
        discrepancies: [{ lineId: a.lines[0].id, itemId, shortQty: '5', shortValue: '4000' }],
      });
      expect(rows[3]!.after).toMatchObject({ reason: 'sent to the wrong site' });
    });
  });
});
