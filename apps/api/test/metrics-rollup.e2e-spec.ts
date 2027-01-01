import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { ACTIVATION, addDays, CANCEL_REASONS, dayInZone, jobRunResultSchema, type RoleValue } from '@raseed/shared';
import { resetEnvCache } from '../src/config/env';
import { mondayOf } from '../src/jobs/metrics-rollup';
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
  ['syncApplied', 'integer'],
  ['syncRejected', 'integer'],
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

  it('catalog: the cancelReason CHECK lists exactly CANCEL_REASONS, and the longest code fits the column (D-170)', async () => {
    // A code added to CANCEL_REASONS without a migration would make the nightly upsert violate the CHECK, and that
    // company's run would throw every night. So a new code needs a migration, and this test fails until it is written.
    const [check] = await ctx.owner.$queryRaw<{ def: string }[]>`
      SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conname = 'company_activity_weeks_cancel_reason_check' AND conrelid = 'public.company_activity_weeks'::regclass`;
    expect(check).toBeDefined();
    // e.g. CHECK ((("cancelReason")::text = ANY ((ARRAY['TOO_EXPENSIVE'::character varying, ...])::text[])))
    const codes = [...check!.def.matchAll(/'([^']*)'/g)].map((m) => m[1]!);
    expect([...codes].sort()).toEqual([...CANCEL_REASONS].sort());
    const [column] = await ctx.owner.$queryRaw<{ max: number | null }[]>`
      SELECT character_maximum_length AS max FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'company_activity_weeks' AND column_name = 'cancelReason'`;
    expect(column?.max).toEqual(expect.any(Number));
    expect(Math.max(...CANCEL_REASONS.map((r) => r.length))).toBeLessThanOrEqual(column!.max!);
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

  it('via-queue: the rest of a transfer first received through the queue does not count as queued (D-239)', async () => {
    await post('/movements/receipt', { projectId: c.projectA, itemId: c.itemId, qty: '100', occurredAt: ago(10 * HOUR) }, c.sm.token).expect(201);
    const sent = await dispatch(c.skA.token);
    const lineId = sent.lines[0]!.id;
    const received = await post(
      '/sync/commands',
      { commands: [command('TRANSFER_RECEIVE', { transferId: sent.id, occurredAt: ago(4 * HOUR), lines: [{ lineId, receivedQty: '6' }] })] },
      c.skB.token,
    ).expect(200);
    expect(received.body.results[0]).toMatchObject({ status: 'APPLIED' });
    await post(`/transfers/${sent.id}/receive-rest`, { occurredAt: ago(2 * HOUR), lines: [{ lineId, qty: '4' }] }, c.skB.token).expect(201);

    await runJob();
    const rows = await weeks();
    expect(sum(rows, 'movements')).toBe(4);
    expect(sum(rows, 'movementsViaQueue')).toBe(1);
    expect(sum(rows, 'transfersReceived')).toBe(1);
  });

  describe('the sync counters (M26, D-197) beside the rollup', () => {
    /** One applied RECEIPT and one refused ISSUE (more than the stock), through the queue. */
    const syncTwo = async () => {
      const res = await post(
        '/sync/commands',
        { commands: [command('RECEIPT', { projectId: c.projectA, itemId: c.itemId, qty: '5', occurredAt: ago(HOUR) }), command('ISSUE', { projectId: c.projectA, itemId: c.itemId, qty: '500', occurredAt: ago(HOUR) })] },
        c.skA.token,
      ).expect(200);
      expect((res.body.results as { status: string }[]).map((r) => r.status)).toEqual(['APPLIED', 'REJECTED']);
    };

    it('the rollup run after a batch keeps both counts, and fills the status of the row the route created', async () => {
      await syncTwo();
      const before = await weeks();
      expect(before).toHaveLength(1);
      expect(before[0]).toMatchObject({ syncApplied: 1, syncRejected: 1, status: null, planId: null });
      await runJob();
      const after = await weeks();
      expect(sum(after, 'syncApplied')).toBe(1);
      expect(sum(after, 'syncRejected')).toBe(1);
      expect(after.find((r) => r.weekStart.getTime() === before[0]!.weekStart.getTime())).toMatchObject({ status: 'TRIALING', movements: 1 });
    });

    it('a row the sync route created in a week the rollup first sees as the previous week gets its status and plan from that run', async () => {
      await ctx.owner.company.update({ where: { id: c.companyId }, data: { createdAt: new Date(Date.now() - 30 * 86_400_000) } });
      const zone = (await ctx.owner.company.findUniqueOrThrow({ where: { id: c.companyId } })).timezone;
      const lastMonday = new Date(`${addDays(mondayOf(dayInZone(new Date(), zone)), -7)}T00:00:00Z`);
      // The route's own write, as it would have made it last week: counts, no snapshot.
      await ctx.owner.companyActivityWeek.create({ data: { companyId: c.companyId, weekStart: lastMonday, syncApplied: 4, syncRejected: 2, computedAt: new Date() } });
      await runJob();
      expect(await ctx.owner.companyActivityWeek.findUniqueOrThrow({ where: { companyId_weekStart: { companyId: c.companyId, weekStart: lastMonday } } })).toMatchObject({
        syncApplied: 4,
        syncRejected: 2,
        status: 'TRIALING',
        planId: expect.any(String),
        interval: expect.any(String),
      });
    });

    it('a company on JOBS_SKIP_COMPANY_IDS gets no row from the route', async () => {
      setSkip(c.companyId);
      await syncTwo();
      expect(await weeks()).toEqual([]);
    });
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

    it('the lower bound: a storekeeper movement an hour before signup does not count (9 in the window + 1 before)', async () => {
      // Nine in the window at 1 h … 9 h, and the tenth an hour BEFORE signup (a clock-skewed or back-filled row).
      for (let i = 1; i < ACTIVATION.movements; i++) await ownerMovement({ createdById: c.skA.id, createdAt: new Date(signup.getTime() + i * HOUR) });
      await ownerMovement({ createdById: c.skA.id, createdAt: new Date(signup.getTime() - HOUR) });
      await runJob();
      expect((await milestone())?.activatedAt).toBeNull();
      // Control: one more inside the window activates, at that row.
      await ownerMovement({ createdById: c.skA.id, createdAt: new Date(signup.getTime() + 10 * HOUR) });
      await runJob();
      expect((await milestone())?.activatedAt?.toISOString()).toBe(new Date(signup.getTime() + 10 * HOUR).toISOString());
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

  describe('pinned weeks (Nairobi, clock Wednesday 2027-03-10 09:00 UTC): edges, every count, the snapshot, the milestones', () => {
    const NOW = new Date('2027-03-10T09:00:00.000Z');
    // Nairobi is UTC+3 with no DST: the current week is Monday 2027-03-08 local = [2027-03-07T21:00Z, 2027-03-14T21:00Z),
    // the previous one [2027-02-28T21:00Z, 2027-03-07T21:00Z).
    const P_FROM = new Date('2027-02-28T21:00:00.000Z');
    const C_FROM = new Date('2027-03-07T21:00:00.000Z');
    const C_TO = new Date('2027-03-14T21:00:00.000Z');
    const ms = (d: Date, delta: number) => new Date(d.getTime() + delta);
    /** The six edge instants, in order: outside, previous, previous, current, current, outside. */
    const EDGES = [ms(P_FROM, -1), P_FROM, ms(C_FROM, -1), C_FROM, ms(C_TO, -1), C_TO];
    /** The weekly row of `weekStart` (YYYY-MM-DD). */
    const week = async (weekStart: string) => (await weeks()).find((r) => r.weekStart.toISOString().slice(0, 10) === weekStart);

    beforeEach(async () => {
      // Signed up long before both weeks, so neither is skipped; Nairobi stated, not assumed.
      await ctx.owner.company.update({ where: { id: c.companyId }, data: { createdAt: new Date('2026-06-01T00:00:00.000Z'), timezone: 'Africa/Nairobi' } });
      ctx.clock.set(NOW);
    });

    it('each count includes from and to - 1 ms and excludes from - 1 ms and to, per week (I1a)', async () => {
      // Movements by the stores manager in A at each edge.
      for (const at of EDGES) await ownerMovement({ createdById: c.sm.id, createdAt: at });
      // One audit row per counted action at each edge.
      const counted = ['TRANSFER_DISPATCHED', 'TRANSFER_RECEIVED', 'IMPORT_COMMITTED', 'REPORT_EXPORTED', 'ITEM_CARD_EXPORTED', 'SUBSCRIPTION_CANCELLED'];
      await ctx.owner.auditLog.createMany({
        data: counted.flatMap((action) => EDGES.map((at) => ({ companyId: c.companyId, action, entity: 'Metrics', at, after: { reason: 'OTHER' } }))),
      });
      // Refunds at each edge, amounts powers of two so each sum names its rows: 1, 2, 4, 8, 16, 32.
      const invoice = await ctx.owner.invoice.create({
        data: { companyId: c.companyId, number: 9001, kind: 'SUBSCRIPTION', status: 'PAID', amountKes: 1000, effect: {}, description: 'edges' },
      });
      const payment = await ctx.owner.payment.create({ data: { companyId: c.companyId, invoiceId: invoice.id, amountKes: 1000, method: 'BANK_TRANSFER', paidAt: P_FROM } });
      for (const [i, at] of EDGES.entries()) {
        await ctx.owner.paymentRefund.create({ data: { companyId: c.companyId, paymentId: payment.id, amountKes: 2 ** i, reason: 'WRONG_PLAN', endAccess: 'NONE', recordedBy: 'cli:test', at } });
      }

      await runJob();
      const previous = await week('2027-03-01');
      const current = await week('2027-03-08');
      const edgeCounts = (r: typeof previous) => ({
        movements: r?.movements,
        transfersDispatched: r?.transfersDispatched,
        transfersReceived: r?.transfersReceived,
        importsCommitted: r?.importsCommitted,
        reportsExported: r?.reportsExported,
        cancellations: r?.cancellations,
        refundedKes: r?.refundedKes,
      });
      // Previous week: P_FROM and C_FROM - 1 ms (refunds 2 + 4). Current week: C_FROM and C_TO - 1 ms (refunds 8 + 16).
      expect(edgeCounts(previous)).toEqual({ movements: 2, transfersDispatched: 2, transfersReceived: 2, importsCommitted: 2, reportsExported: 4, cancellations: 2, refundedKes: 6 });
      expect(edgeCounts(current)).toEqual({ movements: 2, transfersDispatched: 2, transfersReceived: 2, importsCommitted: 2, reportsExported: 4, cancellations: 2, refundedKes: 24 });
      expect(await weeks()).toHaveLength(2);
    });

    it('the remaining columns against decoys; active counts in one known week; a demoted storekeeper is not active (I1b)', async () => {
      const mid = (h: number) => ms(C_FROM, (24 + h) * HOUR); // Monday 21:00 UTC onwards, well inside the current week
      // Projects: A, B active; C archived with seats; A is the earliest of this company.
      await ctx.owner.project.update({ where: { id: c.projectA }, data: { extraSeats: 3, createdAt: new Date('2026-07-01T00:00:00.000Z') } });
      await ctx.owner.project.update({ where: { id: c.projectB }, data: { extraSeats: 2, createdAt: new Date('2026-08-01T00:00:00.000Z') } });
      const projectC = (await ctx.owner.project.create({ data: { companyId: c.companyId, name: 'Site C', status: 'ARCHIVED', extraSeats: 5, createdAt: new Date('2026-09-01T00:00:00.000Z') } })).id;
      // Decoy company: an earlier project, a USER_CREATED row and counted actions in the same week. Never ours.
      const decoy = await ctx.owner.company.create({ data: { name: 'Decoy', createdAt: new Date('2026-01-01T00:00:00.000Z') } });
      await ctx.owner.project.create({ data: { companyId: decoy.id, name: 'Decoy site', createdAt: new Date('2026-01-02T00:00:00.000Z') } });
      await ctx.owner.auditLog.createMany({
        data: ['USER_CREATED', 'IMPORT_COMMITTED', 'REPORT_EXPORTED'].map((action) => ({ companyId: decoy.id, action, entity: 'Decoy', at: action === 'USER_CREATED' ? new Date('2026-01-03T00:00:00.000Z') : mid(1) })),
      });
      // Users: two more storekeepers. skC moves this week and is demoted before the run; skD's only row is an import.
      const extra = async (name: string, homeProjectId: string) =>
        (await ctx.owner.user.create({ data: { companyId: c.companyId, homeProjectId, role: 'STOREKEEPER', name, passwordHash: 'x' } })).id;
      const skC = await extra('KeeperC', c.projectB);
      const skD = await extra('KeeperD', c.projectB);
      // USER_CREATED twice (the earlier one is the milestone) and a USER_UPDATED decoy earlier still.
      await ctx.owner.auditLog.createMany({
        data: [
          { companyId: c.companyId, action: 'USER_UPDATED', entity: 'User', at: new Date('2026-06-02T00:00:00.000Z') },
          { companyId: c.companyId, action: 'USER_CREATED', entity: 'User', at: new Date('2026-06-05T00:00:00.000Z') },
          { companyId: c.companyId, action: 'USER_CREATED', entity: 'User', at: new Date('2026-06-09T00:00:00.000Z') },
        ],
      });
      // Counted-action decoys this week: none of these may count.
      await ctx.owner.auditLog.createMany({
        data: ['IMPORT_REVERSED', 'IMPORT_ISSUES_EXPORTED', 'TRANSFER_CANCELLED', 'SUBSCRIPTION_CANCEL_UNDONE'].map((action) => ({ companyId: c.companyId, action, entity: 'Decoy', at: mid(2) })),
      });
      // The counted ones this week: one import, one report and one item card export.
      await ctx.owner.auditLog.createMany({
        data: ['IMPORT_COMMITTED', 'REPORT_EXPORTED', 'ITEM_CARD_EXPORTED'].map((action) => ({ companyId: c.companyId, action, entity: 'Counted', at: mid(3) })),
      });
      // Movements this week: SM in A, skA in A, skB in B, skC in B (demoted below); skD's import row in C does not count.
      await ownerMovement({ createdById: c.sm.id, createdAt: mid(4) });
      await ownerMovement({ createdById: c.skA.id, createdAt: mid(5) });
      await ownerMovement({ createdById: c.skB.id, createdAt: mid(6), projectId: c.projectB });
      await ownerMovement({ createdById: skC, createdAt: mid(7), projectId: c.projectB });
      const job = await ctx.owner.importJob.create({
        data: { companyId: c.companyId, kind: 'OPENING_BALANCES', projectId: projectC, status: 'VALIDATED', fileName: 'o.xlsx', fileSha256: '0'.repeat(64), rowsSha256: '0'.repeat(64), date1904: false, rowCount: 1, rows: [], issues: [], createdById: skD },
      });
      await ownerMovement({ createdById: skD, createdAt: mid(8), projectId: projectC, importJobId: job.id });
      // A refund this week; the refund of another payment row before the week is the decoy.
      const invoice = await ctx.owner.invoice.create({
        data: { companyId: c.companyId, number: 9002, kind: 'SUBSCRIPTION', status: 'PAID', amountKes: 1000, effect: {}, description: 'cols' },
      });
      const payment = await ctx.owner.payment.create({ data: { companyId: c.companyId, invoiceId: invoice.id, amountKes: 1000, method: 'BANK_TRANSFER', paidAt: P_FROM } });
      await ctx.owner.paymentRefund.create({ data: { companyId: c.companyId, paymentId: payment.id, amountKes: 250, reason: 'WRONG_PLAN', endAccess: 'NONE', recordedBy: 'cli:test', at: mid(9) } });
      await ctx.owner.paymentRefund.create({ data: { companyId: c.companyId, paymentId: payment.id, amountKes: 70, reason: 'WRONG_PLAN', endAccess: 'NONE', recordedBy: 'cli:test', at: ms(C_FROM, -HOUR) } });
      // Demotion control: skC's movement stands, but their current role is no longer STOREKEEPER.
      await ctx.owner.user.update({ where: { id: skC }, data: { role: 'STORES_MANAGER' } });

      await runJob();
      expect(await week('2027-03-08')).toMatchObject({
        movements: 4,
        activeProjects: 2, // A and B; C's only row is an import
        activeUsers: 4, // sm, skA, skB, skC; not skD
        activeStorekeepers: 2, // skA and skB; skC was demoted, skD's row is an import
        importsCommitted: 1,
        reportsExported: 2,
        transfersDispatched: 0,
        transfersReceived: 0,
        cancellations: 0,
        refundedKes: 250,
        extraSeats: 5, // A 3 + B 2; the archived C's 5 is not charged
      });
      expect(await week('2027-03-01')).toMatchObject({ movements: 0, activeProjects: 0, activeUsers: 0, activeStorekeepers: 0, refundedKes: 70, importsCommitted: 0 });
      const m = await milestone();
      expect(m?.firstProjectAt?.toISOString()).toBe('2026-07-01T00:00:00.000Z');
      expect(m?.firstUserCreatedAt?.toISOString()).toBe('2026-06-05T00:00:00.000Z');
    });
  });

  it('rows go with the company', async () => {
    await runJob();
    expect((await weeks()).length).toBeGreaterThanOrEqual(1);
    await ctx.owner.$executeRaw`DELETE FROM companies WHERE id = ${c.companyId}::uuid`;
    expect(await ctx.owner.companyActivityWeek.count({ where: { companyId: c.companyId } })).toBe(0);
    expect(await ctx.owner.companyMilestone.count({ where: { companyId: c.companyId } })).toBe(0);
  });
});
