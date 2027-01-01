import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { addDays, dayInZone, DEFAULT_TIMEZONE, ERROR_CODES, zonedDayBounds, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const DAY = 86_400_000;

/**
 * The movement ledger end-to-end (HANDOVER sections 7.2 and 7.3): the engine of Task 4
 * against a real database, through the real guards, interceptor and request transaction.
 * The engine being right does not prove the persistence of its output is.
 */
describe('/movements', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let projectId: string;
  /** A second ACTIVE project in the same company; the STOREKEEPER's home is `projectId`. */
  let otherProjectId: string;
  let itemId: string;
  let founderToken: string;
  let smToken: string;
  let skToken: string;
  let accToken: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t = smToken) =>
    http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const patch = (path: string, body: object, t = smToken) =>
    http().patch(path).set('authorization', `Bearer ${t}`).send(body);

  /** A user created with the admin client, plus an access token the interceptor will accept for it. */
  async function userToken(role: RoleValue, homeProjectId: string | null): Promise<string> {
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
    return forgeAccess(founderToken, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: 'device-x' });
  }

  /** `ms` milliseconds ago, as the ISO instant the schemas accept. */
  const ago = (ms = 0) => new Date(Date.now() - ms).toISOString();

  const opening = (body: Record<string, unknown> = {}, t = smToken) =>
    post('/movements/opening-balance', { projectId, itemId, qty: '1', unitCost: '100', occurredAt: ago(), ...body }, t);
  const receipt = (body: Record<string, unknown> = {}, t = smToken) =>
    post('/movements/receipt', { projectId, itemId, qty: '1', occurredAt: ago(), ...body }, t);
  const issue = (body: Record<string, unknown> = {}, t = smToken) =>
    post('/movements/issue', { projectId, itemId, qty: '1', occurredAt: ago(), ...body }, t);
  const setPrice = (id: string, unitPrice: string, t = accToken) =>
    patch(`/movements/${id}/price`, { unitPrice }, t);

  const balanceOf = (project = projectId, item = itemId) =>
    ctx.owner.itemBalance.findUniqueOrThrow({ where: { projectId_itemId: { projectId: project, itemId: item } } });
  const movementRow = (id: string) => ctx.owner.movement.findUniqueOrThrow({ where: { id } });
  const countMovements = (type?: 'OPENING_BALANCE' | 'RECEIPT' | 'ISSUE') =>
    ctx.owner.movement.count({ where: { companyId, ...(type ? { type } : {}) } });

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
    otherProjectId = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
    smToken = await userToken('STORES_MANAGER', projectId);
    skToken = await userToken('STOREKEEPER', projectId);
    accToken = await userToken('ACCOUNTANT', projectId);

    const categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }).expect(201)).body.id;
    itemId = (
      await post('/catalog/items', { code: 'CEM-01', nameEn: 'Cement 50kg', categoryId, unit: 'bag' }).expect(201)
    ).body.id;
  });

  describe('concurrency', () => {
    // Review Focus 2. A read-then-write balance check cannot deliver this; the
    // ledger write lock can.
    it('rejects the second of two concurrent issues that together exceed the balance', async () => {
      await receipt({ qty: '100', unitPrice: '800' }).expect(201);

      const results = await Promise.allSettled([issue({ qty: '60' }), issue({ qty: '60' })]);
      const ok = results.filter((r) => r.status === 'fulfilled' && r.value.status === 201);
      const no = results.filter((r) => r.status === 'fulfilled' && r.value.status === 409);

      expect(ok).toHaveLength(1);
      expect(no).toHaveLength(1);
      const refused = (no[0] as PromiseFulfilledResult<request.Response>).value.body;
      expect(refused.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      // Refused on the balance the loser itself measured -- 40 left of 100, under the
      // ledger lock, before any row was written. This discriminates deterministically
      // against the defect class that keeps recurring (a decision made from a read taken
      // BEFORE the lock): move the read earlier and the refusal can only come later, from
      // the replay going negative (details.negativeAt). It does NOT reliably detect a
      // DELETED lock, because the first request usually commits before the second reads
      // either way; the inbound test below is what catches that, where the lockless
      // outcome is a wrong persisted number rather than a converging status code.
      expect(refused.details).toMatchObject({ available: '40', requested: '60' });

      const balance = await balanceOf();
      expect(balance.qty.toFixed(0)).toBe('40');
      // The load-bearing assertion: a service that returns 409 AFTER inserting
      // leaves the balance right and the ledger wrong, and the balance assertion
      // above passes on its own.
      expect(await countMovements('ISSUE')).toBe(1);
    });

    /**
     * Two concurrent INBOUND movements for an item with no balance row yet. Each replays
     * a ledger that cannot see the other's uncommitted row, so without a lock held across
     * read-replay-write the second upsert overwrites the first's balance with numbers
     * computed from half the ledger: both movements present, balance wrong.
     */
    it('leaves the balance equal to the whole ledger after two concurrent first receipts', async () => {
      const results = await Promise.allSettled([
        receipt({ qty: '100', unitPrice: '800' }),
        receipt({ qty: '50', unitPrice: '860' }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled' && r.value.status === 201)).toHaveLength(2);

      const balance = await balanceOf();
      expect(balance.qty.toFixed(0)).toBe('150');
      expect(balance.avgCost.toFixed(0)).toBe('820');
      expect(balance.value.toFixed(2)).toBe('123000.00');
      expect(await countMovements('RECEIPT')).toBe(2);
    });

    it('settles two concurrent price entries on the same receipt as one 200 and one PRICE_NOT_PENDING', async () => {
      const pending = (await receipt({ qty: '100' }).expect(201)).body.id as string;

      const results = await Promise.allSettled([setPrice(pending, '800'), setPrice(pending, '900')]);
      const ok = results.filter((r) => r.status === 'fulfilled' && r.value.status === 200);
      const no = results.filter((r) => r.status === 'fulfilled' && r.value.status === 409);
      expect(ok).toHaveLength(1);
      expect(no).toHaveLength(1);
      expect((no[0] as PromiseFulfilledResult<request.Response>).value.body.code).toBe(
        ERROR_CODES.PRICE_NOT_PENDING,
      );

      // The winner's price is the stored one, and it is one of the two attempts.
      const row = await movementRow(pending);
      expect(row.pricePending).toBe(false);
      expect(['800.0000', '900.0000']).toContain(row.unitPrice?.toFixed(4));
      expect(row.totalValue?.toFixed(2)).toBe(`${row.unitPrice!.times(100).toFixed(2)}`);
    });
  });

  describe('valuation', () => {
    it('values the cement example end-to-end through the HTTP API', async () => {
      // HANDOVER 7.3's required numbers: 100 @ 800, 50 @ 860, average 820,
      // issue 60 @ 820 = 49,200, remaining 90 @ 820 = 73,800.
      const first = (await receipt({ qty: '100', unitPrice: '800' }).expect(201)).body;
      const second = (await receipt({ qty: '50', unitPrice: '860' }).expect(201)).body;
      const out = (await issue({ qty: '60' }).expect(201)).body;

      expect((await movementRow(first.id)).totalValue?.toFixed(2)).toBe('80000.00');
      expect((await movementRow(second.id)).totalValue?.toFixed(2)).toBe('43000.00');
      const issued = await movementRow(out.id);
      expect(issued.unitCost?.toFixed(0)).toBe('820');
      expect(issued.totalValue?.toFixed(2)).toBe('49200.00');

      const balance = await balanceOf();
      expect(balance.qty.toFixed(0)).toBe('90');
      expect(balance.avgCost.toFixed(0)).toBe('820');
      expect(balance.value.toFixed(2)).toBe('73800.00');
    });

    it('values an opening balance at the unit cost entered on it', async () => {
      const row = (await opening({ qty: '10', unitCost: '12.5' }).expect(201)).body;
      expect(row.unitPrice).toBe('12.5');
      expect(row.unitCost).toBe('12.5');
      expect(row.totalValue).toBe('125');
      const balance = await balanceOf();
      expect(balance.qty.toFixed(3)).toBe('10.000');
      expect(balance.value.toFixed(2)).toBe('125.00');
    });

    it('records a receipt with no price as pricePending and counts the quantity at once', async () => {
      const body = (await receipt({ qty: '100' }).expect(201)).body;
      expect(body.pricePending).toBe(true);
      expect(body.unitPrice).toBeNull();

      const row = await movementRow(body.id);
      expect(row.pricePending).toBe(true);
      expect(row.unitPrice).toBeNull();
      expect(row.unitCost?.toFixed(4)).toBe('0.0000');
      expect(row.totalValue?.toFixed(2)).toBe('0.00');

      const balance = await balanceOf();
      expect(balance.qty.toFixed(0)).toBe('100');
      expect(balance.value.toFixed(2)).toBe('0.00');
    });

    it('revalues the later issue when the price is set', async () => {
      const pending = (await receipt({ qty: '100' }).expect(201)).body.id as string;
      const out = (await issue({ qty: '60' }).expect(201)).body.id as string;
      expect((await movementRow(out)).totalValue?.toFixed(2)).toBe('0.00');

      await setPrice(pending, '800').expect(200);

      // The replay is the point: the HISTORICAL issue's own stored value must change.
      // A balance recomputed from the latest average looks right even when the
      // historical rows were never touched.
      const issued = await movementRow(out);
      expect(issued.unitCost?.toFixed(0)).toBe('800');
      expect(issued.totalValue?.toFixed(2)).toBe('48000.00');
      expect((await movementRow(pending)).totalValue?.toFixed(2)).toBe('80000.00');

      const balance = await balanceOf();
      expect(balance.qty.toFixed(0)).toBe('40');
      expect(balance.avgCost.toFixed(0)).toBe('800');
      expect(balance.value.toFixed(2)).toBe('32000.00');
    });

    it('stores qty at 3 and prices at 4 decimal places, and returns the stored values', async () => {
      const res = await receipt({ qty: '1.5', unitPrice: '10.2525' }).expect(201);
      expect(res.body.qty).toBe('1.5');
      expect(res.body.unitPrice).toBe('10.2525');

      const row = await movementRow(res.body.id);
      expect(row.qty.toFixed(3)).toBe('1.500');
      // 4dp, not 2: rounding the price as money would turn 10.2525 into 10.25.
      expect(row.unitPrice?.toFixed(4)).toBe('10.2525');
      expect(row.totalValue?.toFixed(2)).toBe('15.38');
    });
  });

  describe('available balance', () => {
    it('rejects an issue larger than the balance with INSUFFICIENT_STOCK', async () => {
      await receipt({ qty: '10', unitPrice: '800' }).expect(201);
      const res = await issue({ qty: '10.001' }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      // Refused on the balance it was measured against, before any row is written, so the
      // client can say how much there was.
      expect(res.body.details).toMatchObject({ available: '10', requested: '10.001' });
      expect(await countMovements('ISSUE')).toBe(0);
      expect((await balanceOf()).qty.toFixed(3)).toBe('10.000');
    });

    it('rejects an issue against an item with no balance row at all', async () => {
      const res = await issue({ qty: '1' }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      expect(await countMovements('ISSUE')).toBe(0);
      expect(await ctx.owner.itemBalance.count({ where: { companyId } })).toBe(0);
    });

    /**
     * The final balance covers the issue; the balance AT THE ISSUE'S OWN DATE does not.
     * A compare against the current balance passes this, so only the replay's negativeAt
     * can refuse it (HANDOVER 7.3 makes back-dating a first-class replay trigger).
     */
    it('rejects a back-dated issue that drives the balance below zero at its own date', async () => {
      await receipt({ qty: '100', unitPrice: '800' }).expect(201);
      const res = await issue({ qty: '60', occurredAt: ago(2 * DAY) }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      expect(await countMovements('ISSUE')).toBe(0);
      expect((await balanceOf()).qty.toFixed(0)).toBe('100');
    });
  });

  /**
   * HANDOVER section 14: the pilot's historical data holds ledgers that are ALREADY below
   * zero, and the import must report them rather than silently fix them. No M1 HTTP path can
   * produce one -- the write path refuses the outbound that would -- so the fixture is seeded
   * with the owner client, as an import will write it, and the repair is then driven through
   * the real route (docs/DECISIONS.md D-016).
   */
  describe('an already-negative ledger (the M4 import shape)', () => {
    /** An ISSUE of `qty` dated `days` ago, written outside the API with the balance it leaves. */
    async function seedNegative(qty = '10', days = 2): Promise<string> {
      const createdById = (await ctx.owner.user.findFirstOrThrow({ where: { companyId } })).id;
      const seeded = await ctx.owner.movement.create({
        data: {
          companyId,
          projectId,
          itemId,
          type: 'ISSUE',
          direction: 'OUT',
          qty,
          occurredAt: new Date(Date.now() - days * DAY),
          createdById,
        },
        select: { id: true },
      });
      // Stock that left before anything arrived has no cost basis, which is what the engine
      // computes for this ledger too: a quantity below zero at an average of nothing.
      await ctx.owner.itemBalance.create({
        data: { companyId, projectId, itemId, qty: `-${qty}`, avgCost: '0', value: '0' },
      });
      return seeded.id;
    }

    const card = (t = smToken) =>
      http().get(`/items/${itemId}/card?projectId=${projectId}`).set('authorization', `Bearer ${t}`);

    it('accepts the receipt that repairs it, and reports the negative history it leaves intact', async () => {
      const issueId = await seedNegative();

      // The movement that fixes the ledger must not be refused BY the ledger it fixes.
      await receipt({ qty: '20', unitPrice: '800' }).expect(201);

      expect((await balanceOf()).qty.toFixed(0)).toBe('10');
      const body = (await card().expect(200)).body;
      expect(body.balance).toMatchObject({ qty: '10', avgCost: '800' });
      // Reported, not repaired: the row that took the ledger below zero is still flagged, and
      // the receipt that brought it back is not. A fix that erased the history would pass the
      // balance assertion above on its own.
      const rows = body.rows as { id: string; negative: boolean; runningBalance: { qty: string } | null }[];
      expect(rows.map((r) => [r.id, r.negative])).toEqual([
        [issueId, true],
        [expect.any(String), false],
      ]);
      expect(rows[0]!.runningBalance!.qty).toBe('-10');
      expect(rows[1]!.runningBalance!.qty).toBe('10');
    });

    it('still refuses a back-dated issue that adds a NEW negative position', async () => {
      const issueId = await seedNegative();
      await receipt({ qty: '20', unitPrice: '800' }).expect(201);

      // 10 on hand, so the pre-insert compare passes and only the replay can refuse this.
      // The control that matters: make the gate vacuous and this is accepted, leaving a ledger
      // that reads -15 on the day in between.
      const res = await issue({ qty: '5', occurredAt: ago(1.5 * DAY) }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.INSUFFICIENT_STOCK);
      // Both halves of the refusal: the position this movement ADDED is why it was refused, and
      // the day-1 position the ledger arrived with is reported beside it, not blamed for it.
      expect(res.body.details.addedAt).toHaveLength(1);
      expect(res.body.details.addedAt).not.toContain(issueId);
      expect(res.body.details.negativeAt).toHaveLength(2);
      expect(res.body.details.negativeAt).toContain(issueId);
      expect(await countMovements('ISSUE')).toBe(1);
      expect((await balanceOf()).qty.toFixed(0)).toBe('10');
    });

    it('still refuses an issue larger than the repaired balance', async () => {
      await seedNegative();
      await receipt({ qty: '20', unitPrice: '800' }).expect(201);

      // A genuine over-issue on an item with negative history is still refused -- by the
      // available compare, before any row is written. This control holds whatever the replay
      // gate does, which is exactly why it cannot stand in for the back-dated one above.
      const res = await issue({ qty: '11' }).expect(409);
      expect(res.body.details).toMatchObject({ available: '10', requested: '11' });
      expect(await countMovements('ISSUE')).toBe(1);
    });

    /**
     * The rule, stated from the other side: a movement that adds no negative position is
     * allowed, however negative the ledger's history is.
     *
     * This case was first written to characterise the opposite -- a direction-scoped gate
     * refused every later outbound, because the day-1 negative stays in `negativeAt` for the
     * life of the ledger -- and it was marked as characterised rather than endorsed. The ruling
     * on D-016 was to implement the diff gate now rather than leave it to M4: an imported
     * ledger whose balance has been repaired to 10 must be issuable, or HANDOVER section 14's
     * "report, do not silently fix" becomes an outage with a 409 attached. So it now asserts
     * the rule, and the refusal above is what keeps the two apart.
     */
    it('allows an ordinary issue the repaired balance covers, though the history stays negative', async () => {
      const issueId = await seedNegative();
      await receipt({ qty: '20', unitPrice: '800' }).expect(201);

      await issue({ qty: '1' }).expect(201);

      expect(await countMovements('ISSUE')).toBe(2);
      expect((await balanceOf()).qty.toFixed(0)).toBe('9');
      // Still reported, not fixed: the day-1 row keeps its flag, and the issue just accepted
      // does not get one.
      const rows = (await card().expect(200)).body.rows as { id: string; negative: boolean }[];
      expect(rows.filter((r) => r.negative).map((r) => r.id)).toEqual([issueId]);
      expect(rows).toHaveLength(3);
    });
  });

  describe('roles and scope', () => {
    it('rejects an opening balance entered by a STOREKEEPER', async () => {
      const res = await opening({}, skToken).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.FORBIDDEN);
      expect(await countMovements()).toBe(0);
    });

    it('rejects a movement into another company project with NOT_FOUND', async () => {
      const foreign = await ctx.owner.company.create({ data: { name: 'Other company' } });
      const foreignProject = await ctx.owner.project.create({
        data: { companyId: foreign.id, name: 'Foreign site' },
      });
      // Control: the same body against the caller's own project is accepted, so the
      // 404 below is about the project and not about a missing route.
      await receipt({ qty: '1', unitPrice: '1' }).expect(201);
      const res = await receipt({ projectId: foreignProject.id, qty: '1', unitPrice: '1' }).expect(404);
      expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
      expect(await ctx.owner.movement.count({ where: { projectId: foreignProject.id } })).toBe(0);
    });

    it('rejects a movement into a project the STOREKEEPER does not belong to', async () => {
      const res = await receipt({ projectId: otherProjectId, qty: '1' }, skToken).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.FORBIDDEN);
      expect(await countMovements()).toBe(0);
    });

    it('rejects a movement into an archived project with PROJECT_ARCHIVED', async () => {
      await ctx.owner.project.update({ where: { id: otherProjectId }, data: { status: 'ARCHIVED' } });
      const res = await receipt({ projectId: otherProjectId, qty: '1', unitPrice: '1' }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
      expect(await countMovements()).toBe(0);
    });

    /**
     * The limit is counted in company days (D-024), not UTC days: its first allowed instant is the
     * start of the company day backdateLimitDays (7) before today, in the company's zone. The test
     * company keeps the default zone. Computed from the same clock the server reads, so both sides
     * of the boundary hold at every time of day (ruling M3a-R9: a UTC midnight was the company's
     * eighth day back between 21:00 and 24:00 UTC).
     */
    const firstAllowedInstant = () =>
      zonedDayBounds(addDays(dayInZone(new Date(), DEFAULT_TIMEZONE), -7), DEFAULT_TIMEZONE).start;

    it('rejects back-dating beyond backdateLimitDays for a STOREKEEPER', async () => {
      const res = await receipt({ qty: '1', occurredAt: ago(8 * DAY) }, skToken).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.BACKDATE_NOT_ALLOWED);
      expect(await countMovements()).toBe(0);
    });

    it('rejects a STOREKEEPER back-dating to the last moment of the company day before the limit', async () => {
      const lastRefused = new Date(firstAllowedInstant().getTime() - 1);
      const res = await receipt({ qty: '1', occurredAt: lastRefused.toISOString() }, skToken).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.BACKDATE_NOT_ALLOWED);
      expect(await countMovements()).toBe(0);
    });

    it('allows a STOREKEEPER to back-date within backdateLimitDays', async () => {
      await receipt({ qty: '1', occurredAt: ago(6 * DAY) }, skToken).expect(201);
    });

    /**
     * The boundary, in the units HANDOVER 7.2 states the limit in: a delivery note dated
     * exactly backdateLimitDays ago. A date picker sends that day's midnight, which is the
     * limit PLUS the current time of day earlier than now, so an elapsed-milliseconds
     * comparison refuses it and sends ordinary work to a manager.
     */
    it('allows a STOREKEEPER to back-date to exactly backdateLimitDays ago, dated midnight', async () => {
      // That day's midnight in the company's zone: what the entry screen sends for the day.
      await receipt({ qty: '1', occurredAt: firstAllowedInstant().toISOString() }, skToken).expect(201);
    });

    it('allows a STORES_MANAGER to back-date beyond the limit', async () => {
      await receipt({ qty: '1', unitPrice: '1', occurredAt: ago(8 * DAY) }, smToken).expect(201);
      expect(await countMovements('RECEIPT')).toBe(1);
    });

    it('refuses a price entry by a STOREKEEPER when the project forbids it', async () => {
      const pending = (await receipt({ qty: '10' }).expect(201)).body.id as string;
      const res = await setPrice(pending, '800', skToken).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.PRICE_NOT_ALLOWED);
      expect((await movementRow(pending)).pricePending).toBe(true);
    });

    it('allows a price entry by a STOREKEEPER when storekeeperCanEnterPrices is set', async () => {
      await ctx.owner.project.update({ where: { id: projectId }, data: { storekeeperCanEnterPrices: true } });
      const pending = (await receipt({ qty: '10' }).expect(201)).body.id as string;
      await setPrice(pending, '800', skToken).expect(200);
      const row = await movementRow(pending);
      expect(row.pricePending).toBe(false);
      expect(row.unitPrice?.toFixed(4)).toBe('800.0000');
      expect(row.totalValue?.toFixed(2)).toBe('8000.00');
    });
  });

  /**
   * Owner ruling O3 (D-106): a price on entry is held to the same rule as a late price. A
   * STOREKEEPER's receipt carrying `unitPrice` (0 included) is refused while the project's
   * `storekeeperCanEnterPrices` is off; nothing is stripped or written.
   */
  describe('a price on entry', () => {
    it('a storekeeper receipt with a price is refused when storekeepers may not enter prices', async () => {
      const res = await receipt({ qty: '10', unitPrice: '800' }, skToken).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.PRICE_NOT_ALLOWED);
      expect(res.body.details).toEqual({ projectId });
      expect(await countMovements()).toBe(0);
      expect(await ctx.owner.auditLog.count({ where: { companyId, entity: 'Movement' } })).toBe(0);
    });

    it('a storekeeper receipt priced at zero is refused too: zero is a price', async () => {
      const res = await receipt({ qty: '10', unitPrice: '0' }, skToken).expect(403);
      expect(res.body.code).toBe(ERROR_CODES.PRICE_NOT_ALLOWED);
      expect(await countMovements()).toBe(0);
    });

    it('a storekeeper receipt with a price is accepted when the setting is on', async () => {
      await ctx.owner.project.update({ where: { id: projectId }, data: { storekeeperCanEnterPrices: true } });
      const id = (await receipt({ qty: '10', unitPrice: '800' }, skToken).expect(201)).body.id as string;
      const row = await movementRow(id);
      expect(row.pricePending).toBe(false);
      expect(row.unitPrice?.toFixed(4)).toBe('800.0000');
    });

    it('a storekeeper receipt without a price is accepted price-pending', async () => {
      const id = (await receipt({ qty: '10' }, skToken).expect(201)).body.id as string;
      const row = await movementRow(id);
      expect(row.pricePending).toBe(true);
      expect(row.unitPrice).toBeNull();
    });

    it('refuses in the late price order: an archived home project is PROJECT_ARCHIVED, not PRICE_NOT_ALLOWED', async () => {
      await ctx.owner.project.update({ where: { id: projectId }, data: { status: 'ARCHIVED' } });
      const res = await receipt({ qty: '10', unitPrice: '800' }, skToken).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
    });

    it('a stores manager receipt with a price is accepted whatever the setting', async () => {
      const id = (await receipt({ qty: '10', unitPrice: '800' }, smToken).expect(201)).body.id as string;
      expect((await movementRow(id)).pricePending).toBe(false);
    });
  });

  describe('catalog state', () => {
    it('rejects a receipt for a deactivated item with ITEM_INACTIVE', async () => {
      await patch(`/catalog/items/${itemId}`, { active: false }).expect(200);
      const res = await receipt({ qty: '1', unitPrice: '1' }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.ITEM_INACTIVE);
      expect(await countMovements()).toBe(0);
    });

    it('allows an issue of a deactivated item that still has stock', async () => {
      await receipt({ qty: '10', unitPrice: '800' }).expect(201);
      await patch(`/catalog/items/${itemId}`, { active: false }).expect(200);
      await issue({ qty: '4' }).expect(201);
      expect((await balanceOf()).qty.toFixed(0)).toBe('6');
    });
  });

  describe('price entry', () => {
    it('rejects setting a price twice with PRICE_NOT_PENDING', async () => {
      const pending = (await receipt({ qty: '10' }).expect(201)).body.id as string;
      await setPrice(pending, '800').expect(200);
      const res = await setPrice(pending, '900').expect(409);
      expect(res.body.code).toBe(ERROR_CODES.PRICE_NOT_PENDING);
      expect((await movementRow(pending)).unitPrice?.toFixed(4)).toBe('800.0000');
    });

    it('rejects setting a price on a receipt that was priced on entry', async () => {
      const priced = (await receipt({ qty: '10', unitPrice: '800' }).expect(201)).body.id as string;
      const res = await setPrice(priced, '900').expect(409);
      expect(res.body.code).toBe(ERROR_CODES.PRICE_NOT_PENDING);
    });

    it('rejects setting a price on an issue', async () => {
      await receipt({ qty: '10', unitPrice: '800' }).expect(201);
      const out = (await issue({ qty: '1' }).expect(201)).body.id as string;
      const res = await setPrice(out, '900').expect(409);
      expect(res.body.code).toBe(ERROR_CODES.PRICE_NOT_PENDING);
    });

    /**
     * A reversed receipt is not waiting for a price: the replay omits it and the item card's
     * `pricePendingCount` does not count it, so pricing one would write a price, clear the flag and
     * audit a valuation change that no figure anywhere reflects. M1 ships no void endpoint, so the
     * fixture is seeded with the owner client exactly as the already-negative ledger above is;
     * M2's voids are what make this reachable over HTTP.
     */
    it('refuses a price on a VOIDED price-pending receipt, and writes nothing for it', async () => {
      const createdById = (await ctx.owner.user.findFirstOrThrow({ where: { companyId } })).id;
      const voided = await ctx.owner.movement.create({
        data: {
          companyId,
          projectId,
          itemId,
          type: 'RECEIPT',
          direction: 'IN',
          qty: '10',
          pricePending: true,
          voided: true,
          occurredAt: new Date(),
          createdById,
        },
        select: { id: true },
      });

      const res = await setPrice(voided.id, '800').expect(409);
      expect(res.body.code).toBe(ERROR_CODES.PRICE_NOT_PENDING);
      const row = await movementRow(voided.id);
      expect(row.pricePending).toBe(true);
      expect(row.unitPrice).toBeNull();
      expect(
        await ctx.owner.auditLog.count({ where: { companyId, action: 'MOVEMENT_PRICE_SET', entityId: voided.id } }),
      ).toBe(0);

      // The control, without which the refusal above is satisfied by price entry being broken for
      // everything: an ordinary pending receipt in the same ledger is still priced.
      const pending = (await receipt({ qty: '10' }).expect(201)).body.id as string;
      await setPrice(pending, '800').expect(200);
      const priced = await movementRow(pending);
      expect(priced.pricePending).toBe(false);
      expect(priced.unitPrice?.toFixed(4)).toBe('800.0000');
      // The voided row is still ignored by the valuation: 10 bags at 800, not 20.
      expect((await balanceOf()).qty.toFixed(0)).toBe('10');
    });

    it('returns NOT_FOUND for a price entry against an unknown movement', async () => {
      const pending = (await receipt({ qty: '10' }).expect(201)).body.id as string;
      const res = await setPrice('11111111-1111-4111-8111-111111111111', '800').expect(404);
      expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
      // Control: the same call against a real id succeeds, so the 404 is about the
      // movement id and not about a missing route.
      await setPrice(pending, '800').expect(200);
    });
  });

  describe('audit', () => {
    it('audits every movement with its type, project, item and quantity', async () => {
      const first = (await opening({ qty: '5', unitCost: '100' }).expect(201)).body.id as string;
      const second = (await receipt({ qty: '3', unitPrice: '110' }).expect(201)).body.id as string;
      const third = (await issue({ qty: '2' }).expect(201)).body.id as string;

      const rows = await ctx.owner.auditLog.findMany({ where: { companyId, entity: 'Movement' } });
      const byId = new Map(rows.map((r) => [r.entityId, r]));
      expect(rows).toHaveLength(3);
      for (const [id, type, qty] of [
        [first, 'OPENING_BALANCE', '5'],
        [second, 'RECEIPT', '3'],
        [third, 'ISSUE', '2'],
      ] as const) {
        expect(byId.get(id)).toMatchObject({
          action: 'MOVEMENT_CREATED',
          after: { type, projectId, itemId, qty },
        });
      }
    });

    it('audits a price entry with the price before and after', async () => {
      const pending = (await receipt({ qty: '10' }).expect(201)).body.id as string;
      await setPrice(pending, '800').expect(200);
      const row = await ctx.owner.auditLog.findFirstOrThrow({
        where: { companyId, action: 'MOVEMENT_PRICE_SET', entityId: pending },
      });
      expect(row.before).toMatchObject({ unitPrice: null, pricePending: true });
      expect(row.after).toMatchObject({ unitPrice: '800', pricePending: false });
    });

    it('writes no audit row when a movement is refused', async () => {
      await issue({ qty: '1' }).expect(409);
      expect(await ctx.owner.auditLog.count({ where: { companyId, entity: 'Movement' } })).toBe(0);
    });
  });

  describe('figures too large to store (D-236)', () => {
    it('a value past the column is 422 VALUE_TOO_LARGE, on entry and on a late price, and nothing is kept', async () => {
      const huge = await receipt({ qty: '999999999', unitPrice: '99999999999999' }).expect(422);
      expect(huge.body).toMatchObject({ code: ERROR_CODES.VALUE_TOO_LARGE, details: { projectId, itemId } });
      expect(await countMovements()).toBe(0);

      const pending = (await receipt({ qty: '999999999' }).expect(201)).body.id as string;
      expect((await setPrice(pending, '99999999999999').expect(422)).body.code).toBe(ERROR_CODES.VALUE_TOO_LARGE);
      expect(await movementRow(pending)).toMatchObject({ pricePending: true });
    });
  });

  it('a late entry at the end of its day can issue what arrived that afternoon (D-236)', async () => {
    const day = dayInZone(new Date(Date.now() - 86_400_000), 'Africa/Nairobi');
    await receipt({ qty: '50', occurredAt: `${day}T13:30:00.000Z` }).expect(201);
    await issue({ qty: '5', occurredAt: zonedDayBounds(day, 'Africa/Nairobi').end.toISOString() }).expect(201);
  });

  it('characters no column can hold are dropped, not a 500 (D-236)', async () => {
    const saved = (await receipt({ supplier: 'Ahmed \ud83d', docNo: 'DN\u0000-1' }).expect(201)).body;
    expect(saved).toMatchObject({ supplier: 'Ahmed', docNo: 'DN-1' });
  });
});
