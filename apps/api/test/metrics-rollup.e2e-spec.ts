import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { ACTIVATION, jobRunResultSchema, type RoleValue } from '@raseed/shared';
import { resetEnvCache } from '../src/config/env';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess } from './helpers/tenants';

const TOKEN = `jobs-${'m'.repeat(40)}`;
const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;
const DEVICE = 'device-metrics';

interface Company {
  companyId: string;
  projectA: string;
  projectB: string;
  itemId: string;
  sm: { id: string; token: string };
  skA: { id: string; token: string };
  skB: { id: string; token: string };
  mgmt: { id: string; token: string };
}

/** The columns the catalog test pins: counts, enums and dates only (audit-22 rows 2, 16 and 21). */
const WEEK_COLUMNS = [
  ['activeProjects', 'integer'],
  ['activeStorekeepers', 'integer'],
  ['activeUsers', 'integer'],
  ['cancelReason', 'character varying'],
  ['cancellations', 'integer'],
  ['companyId', 'uuid'],
  ['computedAt', 'timestamp with time zone'],
  ['extraSeats', 'integer'],
  ['importsCommitted', 'integer'],
  ['interval', 'USER-DEFINED'],
  ['movements', 'integer'],
  ['movementsViaQueue', 'integer'],
  ['planId', 'character varying'],
  ['refundedKes', 'integer'],
  ['reportsExported', 'integer'],
  ['status', 'USER-DEFINED'],
  ['transfersDispatched', 'integer'],
  ['transfersReceived', 'integer'],
  ['weekStart', 'date'],
];
const MILESTONE_COLUMNS = [
  ['activatedAt', 'timestamp with time zone'],
  ['companyId', 'uuid'],
  ['firstMovementAt', 'timestamp with time zone'],
  ['firstProjectAt', 'timestamp with time zone'],
  ['firstUserCreatedAt', 'timestamp with time zone'],
];

/**
 * M18 Task 7 (owner answers O1, O2 and Q3; rulings M18-a, M18-b and M18-c; D-170): `POST /jobs/metrics-rollup` and the
 * two count-only tables it writes. The weekly counts are summed over the job's two weeks (previous and current), so a
 * test that runs across a company-zone Monday still sees every row it made.
 */
