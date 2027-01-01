import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { addDays, bilingualHeader, dayInZone, ERROR_CODES, EXAMPLE_MARKER, IMPORT_TEMPLATES, jobRunResultSchema } from '@raseed/shared';
import * as errorReporter from '../src/common/errors/error-reporter';
import { resetEnvCache } from '../src/config/env';
import { JOB_LIMITS } from '../src/jobs/jobs.controller';
import { LedgerMismatchError, LedgerReconcileJob } from '../src/jobs/ledger-reconcile';
import { ValuationService } from '../src/valuation/valuation.service';
import { createTestApp, resetDb, resetThrottle, type TestApp } from './helpers/app';
import { buildTenantFixture, snapshotTenant, type TenantFixture } from './helpers/tenancy-fixtures';

const TOKEN = `jobs-${'k'.repeat(40)}`;
const PER_CALL = JOB_LIMITS.companiesPerCall;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** A MOVEMENTS import workbook (the template's own header and example rows, then these rows). */
async function movementsWorkbook(rows: Record<string, unknown>[]): Promise<Buffer> {
  const columns = IMPORT_TEMPLATES.MOVEMENTS.columns;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('data');
  ws.addRow(columns.map((c) => bilingualHeader(c)));
  ws.addRow([EXAMPLE_MARKER, ...columns.slice(1).map((c) => c.example)]);
  for (const cells of rows) ws.addRow(columns.map((c) => cells[c.key] ?? null));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const dmy = (day: string) => `${+day.slice(8, 10)}/${+day.slice(5, 7)}/${day.slice(0, 4)}`;

/**
 * M15 Task 6 (O2, C7, C17, A1, D-122): `POST /jobs/:job` and the ledger reconciliation it runs. The job realm is a bearer
 * `JOBS_TOKEN` and no tenant session; the reconcile replays every ledger and alerts on drift, never fixing it.
 */
describe('scheduled jobs: POST /jobs/:job (D-122)', () => {
  let ctx: TestApp;
  const lines: string[] = [];
  const reports: { err: unknown; ctx: errorReporter.ErrorReportContext }[] = [];
  const saved = { token: process.env.JOBS_TOKEN, skip: process.env.JOBS_SKIP_COMPANY_IDS, checkpointEvery: process.env.LEDGER_CHECKPOINT_EVERY };
  const http = () => request(ctx.app.getHttpServer());
  const job = (name = 'ledger-reconcile', body: Record<string, unknown> = {}, token: string | null = TOKEN) => {
    const req = http().post(`/jobs/${name}`);
    return (token === null ? req : req.set('authorization', `Bearer ${token}`)).send(body);
  };
  const setEnv = (env: { token?: string; skip?: string }) => {
    if (env.token === undefined) delete process.env.JOBS_TOKEN;
    else process.env.JOBS_TOKEN = env.token;
    if (env.skip === undefined) delete process.env.JOBS_SKIP_COMPANY_IDS;
    else process.env.JOBS_SKIP_COMPANY_IDS = env.skip;
    resetEnvCache();
  };
  /** Runs the job through every page; returns each call's body. */
  const runAll = async () => {
    const calls: { processed: number; findings: number; nextCursor: string | null }[] = [];
    let cursor: string | null = null;
    do {
      const res = await job('ledger-reconcile', cursor === null ? {} : { cursor }).expect(200);
      const body = jobRunResultSchema.parse(res.body);
      calls.push(body);
      cursor = body.nextCursor;
    } while (cursor !== null && calls.length < 20);
    return calls;
  };

  beforeAll(async () => {
    // M24 (D-195): a checkpoint every 3 contributing rows, so the seeded ledgers store some and the reconcile checks them.
    process.env.LEDGER_CHECKPOINT_EVERY = '3';
    resetEnvCache();
    const stream = new Writable({
      write(chunk: Buffer, _enc, done) {
        lines.push(...chunk.toString().split('\n').filter(Boolean));
        done();
      },
    });
    ctx = await createTestApp([], stream);
    jest.spyOn(errorReporter, 'getErrorReporter').mockReturnValue({ report: (err, c) => reports.push({ err, ctx: c }) });
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    if (saved.checkpointEvery === undefined) delete process.env.LEDGER_CHECKPOINT_EVERY;
    else process.env.LEDGER_CHECKPOINT_EVERY = saved.checkpointEvery;
    setEnv({ token: saved.token, skip: saved.skip });
    await ctx.close();
  });
  beforeEach(async () => {
    await resetDb(ctx);
    setEnv({ token: TOKEN });
    lines.length = 0;
    reports.length = 0;
  });

  describe('the token (A1)', () => {
    it('unset JOBS_TOKEN → 404', async () => {
      setEnv({});
      for (const token of [TOKEN, null]) {
        const res = await job('ledger-reconcile', {}, token).expect(404);
        expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
      }
      // Before the body and the job name are read: a 404 whatever is sent.
      expect((await job('no-such-job', { junk: true }, null).expect(404)).body.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('wrong token → 401, same length and different length', async () => {
      const sameLength = `${TOKEN.slice(0, -1)}x`;
      expect(sameLength).toHaveLength(TOKEN.length);
      for (const token of [sameLength, TOKEN.slice(0, 10), `${TOKEN}x`, '', null]) {
        const res = await job('ledger-reconcile', {}, token).expect(401);
        expect(res.body.code).toBe(ERROR_CODES.UNAUTHENTICATED);
      }
      for (const header of [`Basic ${TOKEN}`, `Bearer ${TOKEN} extra`, TOKEN]) {
        expect((await http().post('/jobs/ledger-reconcile').set('authorization', header).send({}).expect(401)).body.code).toBe(
          ERROR_CODES.UNAUTHENTICATED,
        );
      }
      // Refused before the body or the job name is parsed.
      await job('no-such-job', { junk: true }, sameLength).expect(401);
      await job('ledger-reconcile', {}, TOKEN).expect(200);
      // Neither the token nor a wrong one reaches the log.
      const log = lines.join('\n');
      expect(log).toContain('/jobs/ledger-reconcile');
      expect(log).not.toContain(TOKEN.slice(5));
      expect(log).not.toContain(sameLength);
    });

    it('validates the job name and the body; every named job is built', async () => {
      expect((await job('drop-tables').expect(422)).body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect((await job('paystack-reconcile').expect(422)).body.code).toBe(ERROR_CODES.VALIDATION_FAILED); // removed (D-205)
      expect((await job('ledger-reconcile', { cursor: 'x', companyId: randomUUID() }).expect(422)).body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect((await job('ledger-reconcile', { cursor: 'not-a-uuid' }).expect(422)).body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      // billing-sweep (Task 9, D-125): registered; with no company it does nothing.
      expect((await job('billing-sweep').expect(200)).body).toEqual({ job: 'billing-sweep', processed: 0, findings: 0, nextCursor: null });
    });
  });

  describe('ledger-reconcile (C7)', () => {
    let f: TenantFixture;

    /** Every movement writer and its edge: a late price carried through a transfer, a partial receive, a cancelled
     *  transfer, a void, a correction, and an import undone (CorrectionsService.voidImported). */
    async function seedBusyLedger(): Promise<void> {
      f = await buildTenantFixture(ctx.app, ctx, 'jobs-a');
      const sm = f.tokens.storesManager;
      const post = (path: string, body: object, t = sm) => http().post(path).set('authorization', `Bearer ${t}`).send(body);
      const ok = async (res: Promise<request.Response>) => {
        const r = await res;
        if (r.status !== 200 && r.status !== 201) throw new Error(`seed call failed: ${r.status} ${JSON.stringify(r.body)}`);
        return r.body;
      };
      const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
      const [projectP1, projectP2, item] = [f.ids.projectP1!, f.ids.projectP2!, f.ids.item!];

      // A pending receipt at P2, sent to P1 and received there in full, THEN priced: the late price moves P2's
      // TRANSFER_OUT cost, and D-018 carries it onto the line and P1's TRANSFER_IN.
      const pending = await ok(post('/movements/receipt', { projectId: projectP2, itemId: item, qty: '10', occurredAt: ago(50 * 60_000) }));
      const sent = await ok(
        post('/transfers', { fromProjectId: projectP2, toProjectId: projectP1, occurredAt: ago(40 * 60_000), lines: [{ itemId: item, qty: '8' }] }),
      );
      await ok(post(`/transfers/${sent.id}/receive`, { occurredAt: ago(30 * 60_000), lines: [{ lineId: sent.lines[0].id, receivedQty: '8' }] }));
      await ok(http().patch(`/movements/${pending.id ?? pending.movement.id}/price`).set('authorization', `Bearer ${sm}`).send({ unitPrice: '950' }));
      // The fixture's P2 → P1 transfer received short; its P2 → P3 transfer cancelled.
      await ok(post(`/transfers/${f.ids.transferToP1}/receive`, { occurredAt: ago(20 * 60_000), lines: [{ lineId: f.ids.transferToP1Line, receivedQty: '3' }] }));
      await ok(post(`/transfers/${f.ids.transfer}/cancel`, { reason: 'sent to the wrong site' }));
      // P1's pending receipt priced late; a P1 receipt voided; a P2 receipt corrected.
      await ok(http().patch(`/movements/${f.ids.movementP1}/price`).set('authorization', `Bearer ${f.tokens.accountantP1}`).send({ unitPrice: '700' }));
      await ok(post(`/movements/${f.ids.movementP1b}/void`, { reason: 'entered twice' }));
      const wrong = await ok(post('/movements/receipt', { projectId: projectP2, itemId: item, qty: '20', unitPrice: '900', occurredAt: ago(10 * 60_000) }));
      await ok(
        post(`/movements/${wrong.id ?? wrong.movement.id}/correct`, {
          reason: 'wrong quantity',
          replacement: { projectId: projectP2, itemId: item, qty: '15', unitPrice: '910', occurredAt: ago(10 * 60_000) },
        }),
      );
      // A MOVEMENTS import into P1, then undone.
      const day = dmy(addDays(dayInZone(new Date(), 'Africa/Nairobi'), -3));
      const up = await http()
        .post('/imports')
        .set('authorization', `Bearer ${sm}`)
        .field('kind', 'MOVEMENTS')
        .field('projectId', projectP1)
        .attach('file', await movementsWorkbook([{ date: day, type: 'RECEIPT', itemCode: 'CEM-01', qty: 10, unitPrice: '5' }]), {
          filename: 'jobs.xlsx',
          contentType: XLSX,
        });
      if (up.status !== 201) throw new Error(`import upload failed: ${up.status} ${JSON.stringify(up.body)}`);
      await ok(post(`/imports/${up.body.id}/commit`, {}));
      await ok(post(`/imports/${up.body.id}/undo`, { reason: 'wrong file' }));
    }

    it('a seeded clean ledger reports 0 findings', async () => {
      await seedBusyLedger();
      // The seed did reach every edge it names.
      const where = { companyId: f.companyId };
      expect(await ctx.owner.movement.count({ where: { ...where, voided: true } })).toBeGreaterThanOrEqual(4);
      expect(await ctx.owner.movement.count({ where: { ...where, type: 'TRANSFER_IN' } })).toBe(2);
      expect(await ctx.owner.importJob.count({ where: { ...where, status: 'REVERSED' } })).toBe(1);
      expect(await ctx.owner.transfer.count({ where: { ...where, status: 'CANCELLED' } })).toBe(1);
      expect(await ctx.owner.itemBalance.count({ where })).toBe(2); // P1 and P2: the cancelled transfer never reached P3

      const calls = await runAll();
      expect(calls).toEqual([{ job: 'ledger-reconcile', processed: 1, findings: 0, nextCursor: null }]);
      expect(reports).toEqual([]);
      expect(lines.join('\n')).not.toContain('reconcile mismatch');
    });

    it('an item_balances row corrupted by the owner connection is reported, names the ledger, and is left as it was', async () => {
      await seedBusyLedger();
      const [projectP2, item] = [f.ids.projectP2!, f.ids.item!];
      await ctx.owner.$executeRaw`UPDATE item_balances SET qty = qty + 1 WHERE "projectId" = ${projectP2}::uuid AND "itemId" = ${item}::uuid`;
      const before = await snapshotTenant(ctx, f.companyId);
      const corrupted = await ctx.owner.itemBalance.findUniqueOrThrow({ where: { projectId_itemId: { projectId: projectP2, itemId: item } } });

      const calls = await runAll();
      expect(calls).toEqual([{ job: 'ledger-reconcile', processed: 1, findings: 1, nextCursor: null }]);

      const line = `reconcile mismatch company=${f.companyId} project=${projectP2} item=${item} field=balance.qty`;
      expect(lines.filter((l) => l.includes('reconcile mismatch')).map((l) => JSON.parse(l).msg)).toEqual([line]);
      expect(reports).toHaveLength(1);
      expect(reports[0]!.err).toBeInstanceOf(LedgerMismatchError);
      expect((reports[0]!.err as Error).message).toBe(
        `ledger mismatch company=${f.companyId} findings=1 ledgers=1 fields=balance.qty:1 first=${projectP2}:${item}`,
      );
      expect(reports[0]!.ctx).toMatchObject({ companyId: f.companyId });

      // Alert only (C7): the corrupted row, and every other row of the company, as they were.
      expect(await snapshotTenant(ctx, f.companyId)).toEqual(before);
      expect(await ctx.owner.itemBalance.findUniqueOrThrow({ where: { projectId_itemId: { projectId: projectP2, itemId: item } } })).toEqual(corrupted);
    });

    it('ledger-reconcile reports a corrupted checkpoint and repairs nothing', async () => {
      await seedBusyLedger();
      // The seed's ledgers are long enough to store checkpoints at K = 3, under balances this release stamped.
      const checkpoint = await ctx.owner.ledgerCheckpoint.findFirstOrThrow({ where: { companyId: f.companyId }, orderBy: { rowsFolded: 'asc' } });
      const balance = await ctx.owner.itemBalance.findUniqueOrThrow({
        where: { projectId_itemId: { projectId: checkpoint.projectId, itemId: checkpoint.itemId } },
      });
      expect(balance.checkpointStamp?.getTime()).toBe(balance.updatedAt.getTime());
      await ctx.owner.$executeRaw`UPDATE ledger_checkpoints SET qty = qty + 1 WHERE "movementId" = ${checkpoint.movementId}::uuid`;
      const corrupted = await ctx.owner.ledgerCheckpoint.findUniqueOrThrow({ where: { movementId: checkpoint.movementId } });
      expect(corrupted.qty.toString()).not.toBe(checkpoint.qty.toString());

      const calls = await runAll();
      expect(calls).toEqual([{ job: 'ledger-reconcile', processed: 1, findings: 1, nextCursor: null }]);
      const line = `reconcile mismatch company=${f.companyId} project=${checkpoint.projectId} item=${checkpoint.itemId} field=checkpoint.qty movement=${checkpoint.movementId}`;
      expect(lines.filter((l) => l.includes('reconcile mismatch')).map((l) => JSON.parse(l).msg)).toEqual([line]);
      expect(reports).toHaveLength(1);
      expect((reports[0]!.err as Error).message).toContain('fields=checkpoint.qty:1');

      // Alert only (C7): the corrupted checkpoint as it was.
      expect(await ctx.owner.ledgerCheckpoint.findUniqueOrThrow({ where: { movementId: checkpoint.movementId } })).toEqual(corrupted);
    });

    it("finds a stale movement cost, a stale transfer copy and a missing balance row, each naming its ledger", async () => {
      await seedBusyLedger();
      const [projectP1, projectP2, item] = [f.ids.projectP1!, f.ids.projectP2!, f.ids.item!];
      const out = await ctx.owner.movement.findFirstOrThrow({ where: { companyId: f.companyId, type: 'TRANSFER_OUT', voided: false, projectId: projectP2 } });
      await ctx.owner.$executeRaw`UPDATE transfer_lines SET "unitCost" = "unitCost" + 1 WHERE id = ${out.transferLineId}::uuid`;
      const receipt = await ctx.owner.movement.findFirstOrThrow({ where: { companyId: f.companyId, type: 'RECEIPT', voided: false, projectId: projectP1 } });
      await ctx.owner.$executeRaw`UPDATE movements SET "unitCost" = "unitCost" + 1 WHERE id = ${receipt.id}::uuid`;
      // A ledger whose balance row is gone: P3 has none after the cancel, so take P1's.
      await ctx.owner.$executeRaw`DELETE FROM item_balances WHERE "projectId" = ${projectP1}::uuid AND "itemId" = ${item}::uuid`;

      const calls = await runAll();
      const found = lines.filter((l) => l.includes('reconcile mismatch')).map((l) => JSON.parse(l).msg as string);
      expect(found.sort()).toEqual(
        [
          `reconcile mismatch company=${f.companyId} project=${projectP2} item=${item} field=transferLine.unitCost movement=${out.id} transferLine=${out.transferLineId}`,
          `reconcile mismatch company=${f.companyId} project=${projectP1} item=${item} field=movement.unitCost movement=${receipt.id}`,
          `reconcile mismatch company=${f.companyId} project=${projectP1} item=${item} field=balance.missing`,
        ].sort(),
      );
      expect(calls[0]!.findings).toBe(3);
      // ONE Sentry event for the company's run (fix round 1), with the counts by field.
      expect(reports.map((r) => r.ctx.companyId)).toEqual([f.companyId]);
      const event = (reports[0]!.err as Error).message;
      expect(event).toMatch(new RegExp(`^ledger mismatch company=${f.companyId} findings=3 ledgers=2 fields=`));
      for (const field of ['transferLine.unitCost:1', 'movement.unitCost:1', 'balance.missing:1']) expect(event).toContain(field);
    });

    it('a transfer received in parts is clean after a late price, and a stale cost on its second part alone is found (D-239)', async () => {
      await seedBusyLedger();
      const sm = f.tokens.storesManager;
      const [projectP1, projectP2, item] = [f.ids.projectP1!, f.ids.projectP2!, f.ids.item!];
      const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
      // The seed received 3 of the 5 sent to P1. A receipt at P2 dated before that dispatch then moves its cost.
      await http().post(`/transfers/${f.ids.transferToP1}/receive-rest`).set('authorization', `Bearer ${sm}`)
        .send({ occurredAt: ago(15), lines: [{ lineId: f.ids.transferToP1Line, qty: '1' }] }).expect(201);
      await http().post('/movements/receipt').set('authorization', `Bearer ${sm}`)
        .send({ projectId: projectP2, itemId: item, qty: '10', unitPrice: '5000', occurredAt: ago(90) }).expect(201);
      const ins = await ctx.owner.movement.findMany({ where: { type: 'TRANSFER_IN', transferLineId: f.ids.transferToP1Line! }, orderBy: { createdAt: 'asc' } });
      expect(ins).toHaveLength(2);
      expect(ins[1]!.sourceUnitCost!.toString()).toBe(ins[0]!.sourceUnitCost!.toString());
      expect(await runAll()).toEqual([{ job: 'ledger-reconcile', processed: 1, findings: 0, nextCursor: null }]);

      await ctx.owner.$executeRaw`UPDATE movements SET "sourceUnitCost" = "sourceUnitCost" + 1 WHERE id = ${ins[1]!.id}::uuid`;
      await runAll();
      const found = lines.filter((l) => l.includes('field=movement.sourceUnitCost')).map((l) => JSON.parse(l).msg);
      expect(found).toEqual([`reconcile mismatch company=${f.companyId} project=${projectP1} item=${item} field=movement.sourceUnitCost movement=${ins[1]!.id}`]);
    });

    it('a drift that a write fixes before the re-check takes its locks is not reported (the re-check, D-122)', async () => {
      await seedBusyLedger();
      const [projectP2, item] = [f.ids.projectP2!, f.ids.item!];
      await ctx.owner.$executeRaw`UPDATE item_balances SET qty = qty + 1 WHERE "projectId" = ${projectP2}::uuid AND "itemId" = ${item}::uuid`;
      // A writer that commits between the unlocked scan and the re-check: it puts the row right, then the locks are taken.
      const original = ValuationService.prototype.lockItems;
      const spy = jest.spyOn(ValuationService.prototype, 'lockItems').mockImplementation(async function (this: ValuationService, ids) {
        await ctx.owner.$executeRaw`UPDATE item_balances SET qty = qty - 1 WHERE "projectId" = ${projectP2}::uuid AND "itemId" = ${item}::uuid`;
        return original.call(this, ids);
      });
      try {
        expect(await runAll()).toEqual([{ job: 'ledger-reconcile', processed: 1, findings: 0, nextCursor: null }]);
        expect(spy).toHaveBeenCalledTimes(1);
        expect(spy.mock.calls[0]![0]).toEqual([item]);
      } finally {
        spy.mockRestore();
      }
      expect(reports).toEqual([]);
      expect(lines.join('\n')).not.toContain('reconcile mismatch');
    });

    it('a re-check whose item lock is busy past lock_timeout is unconfirmed: one line, no finding, no event, the call goes on', async () => {
      await seedBusyLedger();
      const [projectP2, item] = [f.ids.projectP2!, f.ids.item!];
      await ctx.owner.$executeRaw`UPDATE item_balances SET qty = qty + 1 WHERE "projectId" = ${projectP2}::uuid AND "itemId" = ${item}::uuid`;
      // Another transaction holds the item's ledger lock (a long import commit, say) for longer than the 3 s timeout.
      let release!: () => void;
      const released = new Promise<void>((resolve) => (release = resolve));
      let locked!: () => void;
      const isLocked = new Promise<void>((resolve) => (locked = resolve));
      const holder = ctx.owner.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM items WHERE id = ${item}::uuid FOR NO KEY UPDATE`;
          locked();
          await released;
        },
        { timeout: 30_000, maxWait: 5_000 },
      );
      await isLocked;
      try {
        const started = Date.now();
        expect(await runAll()).toEqual([{ job: 'ledger-reconcile', processed: 1, findings: 0, nextCursor: null }]);
        expect(Date.now() - started).toBeGreaterThanOrEqual(2_900);
      } finally {
        release();
        await holder;
      }
      expect(reports).toEqual([]);
      const unconfirmed = lines.filter((l) => l.includes('reconcile unconfirmed')).map((l) => JSON.parse(l).msg);
      expect(unconfirmed).toEqual([`reconcile unconfirmed company=${f.companyId} items=1: a ledger lock was busy for 3s; checked again next run`]);
      expect(lines.join('\n')).not.toContain('reconcile mismatch');
      expect(lines.join('\n')).not.toContain('failed company=');
      // Next run, with the lock free, it is found.
      lines.length = 0;
      expect((await runAll())[0]!.findings).toBe(1);
    }, 30_000);
  });

  it('pages companies with nextCursor and skips JOBS_SKIP_COMPANY_IDS', async () => {
    // One company with a drifted ledger, then enough bare companies to need a second page.
    const f = await buildTenantFixture(ctx.app, ctx, 'jobs-p');
    await ctx.owner.$executeRaw`UPDATE item_balances SET value = value + 1 WHERE "companyId" = ${f.companyId}::uuid`;
    for (let i = 0; i < PER_CALL + 5; i++) {
      await ctx.owner.$executeRaw`INSERT INTO companies (id, name, "defaultLocale", "createdAt", "updatedAt")
        VALUES (${randomUUID()}::uuid, ${`Bare ${i}`}, 'en', now(), now())`;
    }
    const ids = (await ctx.owner.company.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map((c) => c.id);
    expect(ids).toHaveLength(PER_CALL + 6);

    // Unskipped: the drift is found, across two pages, with no company run twice or missed.
    let calls = await runAll();
    expect(calls).toEqual([
      { job: 'ledger-reconcile', processed: PER_CALL, findings: expect.any(Number), nextCursor: ids[PER_CALL - 1] },
      { job: 'ledger-reconcile', processed: 6, findings: expect.any(Number), nextCursor: null },
    ]);
    expect(calls[0]!.findings + calls[1]!.findings).toBeGreaterThan(0);

    // Skipped (P-c; any case, spaces): the company is never read, so its drift is not found.
    setEnv({ token: TOKEN, skip: ` ${randomUUID()}, ${f.companyId.toUpperCase()} ` });
    reports.length = 0;
    calls = await runAll();
    const onFirstPage = ids.indexOf(f.companyId) < PER_CALL;
    // A skipped company still moves the cursor: the pages are the same, each run company fewer.
    expect(calls.map((c) => c.processed)).toEqual(onFirstPage ? [PER_CALL - 1, 6] : [PER_CALL, 5]);
    expect(calls.map((c) => c.nextCursor)).toEqual([ids[PER_CALL - 1], null]);
    expect(calls.map((c) => c.findings)).toEqual([0, 0]);
    expect(reports).toEqual([]);

    // A cursor past the last company: an empty, final page.
    expect((await job('ledger-reconcile', { cursor: ids[ids.length - 1] }).expect(200)).body).toEqual({
      job: 'ledger-reconcile',
      processed: 0,
      findings: 0,
      nextCursor: null,
    });
  });

  it('a company whose run throws is reported and counted as one finding, and the next company still runs', async () => {
    const f = await buildTenantFixture(ctx.app, ctx, 'jobs-x');
    await ctx.owner.$executeRaw`UPDATE item_balances SET qty = qty + 1 WHERE "projectId" = ${f.ids.projectP2!}::uuid`;
    const bad = randomUUID();
    await ctx.owner.$executeRaw`INSERT INTO companies (id, name, "defaultLocale", "createdAt", "updatedAt") VALUES (${bad}::uuid, 'Broken', 'en', now(), now())`;
    const original = LedgerReconcileJob.prototype.runCompany;
    const spy = jest.spyOn(LedgerReconcileJob.prototype, 'runCompany').mockImplementation(async function (this: LedgerReconcileJob, companyId: string) {
      if (companyId === bad) throw new Error('planted failure');
      return original.call(this, companyId);
    });
    try {
      // Both companies run whatever their order: the broken one is one finding, the drifted one another.
      expect(await runAll()).toEqual([{ job: 'ledger-reconcile', processed: 2, findings: 2, nextCursor: null }]);
    } finally {
      spy.mockRestore();
    }
    expect(reports.map((r) => r.ctx.companyId).sort()).toEqual([bad, f.companyId].sort());
    expect((reports.find((r) => r.ctx.companyId === bad)!.err as Error).message).toBe('planted failure');
    expect(reports.find((r) => r.ctx.companyId === f.companyId)!.err).toBeInstanceOf(LedgerMismatchError);
    expect(lines.some((l) => JSON.parse(l).msg === `job ledger-reconcile failed company=${bad}`)).toBe(true);
  });

  it('past the time budget a call stops starting companies; nextCursor is the last company it passed', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const id = randomUUID();
      ids.push(id);
      await ctx.owner.$executeRaw`INSERT INTO companies (id, name, "defaultLocale", "createdAt", "updatedAt") VALUES (${id}::uuid, ${`Bare ${i}`}, 'en', now(), now())`;
    }
    ids.sort();
    const saved = JOB_LIMITS.callBudgetMs;
    JOB_LIMITS.callBudgetMs = 0;
    try {
      // One company per call (a call always runs at least one), each call's cursor the company it ran.
      expect(await runAll()).toEqual([
        { job: 'ledger-reconcile', processed: 1, findings: 0, nextCursor: ids[0] },
        { job: 'ledger-reconcile', processed: 1, findings: 0, nextCursor: ids[1] },
        { job: 'ledger-reconcile', processed: 1, findings: 0, nextCursor: null },
      ]);
    } finally {
      JOB_LIMITS.callBudgetMs = saved;
    }
  });

  it('a tenant request is never charged / no tenant session needed', async () => {
    const f = await buildTenantFixture(ctx.app, ctx, 'jobs-t');
    await resetThrottle(ctx);
    const audits = await ctx.owner.auditLog.count();
    const before = await snapshotTenant(ctx, f.companyId);

    // A tenant session is not the job's credential: the MANAGEMENT user's own access token is refused.
    expect((await job('ledger-reconcile', {}, f.tokens.management).expect(401)).body.code).toBe(ERROR_CODES.UNAUTHENTICATED);
    // The token alone, no session, no device: the job runs the company.
    const res = await job('ledger-reconcile', {}).expect(200);
    expect(res.body).toEqual({ job: 'ledger-reconcile', processed: 1, findings: 0, nextCursor: null });

    // Nothing was charged to the company or its users: no rate-limit bucket, no audit row, no tenant row changed.
    expect(await ctx.owner.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM rate_limit_buckets`).toEqual([{ n: 0n }]);
    expect(await ctx.owner.auditLog.count()).toBe(audits);
    expect(await snapshotTenant(ctx, f.companyId)).toEqual(before);
    // And the company's users are unaffected: the session still works.
    await http().get('/me').set('authorization', `Bearer ${f.tokens.management}`).expect(200);
  });
});
