import fc from 'fast-check';
import request from 'supertest';
import { ERROR_CODES, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess } from './helpers/tenants';
import { resetEnvCache } from '../src/config/env';
import { WHOLE_LEDGER, ZERO_STATE, replay, replayFrom } from '../src/valuation/replay';
import { toEngine } from '../src/valuation/valuation.service';

const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;
const SEED = 20_261_214;
const RUNS = 60;
/** M24 (D-195): a checkpoint every 3 contributing rows, so most generated ledgers store some. */
const CHECKPOINT_EVERY = 3;

/**
 * The valuation through HTTP under generated histories (M15 Task 14, audit-11 C3). Each run drives one new item's
 * ledger with random receipts (priced and price-pending), issues, voids, corrections, back-dated entries and late
 * prices, through the real routes as a STORES_MANAGER (who back-dates past the limit, voids, corrects and prices any
 * row, so the 24h window and the storekeeper price setting never decide an outcome). Afterwards the stored `unitCost`
 * and `totalValue` of every row the replay values, and the `item_balances` row, must equal a fresh `replay` of the
 * stored ledger; and every refused request must have written nothing.
 *
 * Isolation: one company, signed up once; every run is a NEW item, so a new ledger, and no run reads another's rows.
 * The file truncates once at the start, like every other spec, so the other specs in its shard are unaffected.
 */