describe('metrics rollup: POST /jobs/metrics-rollup (D-170)', () => {
  let ctx: TestApp;
  let c: Company;
  const saved = { token: process.env.JOBS_TOKEN, skip: process.env.JOBS_SKIP_COMPANY_IDS };
  const http = () => request(ctx.app.getHttpServer());
  const post = (path: string, body: object, token: string) => http().post(path).set('authorization', `Bearer ${token}`).send(body);
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const setSkip = (skip?: string) => {
    process.env.JOBS_TOKEN = TOKEN;
    if (skip === undefined) delete process.env.JOBS_SKIP_COMPANY_IDS;
    else process.env.JOBS_SKIP_COMPANY_IDS = skip;
    resetEnvCache();
  };
  const runJob = async () => {
    const res = await http().post('/jobs/metrics-rollup').set('authorization', `Bearer ${TOKEN}`).send({}).expect(200);
    const body = jobRunResultSchema.parse(res.body);
    expect(body).toMatchObject({ job: 'metrics-rollup', findings: 0, nextCursor: null });
    return body;
  };
  const weeks = (companyId = c.companyId) => ctx.owner.companyActivityWeek.findMany({ where: { companyId }, orderBy: { weekStart: 'asc' } });
  const milestone = (companyId = c.companyId) => ctx.owner.companyMilestone.findUnique({ where: { companyId } });
  type Week = Awaited<ReturnType<typeof weeks>>[number];
  const sum = (rows: Week[], key: keyof Week) => rows.reduce((n, r) => n + (r[key] as number), 0);

  async function setupCompany(slug: string): Promise<Company> {
    const email = `founder-${slug}@example.com`;
    const signup = await http()
      .post('/auth/signup')
      .send({ companyName: `Metrics ${slug}`, name: 'Founder', email, password: PASSWORD, locale: 'en' })
      .expect(201);
    const companyId: string = signup.body.company.id;
    const login = await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: `device-founder-${slug}` }).expect(200);
    const founderToken: string = login.body.accessToken;
    const projectA = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;
    const projectB = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
    const newUser = async (role: RoleValue, homeProjectId: string) => {
      const user = await ctx.owner.user.create({
        data: {
          companyId,
          homeProjectId,
          role,
          name: `${role} user`,
          email: `${role.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`,
          passwordHash: 'not-a-real-hash',
          sessionVersion: 1,
          activeDeviceId: DEVICE,
        },
      });
      return { id: user.id, token: forgeAccess(founderToken, { sub: user.id, role, hpid: homeProjectId, sv: 1, did: DEVICE }) };
    };
    const sm = await newUser('STORES_MANAGER', projectA);
    const skA = await newUser('STOREKEEPER', projectA);
    const skB = await newUser('STOREKEEPER', projectB);
    const mgmt = await newUser('MANAGEMENT', projectA);
    const categoryId = (await post('/catalog/categories', { nameEn: 'Cement' }, sm.token).expect(201)).body.id;
    const itemId = (await post('/catalog/items', { code: 'CEM-01', nameEn: 'Cement 50kg', categoryId, unit: 'bag' }, sm.token).expect(201)).body.id;
    return { companyId, projectA, projectB, itemId, sm, skA, skB, mgmt };
  }

  const command = (type: string, payload: Record<string, unknown>) => ({ id: randomUUID(), type, payload, createdAt: new Date().toISOString(), deviceId: DEVICE });
  const dispatch = async (token: string) =>
    (
      await post('/transfers', { fromProjectId: c.projectA, toProjectId: c.projectB, occurredAt: ago(5 * HOUR), lines: [{ itemId: c.itemId, qty: '10' }] }, token).expect(201)
    ).body as { id: string; lines: { id: string; sentQty: string }[] };

  /** A movement written on the owner connection, at an exact server `createdAt`. */
  const ownerMovement = (data: Partial<Prisma.MovementUncheckedCreateInput> & { createdById: string; createdAt: Date }) =>
    ctx.owner.movement.create({
      data: {
        companyId: c.companyId,
        projectId: c.projectA,
        itemId: c.itemId,
        type: 'RECEIPT',
        direction: 'IN',
        qty: '1',
        pricePending: true,
        occurredAt: data.createdAt,
        ...data,
      },
    });

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(async () => {
    process.env.JOBS_TOKEN = saved.token;
    if (saved.token === undefined) delete process.env.JOBS_TOKEN;
    if (saved.skip === undefined) delete process.env.JOBS_SKIP_COMPANY_IDS;
    else process.env.JOBS_SKIP_COMPANY_IDS = saved.skip;
    resetEnvCache();
    await ctx.close();
  });
  beforeEach(async () => {
    await resetDb(ctx);
    setSkip();
    c = await setupCompany('a');
  });

  it('catalog: each table holds exactly its count, enum and date columns (no name, quantity, price or free text)', async () => {
    const columns = (table: string) =>
      ctx.owner.$queryRaw<{ name: string; type: string }[]>`
        SELECT column_name::text AS name, data_type::text AS type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ${table}`;
    // Sorted here, not by the database's collation.
    const sorted = (rows: { name: string; type: string }[]) => rows.map((r) => [r.name, r.type]).sort(([a], [b]) => (a! < b! ? -1 : 1));
    expect(sorted(await columns('company_activity_weeks'))).toEqual(WEEK_COLUMNS);
    expect(sorted(await columns('company_milestones'))).toEqual(MILESTONE_COLUMNS);
  });

  it('via-queue (Review Focus 2): a /sync/commands entry counts, an online POST with a clientCommandId does not', async () => {
    // Stock in A, by the stores manager online (no clientCommandId).
    await post('/movements/receipt', { projectId: c.projectA, itemId: c.itemId, qty: '100', occurredAt: ago(10 * HOUR) }, c.sm.token).expect(201);
    // The discriminating pair: the same storekeeper, the same type, both with a command id. Only one came through the outbox.
    const synced = await post('/sync/commands', { commands: [command('RECEIPT', { projectId: c.projectA, itemId: c.itemId, qty: '5', occurredAt: ago(2 * HOUR) })] }, c.skA.token).expect(200);
    expect(synced.body.results[0]).toMatchObject({ status: 'APPLIED' });
    await post('/movements/receipt', { projectId: c.projectA, itemId: c.itemId, qty: '5', occurredAt: ago(2 * HOUR), clientCommandId: randomUUID() }, c.skA.token).expect(201);
    // The same pair for a receive: its TRANSFER_IN rows reach the queue marker through the transfer's TRANSFER_RECEIVED row.
    const viaQueue = await dispatch(c.skA.token);
    const received = await post(
      '/sync/commands',
      { commands: [command('TRANSFER_RECEIVE', { transferId: viaQueue.id, occurredAt: ago(4 * HOUR), lines: viaQueue.lines.map((l) => ({ lineId: l.id, receivedQty: l.sentQty })) })] },
      c.skB.token,
    ).expect(200);
    expect(received.body.results[0]).toMatchObject({ status: 'APPLIED' });
    const online = await dispatch(c.skA.token);
    await post(
      `/transfers/${online.id}/receive`,
      { occurredAt: ago(4 * HOUR), lines: online.lines.map((l) => ({ lineId: l.id, receivedQty: l.sentQty })), clientCommandId: randomUUID() },
      c.skB.token,
    ).expect(201);
    // Both kinds carry a clientCommandId, so neither the movement column nor sync_commands could tell them apart.
    expect(await ctx.owner.movement.count({ where: { companyId: c.companyId, clientCommandId: { not: null } } })).toBe(4);

    await runJob();
    const rows = await weeks();
    expect(rows.map((r) => r.weekStart.getUTCDay())).toEqual(rows.map(() => 1)); // Mondays
    // SM receipt, the synced and the online receipt, two TRANSFER_OUT and two TRANSFER_IN.
    expect(sum(rows, 'movements')).toBe(7);
    expect(sum(rows, 'movementsViaQueue')).toBe(2);
    expect(sum(rows, 'transfersDispatched')).toBe(2);
    expect(sum(rows, 'transfersReceived')).toBe(2);
    // Distinct counts do not add across weeks: checked when every movement fell in one week (all but a Monday-midnight run).
    const busy = rows.filter((r) => r.movements > 0);
    if (busy.length === 1) expect(busy[0]).toMatchObject({ activeProjects: 2, activeUsers: 3, activeStorekeepers: 2 });
  });

  it('import, VOID, replacement and edit-request rows are not counted; a voided original is (M18-b), one exclusion per row', async () => {
    const now = new Date();
    const original = await ownerMovement({ createdById: c.skA.id, createdAt: now, voided: true });
    await ownerMovement({ createdById: c.skA.id, createdAt: now, type: 'VOID', direction: 'OUT', voidsMovementId: original.id, reason: 'Entered twice' });
    const job = await ctx.owner.importJob.create({
      data: {
        companyId: c.companyId,
        kind: 'OPENING_BALANCES',
        projectId: c.projectA,
        status: 'VALIDATED',
        fileName: 'opening.xlsx',
        fileSha256: '0'.repeat(64),
        rowsSha256: '0'.repeat(64),
        date1904: false,
        rowCount: 1,
        rows: [],
        issues: [],
        createdById: c.sm.id,
      },
    });
    await ownerMovement({ createdById: c.skA.id, createdAt: now, importJobId: job.id });
    const replaced = await ownerMovement({ createdById: c.skA.id, createdAt: now });
    await ownerMovement({ createdById: c.skA.id, createdAt: now, replacesMovementId: replaced.id });
    const editRequestId = randomUUID();
    await ctx.owner.$executeRaw`INSERT INTO edit_requests (id, "companyId", "projectId", "movementId", kind, reason, "requestedById", "updatedAt")
      VALUES (${editRequestId}::uuid, ${c.companyId}::uuid, ${c.projectA}::uuid, ${replaced.id}::uuid, 'VOID', 'Entered twice', ${c.skA.id}::uuid, now())`;
    await ownerMovement({ createdById: c.skA.id, createdAt: now, editRequestId });

    await runJob();
    // Counted: the voided original and the replaced row. Not: the VOID, the import, the replacement, the edit request's row.
    expect(sum(await weeks(), 'movements')).toBe(2);
    expect((await milestone())?.firstMovementAt?.getTime()).toBe(now.getTime());
  });

  describe('activation (O2, Q3, M18-b): 10 movements by storekeepers together within 72 h of signup', () => {
    /** Signup moved back 80 h, so every window instant is in the past. */
    let signup: Date;
    beforeEach(async () => {
      signup = new Date(Date.now() - 80 * HOUR);
      await ctx.owner.company.update({ where: { id: c.companyId }, data: { createdAt: signup } });
    });
    /** `ACTIVATION.movements` rows at signup + `lastHour - 9` … `lastHour` hours, alternating between the given users. */
    const tenRows = async (users: string[], lastHour: number) => {
      for (let i = 0; i < ACTIVATION.movements; i++) {
        await ownerMovement({ createdById: users[i % users.length]!, createdAt: new Date(signup.getTime() + (lastHour - 9 + i) * HOUR) });
      }
    };

    it('the 10th at 71 h, two storekeepers together: activated at that movement`s createdAt', async () => {
      await tenRows([c.skA.id, c.skB.id], 71);
      await runJob();
      expect((await milestone())?.activatedAt?.toISOString()).toBe(new Date(signup.getTime() + 71 * HOUR).toISOString());
    });

    it('the 10th at 73 h, or at exactly 72 h: not activated (the window is half-open)', async () => {
      await tenRows([c.skA.id], 73);
      await runJob();
      expect((await milestone())?.activatedAt).toBeNull();
      await ctx.owner.movement.deleteMany({ where: { companyId: c.companyId } });
      await tenRows([c.skA.id], 72);
      await runJob();
      expect((await milestone())?.activatedAt).toBeNull();
    });

    it('control: 10 by a STORES_MANAGER at 1 h do not activate', async () => {
      await tenRows([c.sm.id], 10);
      await runJob();
      const row = await milestone();
      expect(row?.activatedAt).toBeNull();
      // They are still the company's first movement.
      expect(row?.firstMovementAt?.toISOString()).toBe(new Date(signup.getTime() + 1 * HOUR).toISOString());
    });

    it('latches: activatedAt is unchanged after the storekeeper is demoted and the job runs again', async () => {
      await tenRows([c.skA.id], 30);
      await runJob();
      const activatedAt = (await milestone())?.activatedAt;
      expect(activatedAt?.toISOString()).toBe(new Date(signup.getTime() + 30 * HOUR).toISOString());
      await ctx.owner.user.update({ where: { id: c.skA.id }, data: { role: 'STORES_MANAGER' } });
      await runJob();
      expect((await milestone())?.activatedAt?.toISOString()).toBe(activatedAt?.toISOString());
    });
  });

  it('JOBS_SKIP_COMPANY_IDS: the synthetic tenant gets no rows; another company does (control)', async () => {
    const other = c;
    c = await setupCompany('synthetic');
    setSkip(c.companyId);
    await runJob();
    expect(await weeks(c.companyId)).toEqual([]);
    expect(await milestone(c.companyId)).toBeNull();
    expect((await weeks(other.companyId)).length).toBeGreaterThanOrEqual(1);
    expect(await milestone(other.companyId)).not.toBeNull();
  });

  it('a company that signed up this week gets no row for the week before it existed; one that signed up earlier does', async () => {
    await runJob();
    // Signed up moments ago, in the week in progress: the previous week ended before the company existed.
    expect(await weeks()).toHaveLength(1);
    await ctx.owner.company.update({ where: { id: c.companyId }, data: { createdAt: new Date(Date.now() - 15 * 86_400_000) } });
    await runJob();
    expect(await weeks()).toHaveLength(2);
  });

  it('two runs at one clock give identical rows', async () => {
    await post('/movements/receipt', { projectId: c.projectA, itemId: c.itemId, qty: '5', occurredAt: ago(HOUR) }, c.skA.token).expect(201);
    ctx.clock.set(new Date());
    await runJob();
    const first = { weeks: await weeks(), milestone: await milestone() };
    await runJob();
    expect({ weeks: await weeks(), milestone: await milestone() }).toEqual(first);
    expect(first.weeks.length).toBeGreaterThanOrEqual(1);
    expect(sum(first.weeks, 'movements')).toBe(1);
  });

  it('the subscription status is resolved at the job clock, not read as stored', async () => {
    // The trial ended an hour ago; nothing has read the subscription since, so the stored status is still TRIALING.
    await ctx.owner.subscription.update({ where: { companyId: c.companyId }, data: { trialEndsAt: new Date(Date.now() - HOUR) } });
    await runJob();
    const rows = await weeks();
    expect(rows[rows.length - 1]).toMatchObject({ status: 'READ_ONLY', planId: expect.any(String), interval: expect.any(String) });
    expect((await ctx.owner.subscription.findUniqueOrThrow({ where: { companyId: c.companyId } })).status).toBe('TRIALING');
  });

  it('cancelReason: the reason code from the SUBSCRIPTION_CANCELLED row, never the note; the latest row decides', async () => {
    const note = `We moved to paper ${randomUUID()}`;
    await post('/billing/cancel', { confirm: true, reason: 'TOO_EXPENSIVE', note }, c.mgmt.token).expect(200);
    await runJob();
    let rows = await weeks();
    expect(sum(rows, 'cancellations')).toBe(1);
    expect(rows.map((r) => r.cancelReason).filter(Boolean)).toEqual(['TOO_EXPENSIVE']);
    expect(JSON.stringify(rows)).not.toContain(note);

    // A later row with a code outside CANCEL_REASONS (or none) stores null; the CHECK never fails the run.
    await ctx.owner.auditLog.create({
      data: { companyId: c.companyId, action: 'SUBSCRIPTION_CANCELLED', entity: 'Subscription', at: new Date(Date.now() + 1_000), after: { reason: note } },
    });
    await runJob();
    rows = await weeks();
    expect(sum(rows, 'cancellations')).toBe(2);
    expect(rows.map((r) => r.cancelReason).filter(Boolean)).toEqual([]);
    expect(JSON.stringify(rows)).not.toContain(note);
  });

  it('rows go with the company', async () => {
    await runJob();
    expect((await weeks()).length).toBeGreaterThanOrEqual(1);
    await ctx.owner.$executeRaw`DELETE FROM companies WHERE id = ${c.companyId}::uuid`;
    expect(await ctx.owner.companyActivityWeek.count({ where: { companyId: c.companyId } })).toBe(0);
    expect(await ctx.owner.companyMilestone.count({ where: { companyId: c.companyId } })).toBe(0);
  });
});
