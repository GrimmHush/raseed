import request from 'supertest';
import { ERROR_CODES } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess } from './helpers/tenants';
import { resetEnvCache } from '../src/config/env';
import { WHOLE_LEDGER, ZERO_STATE, replay, replayFrom } from '../src/valuation/replay';
import { toEngine } from '../src/valuation/valuation.service';

const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;
/** A checkpoint every 3 contributing rows, so a ledger of about 12 rows stores several. */
const CHECKPOINT_EVERY = 3;

/**
 * M24 Task 5 (D-195): a write replays from the latest trusted checkpoint before its earliest affected row, not the whole
 * ledger. Every test builds a ledger of about 12 rows through the API at K = 3 and ends with the stored figures, the
 * balance and the stored checkpoints equal to a fresh whole replay (Task 4's format).
 *
 * Which replay ran is seen through a canary: an early row's stored `unitCost` set to 1 by the owner connection before
 * the request. A resumed replay never reads or writes that row, so the 1 survives; a whole replay revalues it.
 */
describe('ledger checkpoints on the write path (M24, D-195)', () => {
  let ctx: TestApp;
  let companyId: string;
  let projectA: string;
  let projectB: string;
  let categoryId: string;
  let sm: string;
  let smUserId: string;
  let items = 0;

  const http = () => request(ctx.app.getHttpServer());
  const post = (path: string, body: object) => http().post(path).set('authorization', `Bearer ${sm}`).send(body);
  const patch = (path: string, body: object) => http().patch(path).set('authorization', `Bearer ${sm}`).send(body);
  const ago = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();
  /** What the tests read off a successful body: a movement's or a transfer's id, and a transfer's lines. */
  type Body = { id: string; lines?: { id: string }[] };
  /** A request that must succeed; its body. */
  async function ok(res: Promise<request.Response>): Promise<Body> {
    const r = await res;
    if (r.status !== 200 && r.status !== 201) throw new Error(`request failed: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  }

  const savedCheckpointEvery = process.env.LEDGER_CHECKPOINT_EVERY;

  beforeAll(async () => {
    process.env.LEDGER_CHECKPOINT_EVERY = String(CHECKPOINT_EVERY);
    resetEnvCache();
    ctx = await createTestApp();
    await resetDb(ctx);
    const email = 'founder@example.com';
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: 'Company', name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    companyId = signup.body.company.id;
    const login = await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: 'device-founder' }).expect(200);
    projectA = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;
    projectB = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
    const user = await ctx.owner.user.create({
      data: {
        companyId,
        homeProjectId: projectA,
        role: 'STORES_MANAGER',
        name: 'Stores manager',
        email: 'sm@example.com',
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    smUserId = user.id;
    sm = forgeAccess(login.body.accessToken, { sub: user.id, role: 'STORES_MANAGER', hpid: projectA, sv: 1, did: 'device-x' });
    categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }).expect(201)).body.id;
  });
  afterAll(async () => {
    try {
      await ctx.close();
    } finally {
      if (savedCheckpointEvery === undefined) delete process.env.LEDGER_CHECKPOINT_EVERY;
      else process.env.LEDGER_CHECKPOINT_EVERY = savedCheckpointEvery;
      resetEnvCache();
    }
  });

  async function newItem(): Promise<string> {
    items += 1;
    const code = `CP-${String(items).padStart(3, '0')}`;
    return (await post('/catalog/items', { code, nameEn: code, categoryId, unit: 'bag' }).expect(201)).body.id;
  }

  /** A receipt (`price` null: price pending) or an issue. */
  type Spec = { in: true; qty: string; price: string | null } | { in: false; qty: string };
  const R = (qty: string, price: string | null): Spec => ({ in: true, qty, price });
  const I = (qty: string): Spec => ({ in: false, qty });

  async function save(itemId: string, spec: Spec, occurredAt: string, projectId = projectA): Promise<string> {
    const body = spec.in
      ? await ok(post('/movements/receipt', { projectId, itemId, qty: spec.qty, occurredAt, ...(spec.price === null ? {} : { unitPrice: spec.price }) }))
      : await ok(post('/movements/issue', { projectId, itemId, qty: spec.qty, occurredAt }));
    return body.id;
  }

  /** The specs saved one an hour, the first `startHoursAgo` hours ago, in order: occurredAt order is entry order. */
  async function build(itemId: string, specs: Spec[], startHoursAgo = 100, projectId = projectA): Promise<string[]> {
    const ids: string[] = [];
    for (const [i, spec] of specs.entries()) ids.push(await save(itemId, spec, ago(startHoursAgo - i), projectId));
    return ids;
  }

  /** Eleven rows, never below zero: at K = 3 the replay stores states after the 3rd, 6th and 9th. */
  const STANDARD: Spec[] = [
    R('100', '10'),
    I('20'),
    R('50', '16'),
    I('30'),
    R('40', '22'),
    I('10'),
    R('30', '25'),
    I('15'),
    R('20', '30'),
    I('5'),
    R('10', '12'),
  ];

  const ledgerOf = (itemId: string, projectId = projectA) =>
    ctx.owner.movement.findMany({ where: { itemId, projectId }, orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] });
  const costOf = async (id: string) => (await ctx.owner.movement.findUniqueOrThrow({ where: { id } })).unitCost?.toFixed(4);

  /** The canary: the row's stored unit cost set to 1, behind the API's back. */
  async function canary(id: string): Promise<void> {
    await ctx.owner.$executeRaw`UPDATE movements SET "unitCost" = 1 WHERE id = ${id}::uuid`;
    expect(await costOf(id)).toBe('1.0000');
  }

  async function storedCheckpoints(itemId: string, projectId = projectA): Promise<string[]> {
    const rows = await ctx.owner.ledgerCheckpoint.findMany({
      where: { itemId, projectId },
      orderBy: [{ occurredAt: 'asc' }, { movementCreatedAt: 'asc' }, { movementId: 'asc' }],
    });
    return rows.map((c) => `${c.movementId} ${c.rowsFolded} ${c.qty.toFixed(3)} ${c.avgCost} ${c.pricePendingCount}`);
  }

  /**
   * The oracle: every valued row (but `skip`, the canary) stores what a fresh whole replay computes, the balance too,
   * the stored checkpoints are the whole replay's at K = 3, and the balance carries both stamps at the same instant
   * (an unequal pair would silently turn the checkpoints off).
   */
  async function expectWholeReplay(itemId: string, projectId = projectA, skip: readonly string[] = []) {
    const ledger = await ledgerOf(itemId, projectId);
    const fresh = replay(toEngine(ledger));
    const byId = new Map(ledger.map((m) => [m.id, m]));
    const valued = fresh.movements.filter((m) => !skip.includes(m.id));
    expect(valued.map((m) => `${m.id} ${byId.get(m.id)!.unitCost?.toFixed(4)} ${byId.get(m.id)!.totalValue?.toFixed(2)}`)).toEqual(
      valued.map((m) => `${m.id} ${m.unitCost.toFixed(4)} ${m.totalValue.toFixed(2)}`),
    );
    const balance = await ctx.owner.itemBalance.findUniqueOrThrow({ where: { projectId_itemId: { projectId, itemId } } });
    expect([balance.qty.toFixed(3), balance.avgCost.toFixed(4), balance.value.toFixed(2)]).toEqual([
      fresh.qty.toFixed(3),
      fresh.avgCost.toFixed(4),
      fresh.value.toFixed(2),
    ]);
    expect(balance.checkpointStamp?.getTime()).toBe(balance.updatedAt.getTime());
    const expected = replayFrom(ZERO_STATE, toEngine(ledger), { ...WHOLE_LEDGER, checkpointEvery: CHECKPOINT_EVERY }).checkpoints;
    expect(await storedCheckpoints(itemId, projectId)).toEqual(
      expected.map((c) => `${c.id} ${c.state.rowsFolded} ${c.state.qty.toFixed(3)} ${c.state.avgCost.toFixed()} ${c.state.pricePendingCount}`),
    );
    return { ledger, fresh, checkpoints: expected };
  }

  /** The stored checkpoints' positions as the rows they follow, by index into `ids`. */
  const checkpointRows = async (itemId: string, ids: string[], projectId = projectA) =>
    (await storedCheckpoints(itemId, projectId)).map((line) => ids.indexOf(line.split(' ')[0]!));

  it('a save after the last checkpoint replays only the rows after it', async () => {
    const itemId = await newItem();
    const ids = await build(itemId, STANDARD);
    await expectWholeReplay(itemId);
    expect(await checkpointRows(itemId, ids)).toEqual([2, 5, 8]);
    await canary(ids[0]!);

    const last = await save(itemId, R('5', '40'), ago(0));

    expect(await costOf(ids[0]!)).toBe('1.0000');
    await expectWholeReplay(itemId, projectA, [ids[0]!]);
    // The 12th contributing row is checkpointed, after the ones the resume kept.
    expect(await checkpointRows(itemId, [...ids, last])).toEqual([2, 5, 8, 11]);
  });

  it('a back-dated receipt replays from the checkpoint before it and rewrites the checkpoints after it', async () => {
    const itemId = await newItem();
    const ids = await build(itemId, STANDARD);
    await canary(ids[0]!);
    const before = await Promise.all(ids.map(costOf));

    // Between the 5th row (96 h ago) and the 6th (95 h ago): the checkpoint before it is the one after the 3rd row.
    const backdated = await save(itemId, R('25', '50'), ago(95.5));

    expect(await costOf(ids[0]!)).toBe('1.0000');
    const { ledger } = await expectWholeReplay(itemId, projectA, [ids[0]!]);
    // The rows after it were revalued: the issues after it leave at a new average.
    const after = await Promise.all(ids.map(costOf));
    expect(after.slice(0, 5)).toEqual(before.slice(0, 5));
    expect(after[7]).not.toBe(before[7]);
    // The checkpoints after the 3rd row moved: the back-dated receipt is now the 6th contributing row.
    expect(ledger.findIndex((m) => m.id === backdated)).toBe(5);
    expect((await storedCheckpoints(itemId))[1]!.startsWith(`${backdated} 6 `)).toBe(true);
  });

  it('a void replays from the checkpoint before its target', async () => {
    const itemId = await newItem();
    const ids = await build(itemId, STANDARD);
    await canary(ids[0]!);
    const before = await costOf(ids[7]!);

    await ok(post(`/movements/${ids[4]}/void`, { reason: 'entered twice' }));

    expect(await costOf(ids[0]!)).toBe('1.0000');
    await expectWholeReplay(itemId, projectA, [ids[0]!]);
    expect(await costOf(ids[7]!)).not.toBe(before);
    // The voided receipt and its VOID contribute nothing, so the 6th contributing row is now the 7th row.
    expect(await checkpointRows(itemId, ids)).toEqual([2, 6, 9]);
  });

  it('a return naming an issue before the checkpoint replays from before that issue', async () => {
    const itemId = await newItem();
    const ids = await build(itemId, STANDARD);
    await canary(ids[0]!);
    const issue = ids[3]!;

    const returned = await ok(
      post('/movements/return-from-site', { projectId: projectA, itemId, qty: '10', occurredAt: ago(0), returnReason: 'EXCESS', sourceMovementId: issue }),
    );

    // The return enters at the issue's cost (D-019), which only a fold that replays the issue can give it.
    expect(await costOf(returned.id)).toBe(await costOf(issue));
    const { fresh } = await expectWholeReplay(itemId, projectA, [ids[0]!]);
    // Not vacuous: the average just before the return is a different number.
    const lastBefore = fresh.movements[fresh.movements.length - 2]!;
    expect(lastBefore.balanceAvgCost.toFixed(4)).not.toBe(await costOf(issue));
    // Resumed from the checkpoint before the issue (after the 3rd row), so the canary at the 1st survives.
    expect(await costOf(ids[0]!)).toBe('1.0000');
  });

  it('a late price on an early pending receipt replays from before it', async () => {
    const itemId = await newItem();
    // The 6th row is a pending receipt, and the 6th contributing row is checkpointed: the checkpoint AT the priced row
    // holds its pending state, so only one strictly before it may be resumed from.
    const specs = STANDARD.map((s, i) => (i === 5 ? R('10', null) : s));
    const ids = await build(itemId, specs);
    expect(await checkpointRows(itemId, ids)).toEqual([2, 5, 8]);
    expect((await storedCheckpoints(itemId))[1]!.endsWith(' 1')).toBe(true);
    await canary(ids[0]!);
    const before = await costOf(ids[7]!);

    await ok(patch(`/movements/${ids[5]}/price`, { unitPrice: '40' }));

    expect(await costOf(ids[0]!)).toBe('1.0000');
    await expectWholeReplay(itemId, projectA, [ids[0]!]);
    expect(await costOf(ids[7]!)).not.toBe(before);
    expect((await storedCheckpoints(itemId)).every((line) => line.endsWith(' 0'))).toBe(true);
  });

  it('a transfer receipt whose source cost moved replays the destination from the TRANSFER_IN', async () => {
    const itemId = await newItem();
    // B: seven rows, then the TRANSFER_IN, then three more; A: a pending receipt, sent to B.
    const early = await build(itemId, STANDARD.slice(0, 7), 100, projectB);
    const pending = await save(itemId, R('50', null), ago(120));
    const sent = await ok(post('/transfers', { fromProjectId: projectA, toProjectId: projectB, occurredAt: ago(60), lines: [{ itemId, qty: '20' }] }));
    await ok(post(`/transfers/${sent.id}/receive`, { occurredAt: ago(50), lines: [{ lineId: sent.lines![0]!.id, receivedQty: '20' }] }));
    const late = await build(itemId, [I('5'), R('10', '12'), I('3')], 40, projectB);
    const transferIn = await ctx.owner.movement.findFirstOrThrow({ where: { transferLineId: sent.lines![0]!.id, type: 'TRANSFER_IN' } });
    const idsB = [...early, transferIn.id, ...late];
    expect(await checkpointRows(itemId, idsB, projectB)).toEqual([2, 5, 8]);
    expect(await costOf(transferIn.id)).toBe('0.0000');
    await canary(idsB[0]!);

    // Pricing A's receipt moves A's TRANSFER_OUT cost; D-018 carries it to B's TRANSFER_IN, and B is replayed from it.
    await ok(patch(`/movements/${pending}/price`, { unitPrice: '30' }));

    expect(await costOf(transferIn.id)).toBe('30.0000');
    expect(await costOf(idsB[0]!)).toBe('1.0000');
    await expectWholeReplay(itemId, projectB, [idsB[0]!]);
    await expectWholeReplay(itemId, projectA);
  });

  it('a balance written without a stamp makes the next save replay the whole ledger', async () => {
    const itemId = await newItem();
    const ids = await build(itemId, STANDARD);
    await canary(ids[0]!);
    // What the previous release's `@updatedAt` write leaves: updatedAt moved, checkpointStamp not.
    await ctx.owner.$executeRaw`UPDATE item_balances SET "updatedAt" = "updatedAt" + interval '1 millisecond' WHERE "itemId" = ${itemId}::uuid`;

    await save(itemId, R('5', '40'), ago(0));

    // Repaired: the whole ledger was replayed, the canary row with it.
    expect(await costOf(ids[0]!)).toBe('10.0000');
    await expectWholeReplay(itemId);
  });

  // M24 final review minor 3: the trust rule through Prisma's own `@updatedAt`, the path any later code that writes the
  // balance with Prisma would take, not a hand-written UPDATE of "updatedAt".
  it('a balance touched through Prisma (@updatedAt) makes the next save replay the whole ledger', async () => {
    const itemId = await newItem();
    const ids = await build(itemId, STANDARD);
    await canary(ids[0]!);
    const where = { projectId_itemId: { projectId: projectA, itemId } };
    const stamped = await ctx.owner.itemBalance.findUniqueOrThrow({ where });
    // The same quantity written back: nothing changes but what @updatedAt sets.
    await ctx.owner.itemBalance.update({ where, data: { qty: stamped.qty } });
    const touched = await ctx.owner.itemBalance.findUniqueOrThrow({ where });
    expect(touched.checkpointStamp?.getTime()).toBe(stamped.checkpointStamp?.getTime());
    expect(touched.updatedAt.getTime()).not.toBe(touched.checkpointStamp?.getTime());

    await save(itemId, R('5', '40'), ago(0));

    // Repaired: the whole ledger was replayed, the canary row with it, and the stamps agree again.
    expect(await costOf(ids[0]!)).toBe('10.0000');
    await expectWholeReplay(itemId);
  });

  // Task 5 minor 2: a refusal judged on the whole ledger names an old negative position that sits BEFORE the checkpoint
  // the window resumed from, in `negativeAt`, and does not count it as added.
  it('a refusal reports an old negative position before the resume checkpoint in negativeAt', async () => {
    const itemId = await newItem();
    // Old history with a negative position, written by the owner as an import of historical rows delivers it:
    // receipt 10, issue 15 (-5), receipt 20 (15). The write path would refuse the issue, so it is not sent through it.
    const raw = (type: 'RECEIPT' | 'ISSUE', qty: string, hoursAgo: number) =>
      ctx.owner.movement.create({
        data: {
          companyId,
          projectId: projectA,
          itemId,
          createdById: smUserId,
          type,
          direction: type === 'RECEIPT' ? 'IN' : 'OUT',
          qty,
          ...(type === 'RECEIPT' ? { unitPrice: '10' } : {}),
          occurredAt: new Date(ago(hoursAgo)),
        },
      });
    const old = [(await raw('RECEIPT', '10', 100)).id, (await raw('ISSUE', '15', 99)).id, (await raw('RECEIPT', '20', 98)).id];
    const oldNegative = old[1]!;
    // Then through the API: running balance 25, 20, 30, 28, 33. The first save replays the whole ledger (no balance row
    // yet), which writes the checkpoints after the 3rd and 6th rows and stamps the balance.
    const api = await build(itemId, [R('10', '10'), I('5'), R('10', '10'), I('2'), R('5', '10')], 97);
    const ids = [...old, ...api];
    expect(await checkpointRows(itemId, ids)).toEqual([2, 5]);
    const balance = await ctx.owner.itemBalance.findUniqueOrThrow({ where: { projectId_itemId: { projectId: projectA, itemId } } });
    expect(balance.checkpointStamp?.getTime()).toBe(balance.updatedAt.getTime());

    // 31 of the 33 on hand passes the door; dated after the 6th row (30 on hand), it reads -1 there. The window resumes
    // from the checkpoint after the 6th row, past the old negative, reads a negative, and the whole ledger is judged.
    const res = await post('/movements/issue', { projectId: projectA, itemId, qty: '31', occurredAt: ago(94.5) });
    expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: ERROR_CODES.INSUFFICIENT_STOCK });
    const details = res.body.details as { negativeAt: string[]; addedAt: string[] };
    expect(details.negativeAt).toContain(oldNegative);
    expect(details.addedAt).not.toContain(oldNegative);
    expect(details.addedAt.length).toBeGreaterThan(0);
  });

  it('an outbound refused on a ledger with checkpoints leaves rows, balance and checkpoints unchanged', async () => {
    const itemId = await newItem();
    // Running balance 10, 5, 15, 3, 4, 2, 3, 103, 102, 112, 110: low around the 7th row, high at the end.
    const ids = await build(itemId, [
      R('10', '10'),
      I('5'),
      R('10', '12'),
      I('12'),
      R('1', '11'),
      I('2'),
      R('1', '10'),
      R('100', '10'),
      I('1'),
      R('10', '10'),
      I('2'),
    ]);
    expect(await checkpointRows(itemId, ids)).toEqual([2, 5, 8]);
    const snapshot = async () => ({
      rows: (await ledgerOf(itemId)).map((m) => `${m.id} ${m.voided} ${m.unitCost?.toFixed(4)} ${m.totalValue?.toFixed(2)}`),
      balance: await ctx.owner.itemBalance.findUniqueOrThrow({ where: { projectId_itemId: { projectId: projectA, itemId } } }),
      checkpoints: await storedCheckpoints(itemId),
    });
    const before = await snapshot();

    // 5 on hand now passes the balance check at the door; dated between the 7th row (3 on hand) and the 8th, it drives
    // the running balance to -2 there. The resumed window reads that negative, so the whole ledger is judged: refused.
    const res = await post('/movements/issue', { projectId: projectA, itemId, qty: '5', occurredAt: ago(93.5) });
    expect({ status: res.status, code: res.body.code }).toEqual({ status: 409, code: ERROR_CODES.INSUFFICIENT_STOCK });

    expect(await snapshot()).toEqual(before);
    await expectWholeReplay(itemId);
  });
});
