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
  inBalance: boolean;
  voidReason: string | null;
  replacedBy: string | null;
  transferId: string | null;
  createdById: string;
  actions: { void: boolean; correct: boolean; requestEdit: boolean };
}

/** Voids and direct corrections under the 24h window (HANDOVER section 7.4, D-020), through HTTP. */
describe('voids and corrections', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectId: string;
  let otherProjectId: string;
  let itemId: string;
  let item2Id: string;
  let founderToken: string;
  let sm: { id: string; token: string };
  let sk: { id: string; token: string };
  let sk2: { id: string; token: string };
  let mgmt: { id: string; token: string };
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

  const receiptBody = (body: Record<string, unknown> = {}) => ({
    projectId,
    itemId,
    qty: '100',
    unitPrice: '800',
    occurredAt: ago(10 * HOUR),
    ...body,
  });
  const issueBody = (body: Record<string, unknown> = {}) => ({ projectId, itemId, qty: '1', occurredAt: ago(5 * HOUR), ...body });

  const receipt = (body: Record<string, unknown> = {}, t = sk.token) => post('/movements/receipt', receiptBody(body), t);
  const issue = (body: Record<string, unknown> = {}, t = sk.token) => post('/movements/issue', issueBody(body), t);
  const voidIt = (id: string, t = sk.token, reason = 'entered twice') => post(`/movements/${id}/void`, { reason }, t);
  const correct = (id: string, replacement: unknown, t = sk.token, reason = 'wrong quantity') =>
    post(`/movements/${id}/correct`, { reason, replacement }, t);

  /**
   * Ages a row's server timestamp: the 24h window runs from createdAt (section 7.4), never occurredAt -- or, on a
   * correction's replacement, from editWindowFrom, the first entry's createdAt (ruling R7).
   */
  const age = (id: string, ms: number) =>
    ctx.owner.movement.update({ where: { id }, data: { createdAt: new Date(Date.now() - ms) } });

  const balanceOf = async (item = itemId) =>
    (await ctx.owner.itemBalance.findUnique({ where: { projectId_itemId: { projectId, itemId: item } } }))?.qty.toFixed(0) ?? '0';
  const movementRow = (id: string) => ctx.owner.movement.findUniqueOrThrow({ where: { id } });
  const voidRows = () => ctx.owner.movement.count({ where: { companyId, type: 'VOID' } });
  const cardRows = async (t: string): Promise<CardRow[]> =>
    (await get(`/items/${itemId}/card?projectId=${projectId}`, t).expect(200)).body.rows as CardRow[];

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

    // This spec is about voids and corrections, and its storekeeper enters priced receipts (and corrects a price),
    // so its project lets storekeepers enter prices (O3, D-106). "a price in a storekeeper correction" turns it off.
    projectId = (await ctx.owner.project.create({ data: { companyId, name: 'Site A', storekeeperCanEnterPrices: true } })).id;
    otherProjectId = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
    sm = await newUser('STORES_MANAGER', projectId);
    sk = await newUser('STOREKEEPER', projectId);
    sk2 = await newUser('STOREKEEPER', projectId);
    mgmt = await newUser('MANAGEMENT', null);
    acc = await newUser('ACCOUNTANT', projectId);

    const categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }, sm.token).expect(201)).body.id;
    itemId = (await post('/catalog/items', { code: 'CEM-01', nameEn: 'Cement 50kg', categoryId, unit: 'bag' }, sm.token).expect(201))
      .body.id;
    item2Id = (await post('/catalog/items', { code: 'CEM-02', nameEn: 'Cement 25kg', categoryId, unit: 'bag' }, sm.token).expect(201))
      .body.id;
  });

  describe('void', () => {
    it('the creator voids their own receipt within 24h; the balance and the card reflect it, struck through with the reason', async () => {
      const rec = (await receipt().expect(201)).body;
      expect(await balanceOf()).toBe('100');

      const res = await voidIt(rec.id, sk.token, 'wrong delivery note').expect(201);
      expect(res.body.void).toMatchObject({
        type: 'VOID',
        direction: 'OUT',
        qty: '100',
        reason: 'wrong delivery note',
        voidsMovementId: rec.id,
        // The pair cancels in place: the VOID sits at the target's own business date.
        occurredAt: rec.occurredAt,
        projectId,
        itemId,
      });
      expect(await balanceOf()).toBe('0');
      expect((await movementRow(rec.id)).voided).toBe(true);
      expect((await movementRow(res.body.void.id)).createdById).toBe(sk.id);

      const rows = await cardRows(sk.token);
      const target = rows.find((r) => r.id === rec.id)!;
      expect(target).toMatchObject({ voided: true, inBalance: false, voidReason: 'wrong delivery note', createdById: sk.id });
      expect(target.actions).toEqual({ void: false, correct: false, requestEdit: false });
      const voidRow = rows.find((r) => r.id === res.body.void.id)!;
      expect(voidRow).toMatchObject({ type: 'VOID', inBalance: false });
      expect(voidRow.actions).toEqual({ void: false, correct: false, requestEdit: false });
    });

    it("after 24h the creator's void is EDIT_WINDOW_CLOSED", async () => {
      const rec = (await receipt().expect(201)).body;
      await age(rec.id, DAY + 1_000);

      const res = await voidIt(rec.id).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.EDIT_WINDOW_CLOSED);
      expect(await voidRows()).toBe(0);
      expect((await movementRow(rec.id)).voided).toBe(false);
    });

    it('a stores manager voids a week-old movement', async () => {
      const rec = (await receipt().expect(201)).body;
      await age(rec.id, 7 * DAY);
      await voidIt(rec.id, sm.token).expect(201);
      expect(await balanceOf()).toBe('0');
    });

    it('MANAGEMENT voids directly (section 7.4) but may not correct (ruling R3)', async () => {
      const rec = (await receipt().expect(201)).body;
      await age(rec.id, 7 * DAY);
      const fix = await correct(rec.id, receiptBody({ qty: '90' }), mgmt.token).expect(403);
      expect(fix.body.code).toBe(ERROR_CODES.FORBIDDEN);
      await voidIt(rec.id, mgmt.token).expect(201);
      expect(await balanceOf()).toBe('0');
    });

    it("another storekeeper, or an accountant, may not void someone else's movement", async () => {
      const rec = (await receipt().expect(201)).body;
      expect((await voidIt(rec.id, sk2.token).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
      expect((await voidIt(rec.id, acc.token).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
      expect(await voidRows()).toBe(0);
    });

    it("a storekeeper of another project cannot reach the movement at all", async () => {
      const other = await newUser('STOREKEEPER', otherProjectId);
      const rec = (await receipt().expect(201)).body;
      expect((await voidIt(rec.id, other.token).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
    });

    it('a movement that does not exist is NOT_FOUND', async () => {
      const res = await voidIt('00000000-0000-4000-8000-000000000000', sm.token).expect(404);
      expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('voiding a receipt whose stock was issued is INSUFFICIENT_STOCK and writes nothing', async () => {
      const rec = (await receipt().expect(201)).body;
      await issue({ qty: '90' }).expect(201);

      const res = await voidIt(rec.id).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      expect(await voidRows()).toBe(0);
      expect((await movementRow(rec.id)).voided).toBe(false);
      expect(await balanceOf()).toBe('10');
      expect(await ctx.owner.auditLog.count({ where: { companyId, action: 'MOVEMENT_VOIDED' } })).toBe(0);
    });

    it('a second void is MOVEMENT_ALREADY_VOIDED; voiding a VOID is MOVEMENT_NOT_VOIDABLE', async () => {
      const rec = (await receipt().expect(201)).body;
      const v = (await voidIt(rec.id).expect(201)).body.void;

      expect((await voidIt(rec.id, sm.token).expect(409)).body.code).toBe(ERROR_CODES.MOVEMENT_ALREADY_VOIDED);
      expect((await voidIt(v.id, sm.token).expect(409)).body.code).toBe(ERROR_CODES.MOVEMENT_NOT_VOIDABLE);
      expect(await voidRows()).toBe(1);
    });

    it('voiding an issue with a live return is MOVEMENT_HAS_DEPENDENTS, and correcting it is too', async () => {
      await receipt().expect(201);
      const iss = (await issue({ qty: '60' }).expect(201)).body;
      const ret = (
        await post(
          '/movements/return-from-site',
          { projectId, itemId, qty: '10', occurredAt: ago(HOUR), returnReason: 'EXCESS', sourceMovementId: iss.id },
          sk.token,
        ).expect(201)
      ).body;

      expect((await voidIt(iss.id).expect(409)).body.code).toBe(ERROR_CODES.MOVEMENT_HAS_DEPENDENTS);
      // A correction voids the original, and the return would silently lose its cost source (D-019).
      expect((await correct(iss.id, issueBody({ qty: '50' })).expect(409)).body.code).toBe(
        ERROR_CODES.MOVEMENT_HAS_DEPENDENTS,
      );

      // Void the return first, and the issue is free.
      await voidIt(ret.id).expect(201);
      await voidIt(iss.id).expect(201);
      expect(await balanceOf()).toBe('100');
    });

    it("voiding a voided receipt's late price: setPrice is still PRICE_NOT_PENDING", async () => {
      const rec = (await receipt({ unitPrice: undefined }).expect(201)).body;
      expect(rec.pricePending).toBe(true);
      await voidIt(rec.id).expect(201);

      const res = await http()
        .patch(`/movements/${rec.id}/price`)
        .set('authorization', `Bearer ${sm.token}`)
        .send({ unitPrice: '800' })
        .expect(409);
      expect(res.body.code).toBe(ERROR_CODES.PRICE_NOT_PENDING);
    });

    it('two concurrent voids of one movement: exactly one succeeds', async () => {
      const rec = (await receipt().expect(201)).body;

      // Hold the item row so both requests read the target as live BEFORE either takes the
      // ledger lock; only the re-read under the lock can then tell them apart.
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

      const pending = Promise.all([voidIt(rec.id, sm.token).then((r) => r), voidIt(rec.id, sk.token).then((r) => r)]);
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
          throw new Error('the two voids never both parked on the ledger lock');
        }
        await new Promise((r) => setTimeout(r, 20));
      }
      release();
      await holder;
      const results = await pending;

      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)!.body.code).toBe(ERROR_CODES.MOVEMENT_ALREADY_VOIDED);
      expect(await voidRows()).toBe(1);
      expect(await balanceOf()).toBe('0');
    });
  });

  describe('correct', () => {
    it('correcting that receipt from 100 to 95 succeeds; correcting it to 80 is INSUFFICIENT_STOCK', async () => {
      const rec = (await receipt().expect(201)).body;
      await issue({ qty: '90' }).expect(201);

      // 80 cannot cover the 90 already issued: refused on the request's final state, nothing written.
      const refused = await correct(rec.id, receiptBody({ qty: '80', occurredAt: rec.occurredAt })).expect(409);
      expect(refused.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      expect(await voidRows()).toBe(0);
      expect((await movementRow(rec.id)).voided).toBe(false);
      expect(await balanceOf()).toBe('10');

      // The void alone would go negative; with its replacement the final ledger does not.
      const res = await correct(rec.id, receiptBody({ qty: '95', occurredAt: rec.occurredAt })).expect(201);
      expect(res.body.void).toMatchObject({ type: 'VOID', voidsMovementId: rec.id, qty: '100' });
      expect(res.body.replacement).toMatchObject({ type: 'RECEIPT', qty: '95', replacesMovementId: rec.id, unitCost: '800' });
      expect(await balanceOf()).toBe('5');
      expect((await movementRow(res.body.replacement.id)).createdById).toBe(sk.id);

      const target = (await cardRows(sk.token)).find((r) => r.id === rec.id)!;
      expect(target).toMatchObject({ voided: true, replacedBy: res.body.replacement.id, voidReason: 'wrong quantity' });
    });

    it("fixing a same-day receipt's price at its ORIGINAL instant succeeds; restamped as now it would land after the issue it covers", async () => {
      const rec = (await receipt({ occurredAt: ago(3 * HOUR) }).expect(201)).body;
      await issue({ qty: '90', occurredAt: ago(HOUR) }).expect(201);

      // What the web client used to send for a movement dated today: "now", after the 90 issued an hour ago.
      const moved = await correct(rec.id, receiptBody({ unitPrice: '850', occurredAt: ago() }), sk.token, 'wrong price').expect(409);
      expect(moved.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      expect(await voidRows()).toBe(0);

      const res = await correct(rec.id, receiptBody({ unitPrice: '850', occurredAt: rec.occurredAt }), sk.token, 'wrong price').expect(201);
      expect(res.body.replacement).toMatchObject({ type: 'RECEIPT', qty: '100', unitPrice: '850', occurredAt: rec.occurredAt });
      expect(await balanceOf()).toBe('10');
    });

    // Ruling R1: the replacement skips the per-row balance compare, because the void restores stock the cached
    // balance row does not show until the recompute. These fail if CorrectionsService stops passing skipBalanceGuard.
    it('R1: an issue of all 100 corrected down to 90 on the same item succeeds (balance 10)', async () => {
      await receipt().expect(201);
      const iss = (await issue({ qty: '100' }).expect(201)).body;
      expect(await balanceOf()).toBe('0');
      await correct(iss.id, issueBody({ qty: '90' })).expect(201);
      expect(await balanceOf()).toBe('10');
    });

    it('R1: an issue of 95 corrected up to 98 succeeds (balance 2), though the cached 5 is below 98', async () => {
      await receipt().expect(201);
      const iss = (await issue({ qty: '95' }).expect(201)).body;
      await correct(iss.id, issueBody({ qty: '98' })).expect(201);
      expect(await balanceOf()).toBe('2');
    });

    it('correcting an issue onto a different item moves the quantity between both ledgers', async () => {
      await receipt().expect(201);
      await receipt({ itemId: item2Id }).expect(201);
      const iss = (await issue({ qty: '30' }).expect(201)).body;
      expect(await balanceOf()).toBe('70');

      const res = await correct(iss.id, issueBody({ itemId: item2Id, qty: '30', block: 'B2' })).expect(201);
      expect(res.body.replacement).toMatchObject({ itemId: item2Id, qty: '30', block: 'B2', replacesMovementId: iss.id });
      expect(res.body.void).toMatchObject({ itemId, direction: 'IN', qty: '30' });
      expect(await balanceOf()).toBe('100');
      expect(await balanceOf(item2Id)).toBe('70');
    });

    it('a replacement keeps the project: another projectId is VALIDATION_FAILED on replacement.projectId', async () => {
      const rec = (await receipt().expect(201)).body;
      const res = await correct(rec.id, receiptBody({ projectId: otherProjectId }), sm.token).expect(422);
      expect(res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect(res.body.details.fields).toEqual([{ path: 'replacement.projectId', code: 'custom' }]);
      expect(await voidRows()).toBe(0);
    });

    it('a missing or invalid replacement is VALIDATION_FAILED with paths under replacement', async () => {
      const rec = (await receipt().expect(201)).body;

      const missing = await post(`/movements/${rec.id}/correct`, { reason: 'wrong quantity' }, sk.token).expect(422);
      expect(missing.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect(missing.body.details.fields.map((f: { path: string }) => f.path)).toEqual(['replacement']);

      const bad = await correct(rec.id, receiptBody({ qty: '-5' })).expect(422);
      expect(bad.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      // The decimal schema may raise more than one issue on the field; every one points under replacement.
      expect([...new Set(bad.body.details.fields.map((f: { path: string }) => f.path))]).toEqual(['replacement.qty']);
      expect(await voidRows()).toBe(0);
    });

    it("after 24h the creator's correction is EDIT_WINDOW_CLOSED, and another storekeeper's is FORBIDDEN", async () => {
      const rec = (await receipt().expect(201)).body;
      expect((await correct(rec.id, receiptBody({ qty: '90' }), sk2.token).expect(403)).body.code).toBe(ERROR_CODES.FORBIDDEN);
      await age(rec.id, DAY);
      expect((await correct(rec.id, receiptBody({ qty: '90' })).expect(403)).body.code).toBe(ERROR_CODES.EDIT_WINDOW_CLOSED);
      expect(await voidRows()).toBe(0);
    });

    it("R7: correcting at hour 23 does not restart the window; the replacement's window still closes at the original's 24h", async () => {
      const rec = (await receipt().expect(201)).body;
      await age(rec.id, 23 * HOUR);
      const original = await movementRow(rec.id);

      const first = await correct(rec.id, receiptBody({ qty: '95', occurredAt: rec.occurredAt })).expect(201);
      const replacementId = first.body.replacement.id as string;
      const replacement = await movementRow(replacementId);
      // A fresh row, but the window starts where the movement was first entered.
      expect(Date.now() - replacement.createdAt.getTime()).toBeLessThan(HOUR);
      expect(replacement.editWindowFrom?.toISOString()).toBe(original.createdAt.toISOString());

      // Still inside the original's 24h: the creator may correct the correction.
      const within = (await cardRows(sk.token)).find((r) => r.id === replacementId)!;
      expect(within.actions).toEqual({ void: true, correct: true, requestEdit: false });

      // Two hours pass: the original entry is now 25h old, the replacement's own createdAt still minutes old.
      await ctx.owner.movement.update({ where: { id: replacementId }, data: { editWindowFrom: new Date(Date.now() - 25 * HOUR) } });
      const closed = (await cardRows(sk.token)).find((r) => r.id === replacementId)!;
      expect(closed.actions).toEqual({ void: false, correct: false, requestEdit: true });
      const refused = await correct(replacementId, receiptBody({ qty: '90', occurredAt: rec.occurredAt })).expect(403);
      expect(refused.body.code).toBe(ERROR_CODES.EDIT_WINDOW_CLOSED);
      expect((await voidIt(replacementId).expect(403)).body.code).toBe(ERROR_CODES.EDIT_WINDOW_CLOSED);

      // A stores manager's correction of that replacement carries the same start forward, not the replacement's createdAt.
      const second = await correct(replacementId, receiptBody({ qty: '90', occurredAt: rec.occurredAt }), sm.token).expect(201);
      const third = await movementRow(second.body.replacement.id);
      expect(third.editWindowFrom?.toISOString()).toBe((await movementRow(replacementId)).editWindowFrom?.toISOString());
    });

    it('a corrected return still obeys the return-source rules, counting its own quantity as freed', async () => {
      await receipt().expect(201);
      const iss = (await issue({ qty: '60' }).expect(201)).body;
      const retBody = { projectId, itemId, qty: '10', occurredAt: ago(HOUR), returnReason: 'EXCESS', sourceMovementId: iss.id };
      const ret = (await post('/movements/return-from-site', retBody, sk.token).expect(201)).body;

      const over = await correct(ret.id, { ...retBody, qty: '61' }).expect(409);
      expect(over.body.code).toBe(ERROR_CODES.RETURN_EXCEEDS_ISSUED);
      expect(await voidRows()).toBe(0);

      const res = await correct(ret.id, { ...retBody, qty: '60' }).expect(201);
      expect(res.body.replacement).toMatchObject({ type: 'RETURN_FROM_SITE', qty: '60', sourceMovementId: iss.id });
      expect(await balanceOf()).toBe('100');
    });

    it('a VOID cannot be corrected', async () => {
      const rec = (await receipt().expect(201)).body;
      const v = (await voidIt(rec.id).expect(201)).body.void;
      expect((await correct(v.id, receiptBody(), sm.token).expect(409)).body.code).toBe(ERROR_CODES.MOVEMENT_NOT_VOIDABLE);
    });
  });

  /**
   * Owner ruling O3 (D-106) on a correction: with `storekeeperCanEnterPrices` off, a STOREKEEPER's RECEIPT
   * replacement is refused only when its price differs from the one stored on the receipt it replaces. Re-sending
   * the accountant's price unchanged with a new quantity is not entering a price.
   */
  describe('a price in a storekeeper correction', () => {
    /** A receipt the storekeeper entered unpriced and the accountant then priced at 800. */
    async function pricedByAccountant(): Promise<string> {
      await ctx.owner.project.update({ where: { id: projectId }, data: { storekeeperCanEnterPrices: false } });
      const rec = (await receipt({ unitPrice: undefined }).expect(201)).body;
      await http().patch(`/movements/${rec.id}/price`).set('authorization', `Bearer ${acc.token}`).send({ unitPrice: '800' }).expect(200);
      return rec.id as string;
    }

    it('a storekeeper quantity correction that re-sends the stored price is accepted', async () => {
      const id = await pricedByAccountant();
      const res = await correct(id, receiptBody({ qty: '90', unitPrice: '800.0000' })).expect(201);
      expect(res.body.replacement).toMatchObject({ qty: '90', unitPrice: '800', pricePending: false });
    });

    it('a storekeeper quantity correction with a different price is refused', async () => {
      const id = await pricedByAccountant();
      const res = await correct(id, receiptBody({ qty: '90', unitPrice: '850' })).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.PRICE_NOT_ALLOWED);
      expect(res.body.details).toEqual({ projectId });
      expect(await voidRows()).toBe(0);
      expect((await movementRow(id)).voided).toBe(false);
    });

    it('a storekeeper correction that changes the item and re-sends the stored price is refused: the price was per unit of the old item', async () => {
      const id = await pricedByAccountant();
      const res = await correct(id, receiptBody({ itemId: item2Id, unitPrice: '800' })).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.PRICE_NOT_ALLOWED);
      expect(await voidRows()).toBe(0);
      // Control: the same item change without a price is accepted, and the replacement waits for one.
      const ok = await correct(id, receiptBody({ itemId: item2Id, unitPrice: undefined })).expect(201);
      expect(ok.body.replacement).toMatchObject({ itemId: item2Id, unitPrice: null, pricePending: true });
    });

    it('a storekeeper correction that prices a price-pending receipt is refused, zero included', async () => {
      await ctx.owner.project.update({ where: { id: projectId }, data: { storekeeperCanEnterPrices: false } });
      const rec = (await receipt({ unitPrice: undefined }).expect(201)).body;
      expect((await correct(rec.id, receiptBody({ unitPrice: '0' })).expect(403)).body.code).toBe(ERROR_CODES.PRICE_NOT_ALLOWED);
      expect(await voidRows()).toBe(0);
    });

    it('a storekeeper correction that sends no price is accepted, and the replacement waits for a price', async () => {
      const id = await pricedByAccountant();
      const res = await correct(id, receiptBody({ qty: '90', unitPrice: undefined })).expect(201);
      expect(res.body.replacement).toMatchObject({ qty: '90', unitPrice: null, pricePending: true });
    });

    it('a stores manager correction with a different price is accepted whatever the setting', async () => {
      const id = await pricedByAccountant();
      const res = await correct(id, receiptBody({ qty: '90', unitPrice: '850' }), sm.token).expect(201);
      expect(res.body.replacement).toMatchObject({ unitPrice: '850' });
    });
  });

  /**
   * D-037: inside a stretch that was already negative, a correction's replacement may take over its target's
   * position if it leaves the balance there no lower than the target did. No HTTP path writes a negative ledger
   * (D-016 refuses it), so the history is written through the admin connection into this spec's company, with
   * a matching `item_balances` row. Every row is a week old or less, and the correcting user is the stores
   * manager, who has neither the 24h window nor the back-date limit.
   */
  describe('inside a negative stretch (D-037)', () => {
    /** One raw row per [type, qty, days ago], ordered by `createdAt` as they are listed; returns their ids. */
    async function writeHistory(rows: readonly ['RECEIPT' | 'ISSUE', string, number][], finalQty: string) {
      const ids: string[] = [];
      for (const [i, [type, qty, daysAgo]] of rows.entries()) {
        const row = await ctx.owner.movement.create({
          data: {
            companyId,
            projectId,
            itemId,
            type,
            direction: type === 'RECEIPT' ? 'IN' : 'OUT',
            qty,
            unitPrice: type === 'RECEIPT' ? '800' : null,
            occurredAt: new Date(Date.now() - daysAgo * DAY),
            createdAt: new Date(Date.now() - (rows.length - i) * HOUR),
            createdById: sm.id,
          },
        });
        ids.push(row.id);
      }
      await ctx.owner.itemBalance.create({ data: { companyId, projectId, itemId, qty: finalQty, avgCost: '800', value: '0' } });
      return ids;
    }

    const occurredAtOf = async (id: string) => (await movementRow(id)).occurredAt.toISOString();

    /** Receipt 10 (day 1), issue 15 (day 2, -5), issue 2 (day 3, -7), receipt 20 (day 5, 13). */
    const stretch = () =>
      writeHistory(
        [
          ['RECEIPT', '10', 6],
          ['ISSUE', '15', 5],
          ['ISSUE', '2', 4],
          ['RECEIPT', '20', 2],
        ],
        '13',
      );

    it('lowering the day-3 issue to 1 (-6 where it read -7) succeeds', async () => {
      const [, , day3] = await stretch();
      const res = await correct(day3!, issueBody({ qty: '1', occurredAt: await occurredAtOf(day3!) }), sm.token).expect(201);
      expect(res.body.replacement).toMatchObject({ type: 'ISSUE', qty: '1', replacesMovementId: day3 });
      expect(await balanceOf()).toBe('14');
    });

    it('raising the day-3 issue to 3 (-8 where it read -7) is INSUFFICIENT_STOCK at the replacement, and writes nothing', async () => {
      const [, day2, day3] = await stretch();
      const res = await correct(day3!, issueBody({ qty: '3', occurredAt: await occurredAtOf(day3!) }), sm.token).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      expect(res.body.details.addedAt).toHaveLength(1);
      // The refused replacement was rolled back, so its id is the one position nobody else holds.
      expect(res.body.details.negativeAt).toEqual([day2, res.body.details.addedAt[0]]);
      expect(await voidRows()).toBe(0);
      expect((await movementRow(day3!)).voided).toBe(false);
      expect(await balanceOf()).toBe('13');
    });

    it('a replacement landing where the ledger was not negative has nothing to take over: 409', async () => {
      // Receipt 10 (day 1), issue 4 (day 2, 6), issue 8 (day 3, -2); the day-2 issue corrected to 12 reads -2.
      const [, day2, day3] = await writeHistory(
        [
          ['RECEIPT', '10', 6],
          ['ISSUE', '4', 5],
          ['ISSUE', '8', 4],
        ],
        '-2',
      );
      const res = await correct(day2!, issueBody({ qty: '12', occurredAt: await occurredAtOf(day2!) }), sm.token).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      // The replacement (rolled back, so known only by this id) reads -2 where the ledger held 6; day 3 reads -10.
      expect(res.body.details.addedAt).toHaveLength(1);
      const [replacementId] = res.body.details.addedAt as string[];
      expect(replacementId).not.toBe(day3);
      expect(res.body.details.negativeAt).toEqual([replacementId, day3]);
      expect(await voidRows()).toBe(0);
    });

    it('a plain new issue back-dated into the stretch is still refused at its own position (D-016)', async () => {
      await stretch();
      const res = await issue({ qty: '1', occurredAt: ago(3 * DAY) }, sm.token).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      // The positional guard refused it, not the cached-balance compare (13 covers 1).
      expect(res.body.details.addedAt).toHaveLength(1);
      expect(await balanceOf()).toBe('13');
    });
  });

  describe('the card', () => {
    it('returns actions per row matching actionsFor', async () => {
      const fresh = (await receipt().expect(201)).body;
      const old = (await receipt({ qty: '5' }).expect(201)).body;
      await age(old.id, 2 * DAY);
      const bySm = (await receipt({ qty: '7' }, sm.token).expect(201)).body;

      const forSk = new Map((await cardRows(sk.token)).map((r) => [r.id, r]));
      expect(forSk.get(fresh.id)!.actions).toEqual({ void: true, correct: true, requestEdit: false });
      expect(forSk.get(old.id)!.actions).toEqual({ void: false, correct: false, requestEdit: true });
      expect(forSk.get(bySm.id)!.actions).toEqual({ void: false, correct: false, requestEdit: false });
      expect(forSk.get(fresh.id)).toMatchObject({ createdById: sk.id, transferId: null, replacedBy: null, voidReason: null });

      for (const r of await cardRows(sm.token)) expect(r.actions).toEqual({ void: true, correct: true, requestEdit: false });
      for (const r of await cardRows(mgmt.token)) expect(r.actions).toEqual({ void: true, correct: false, requestEdit: false });
      for (const r of await cardRows(sk2.token)) expect(r.actions).toEqual({ void: false, correct: false, requestEdit: false });
      for (const r of await cardRows(acc.token)) expect(r.actions).toEqual({ void: false, correct: false, requestEdit: false });
    });
  });

  describe('audit', () => {
    it('writes MOVEMENT_VOIDED and MOVEMENT_CORRECTED inside the request', async () => {
      const a = (await receipt().expect(201)).body;
      const b = (await receipt({ qty: '50' }).expect(201)).body;

      const v = (await voidIt(a.id, sk.token, 'entered twice').expect(201)).body.void;
      const voided = await ctx.owner.auditLog.findFirstOrThrow({ where: { companyId, action: 'MOVEMENT_VOIDED', entityId: a.id } });
      expect(voided.actorId).toBe(sk.id);
      expect(voided.before).toMatchObject({ type: 'RECEIPT', qty: '100', projectId, itemId });
      expect(voided.after).toEqual({ voidMovementId: v.id, reason: 'entered twice' });

      const c = (await correct(b.id, receiptBody({ qty: '40' }), sm.token, 'miscounted').expect(201)).body;
      const corrected = await ctx.owner.auditLog.findFirstOrThrow({
        where: { companyId, action: 'MOVEMENT_CORRECTED', entityId: b.id },
      });
      expect(corrected.actorId).toBe(sm.id);
      expect(corrected.before).toMatchObject({ type: 'RECEIPT', qty: '50' });
      expect(corrected.after).toMatchObject({
        voidMovementId: c.void.id,
        replacementMovementId: c.replacement.id,
        reason: 'miscounted',
        replacement: { qty: '40', itemId, projectId },
      });
    });
  });
});