describe(`valuation under generated HTTP histories (fast-check, seed ${SEED}, ${RUNS} runs)`, () => {
  let ctx: TestApp;
  let companyId: string;
  let projectId: string;
  let categoryId: string;
  let sm: string;

  const http = () => request(ctx.app.getHttpServer());
  const post = (path: string, body: object) => http().post(path).set('authorization', `Bearer ${sm}`).send(body);
  const patch = (path: string, body: object) => http().patch(path).set('authorization', `Bearer ${sm}`).send(body);

  async function userToken(founderToken: string, role: RoleValue): Promise<string> {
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

  // Jest shares one process across spec files, so the variable is put back in afterAll.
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
    projectId = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;
    sm = await userToken(login.body.accessToken, 'STORES_MANAGER');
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

  /** A non-negative integer count of 10^-dp units as a fixed-point string, so no float is ever sent. */
  const fixed = (units: number, dp: number) => {
    const digits = units.toString().padStart(dp + 1, '0');
    return `${digits.slice(0, -dp)}.${digits.slice(-dp)}`;
  };

  type Op =
    | { kind: 'receipt'; qty: number; price: number | null; halfDaysAgo: number }
    | { kind: 'issue'; qty: number; halfDaysAgo: number }
    | { kind: 'issueAll'; qty: number; price: number }
    | { kind: 'void'; pick: number; receiptOnly: boolean }
    | { kind: 'correct'; pick: number; receiptOnly: boolean; qty: number; price: number | null; halfDaysAgo: number }
    | { kind: 'price'; pick: number; price: number };

  // Quantities 0.001 to 60.000, issues up to 20.000 so more of them fit the balance; prices 0 to 2,000.0000, absent (price pending) one time in three.
  const qty = fc.oneof(fc.integer({ min: 1, max: 999 }), fc.integer({ min: 1, max: 60_000 }));
  const issueQty = fc.oneof(fc.integer({ min: 1, max: 999 }), fc.integer({ min: 1, max: 20_000 }));
  const price = fc.integer({ min: 0, max: 20_000_000 });
  const maybePrice = fc.option(price, { nil: null, freq: 2 });
  // Back-dating up to ten days, in half days, so many rows tie on occurredAt and order by createdAt. A third are dated
  // now, so they land after everything entered before them.
  const halfDaysAgo = fc.oneof({ weight: 1, arbitrary: fc.constant(0) }, { weight: 2, arbitrary: fc.integer({ min: 0, max: 20 }) });
  const op: fc.Arbitrary<Op> = fc.oneof(
    { weight: 4, arbitrary: fc.record({ kind: fc.constant('receipt' as const), qty, price: maybePrice, halfDaysAgo }) },
    { weight: 4, arbitrary: fc.record({ kind: fc.constant('issue' as const), qty: issueQty, halfDaysAgo }) },
    // Issues exactly what is on hand, dated now; a priced receipt dated now follows it, so the balance reaches zero and
    // is received into (the property's "returns to the new receipt's price" shape, through HTTP).
    { weight: 1, arbitrary: fc.record({ kind: fc.constant('issueAll' as const), qty, price }) },
    // Voids and corrections lean toward receipts (`receiptOnly`), and a receipt's correction then goes down to under one
    // bag: once issues have drawn on the receipt, the request writes its VOID, flips the flag and recomputes before
    // the negative check refuses it, so "a refusal wrote nothing" holds only because the transaction rolled back.
    { weight: 3, arbitrary: fc.record({ kind: fc.constant('void' as const), pick: fc.nat(), receiptOnly: fc.boolean() }) },
    {
      weight: 3,
      arbitrary: fc.record({ kind: fc.constant('correct' as const), pick: fc.nat(), receiptOnly: fc.boolean(), qty, price: maybePrice, halfDaysAgo }),
    },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant('price' as const), pick: fc.nat(), price }) },
  );

  /** The domain refusals a generated history may meet. Anything else (a 400, a 403, a 5xx) is a broken run. */
  const EXPECTED_REFUSALS: readonly string[] = [ERROR_CODES.INSUFFICIENT_STOCK, ERROR_CODES.PRICE_NOT_PENDING];

  /** Every column a request could change for this item, as strings, plus its ledger checkpoints and the company's audit count. */
  async function stored(itemId: string) {
    const [rows, balance, audits, checkpoints] = await Promise.all([
      ctx.owner.movement.findMany({ where: { itemId }, orderBy: { id: 'asc' } }),
      ctx.owner.itemBalance.findUnique({ where: { projectId_itemId: { projectId, itemId } } }),
      ctx.owner.auditLog.count({ where: { companyId } }),
      ctx.owner.ledgerCheckpoint.findMany({
        where: { itemId },
        orderBy: [{ occurredAt: 'asc' }, { movementCreatedAt: 'asc' }, { movementId: 'asc' }],
      }),
    ]);
    return {
      rows: rows.map((r) =>
        [r.id, r.type, r.qty.toFixed(3), r.voided, r.pricePending, r.unitPrice?.toFixed(4), r.unitCost?.toFixed(4), r.totalValue?.toFixed(2), r.occurredAt.toISOString()].join(' '),
      ),
      balance: balance && [balance.qty.toFixed(3), balance.avgCost.toFixed(4), balance.value.toFixed(2)].join(' '),
      audits,
      // In ledger order, so a refused request that left a checkpoint behind, or a write that missed one, shows here.
      checkpoints: checkpoints.map((c) => `${c.movementId} ${c.rowsFolded} ${c.qty.toFixed(3)} ${c.avgCost} ${c.pricePendingCount}`),
    };
  }

  interface Tracked {
    id: string;
    type: 'RECEIPT' | 'ISSUE';
    voided: boolean;
  }

  interface WalkedRow {
    id: string;
    unitCost: string | null;
    runningBalance: { qty: string } | null;
  }

  /** Every page of the item's card in this project, `limit` rows a page, following `nextCursor`; the last page's figures. */
  async function walkCard(itemId: string, limit: number) {
    const rows: WalkedRow[] = [];
    let body: { rows: WalkedRow[]; balance: { qty: string }; pricePendingCount: number; nextCursor: string | null };
    let cursor: string | null = null;
    do {
      const query = `projectId=${projectId}&limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      body = (await http().get(`/items/${itemId}/card?${query}`).set('authorization', `Bearer ${sm}`).expect(200)).body;
      rows.push(...body.rows);
      cursor = body.nextCursor;
    } while (cursor !== null);
    return { rows, balance: body.balance, pricePendingCount: body.pricePendingCount };
  }

  /**
   * What the card must show, in ledger order: each row's running quantity from the whole replay as the API writes it
   * (`Decimal#toString`), '-' for a row the replay leaves out, and the replay's unit cost, else the stored one.
   */
  function expectedCard(fresh: ReturnType<typeof replay>, ledger: readonly { id: string; unitCost: { toString(): string } | null }[]): string[] {
    const valued = new Map(fresh.movements.map((m) => [m.id, m]));
    return ledger.map((row) => {
      const v = valued.get(row.id);
      return `${row.id} ${v ? v.balanceQty.toString() : '-'} ${v ? v.unitCost.toString() : (row.unitCost?.toString() ?? null)}`;
    });
  }

  const tally: Record<string, number> = {};
  const count = (key: string) => (tally[key] = (tally[key] ?? 0) + 1);

  it(
    `stores what a fresh replay computes, and a refused request writes nothing (seed ${SEED})`,
    async () => {
      let run = 0;
      await fc.assert(
        fc.asyncProperty(fc.array(op, { minLength: 4, maxLength: 12 }), async (ops) => {
          run += 1;
          const code = `PROP-${run.toString().padStart(4, '0')}`;
          const itemId: string = (await post('/catalog/items', { code, nameEn: code, categoryId, unit: 'bag' }).expect(201)).body.id;
          const base = Date.now();
          const when = (halfDays: number) => new Date(base - halfDays * 12 * HOUR).toISOString();
          const rows: Tracked[] = [];
          const live = () => rows.filter((r) => !r.voided);
          const receipts = () => rows.filter((r) => r.type === 'RECEIPT');

          const queue = [...ops];
          for (let o = queue.shift(); o !== undefined; o = queue.shift()) {
            // Taken before every request, so a refusal can be compared with the state it was refused on.
            const before = await stored(itemId);
            let res: request.Response;
            if (o.kind === 'receipt') {
              res = await post('/movements/receipt', {
                projectId,
                itemId,
                qty: fixed(o.qty, 3),
                occurredAt: when(o.halfDaysAgo),
                ...(o.price === null ? {} : { unitPrice: fixed(o.price, 4) }),
              });
            } else if (o.kind === 'issue') {
              res = await post('/movements/issue', { projectId, itemId, qty: fixed(o.qty, 3), occurredAt: when(o.halfDaysAgo) });
            } else if (o.kind === 'issueAll') {
              const onHand = await ctx.owner.itemBalance.findUnique({ where: { projectId_itemId: { projectId, itemId } } });
              if (onHand === null || !onHand.qty.greaterThan(0)) continue;
              res = await post('/movements/issue', { projectId, itemId, qty: onHand.qty.toFixed(3), occurredAt: when(0) });
            } else if (o.kind === 'void' || o.kind === 'correct') {
              const candidates = o.receiptOnly ? live().filter((r) => r.type === 'RECEIPT') : live();
              if (candidates.length === 0) continue;
              const target = candidates[o.pick % candidates.length]!;
              if (o.kind === 'void') {
                res = await post(`/movements/${target.id}/void`, { reason: 'generated void' });
              } else {
                const replacement = {
                  projectId,
                  itemId,
                  qty: fixed(o.receiptOnly ? 1 + (o.qty % 999) : o.qty, 3),
                  // Dated now, after the issues the receipt covered, which the smaller replacement then cannot cover.
                  occurredAt: when(o.receiptOnly ? 0 : o.halfDaysAgo),
                  ...(target.type === 'RECEIPT' && o.price !== null ? { unitPrice: fixed(o.price, 4) } : {}),
                };
                res = await post(`/movements/${target.id}/correct`, { reason: 'generated correction', replacement });
              }
            } else {
              // Any receipt, priced, pending or voided: a priced or voided one is refused PRICE_NOT_PENDING.
              const candidates = receipts();
              if (candidates.length === 0) continue;
              res = await patch(`/movements/${candidates[o.pick % candidates.length]!.id}/price`, { unitPrice: fixed(o.price, 4) });
            }

            if (res.status === 200 || res.status === 201) {
              count(`${o.kind} accepted`);
              // The positive control: the snapshot sees every accepted write, so an unchanged one after a refusal means
              // something.
              expect(await stored(itemId)).not.toEqual(before);
              if (o.kind === 'receipt' || o.kind === 'issue' || o.kind === 'issueAll') {
                rows.push({ id: res.body.id, type: o.kind === 'receipt' ? 'RECEIPT' : 'ISSUE', voided: false });
                if (o.kind === 'issueAll') queue.unshift({ kind: 'receipt', qty: o.qty, price: o.price, halfDaysAgo: 0 });
              } else if (o.kind === 'void') {
                rows.find((r) => r.id === res.body.void.voidsMovementId)!.voided = true;
              } else if (o.kind === 'correct') {
                rows.find((r) => r.id === res.body.void.voidsMovementId)!.voided = true;
                rows.push({ id: res.body.replacement.id, type: res.body.replacement.type, voided: false });
              }
              continue;
            }
            // A refusal: it must be one a valid history can meet, and must leave everything as it was.
            expect({ op: o.kind, status: res.status, code: res.body.code }).toEqual({
              op: o.kind,
              status: 409,
              code: expect.stringMatching(new RegExp(`^(${EXPECTED_REFUSALS.join('|')})$`)),
            });
            count(`${o.kind} refused ${res.body.code}`);
            expect(await stored(itemId)).toEqual(before);
          }

          // The oracle: a fresh replay of the stored ledger, read in the engine's own order.
          const ledger = await ctx.owner.movement.findMany({
            where: { itemId },
            orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          });
          const fresh = replay(toEngine(ledger));
          const byId = new Map(ledger.map((m) => [m.id, m]));
          expect(fresh.negativeAt).toEqual([]);
          expect(
            fresh.movements.map((m) => {
              const row = byId.get(m.id)!;
              return `${m.id} ${row.unitCost?.toFixed(4)} ${row.totalValue?.toFixed(2)}`;
            }),
          ).toEqual(fresh.movements.map((m) => `${m.id} ${m.unitCost.toFixed(4)} ${m.totalValue.toFixed(2)}`));
          const balance = await ctx.owner.itemBalance.findUnique({ where: { projectId_itemId: { projectId, itemId } } });
          if (ledger.length === 0) {
            expect(balance).toBeNull();
          } else {
            expect([balance!.qty.toFixed(3), balance!.avgCost.toFixed(4), balance!.value.toFixed(2)]).toEqual([
              fresh.qty.toFixed(3),
              fresh.avgCost.toFixed(4),
              fresh.value.toFixed(2),
            ]);
          }
          // M24 (D-195): the stored checkpoints are the whole replay's, every CHECKPOINT_EVERY contributing rows, each
          // with the unrounded average written by toFixed().
          const expected = replayFrom(ZERO_STATE, toEngine(ledger), { ...WHOLE_LEDGER, checkpointEvery: CHECKPOINT_EVERY }).checkpoints;
          expect((await stored(itemId)).checkpoints).toEqual(
            expected.map((c) => `${c.id} ${c.state.rowsFolded} ${c.state.qty.toFixed(3)} ${c.state.avgCost.toFixed()} ${c.state.pricePendingCount}`),
          );
          // M24 Task 6: the card, walked two rows a page from checkpoints, shows the whole replay's running balance and
          // cost on every row, and its closing figures.
          const walked = await walkCard(itemId, 2);
          expect(walked.rows.map((r) => `${r.id} ${r.runningBalance?.qty ?? '-'} ${r.unitCost}`)).toEqual(expectedCard(fresh, ledger));
          expect(walked.balance.qty).toBe(fresh.qty.toString());
          expect(walked.pricePendingCount).toBe(fresh.pricePendingCount);
          count(expected.length > 0 ? 'ledger with checkpoints' : 'ledger without checkpoints');
          count(fresh.pricePendingCount > 0 ? 'ledger provisional' : 'ledger priced');
          // The shapes the run reached. A balance that reached zero and was then received into: a valued row at zero
          // followed by an inbound one. A back-dated row that landed before rows entered earlier: in ledger order,
          // a row entered (createdAt) after a row it sorts ahead of.
          const valued = fresh.movements.map((m) => ({ ...m, direction: byId.get(m.id)!.direction }));
          if (valued.some((m, i) => m.balanceQty.isZero() && valued.slice(i + 1).some((n) => n.direction === 'IN'))) {
            count('zero then received into');
          }
          let latestEntered = 0;
          let backdated = false;
          for (const m of ledger) {
            if (m.createdAt.getTime() < latestEntered) backdated = true;
            latestEntered = Math.max(latestEntered, m.createdAt.getTime());
          }
          if (backdated) count('back-dated before existing rows');
        }),
        // Shrinking over HTTP would outrun the timeout and hide the counterexample: the first failure is reported as is.
        { seed: SEED, numRuns: RUNS, endOnFailure: true },
      );

      process.stdout.write(`valuation property (seed ${SEED}, ${RUNS} runs): ${JSON.stringify(tally)}\n`);
      // Not vacuous: every kind of request was accepted somewhere; every refusal happened, the void and correction ones
      // (which write before they are refused) included; and the run reached both ledger shapes above.
      for (const kind of ['receipt', 'issue', 'issueAll', 'void', 'correct', 'price']) expect(tally[`${kind} accepted`]).toBeGreaterThan(0);
      for (const kind of ['issue', 'void', 'correct']) expect(tally[`${kind} refused ${ERROR_CODES.INSUFFICIENT_STOCK}`]).toBeGreaterThan(0);
      expect(tally[`price refused ${ERROR_CODES.PRICE_NOT_PENDING}`]).toBeGreaterThan(0);
      expect(tally['zero then received into']).toBeGreaterThan(0);
      expect(tally['back-dated before existing rows']).toBeGreaterThan(0);
      expect(tally['ledger with checkpoints']).toBeGreaterThan(0);
    },
    240_000,
  );
});
