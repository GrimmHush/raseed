import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { addDays, bilingualHeader, dayInZone, ERROR_CODES, EXAMPLE_MARKER, IMPORT_TEMPLATES, jobRunResultSchema } from '@raseed/shared';
import * as errorReporter from '../src/common/errors/error-reporter';
import { resetEnvCache } from '../src/config/env';
import { providerReference } from '../src/billing/payments.service';
import { PaystackPaymentProvider } from '../src/billing/providers/paystack.provider';
import { PaymentProviderRegistry } from '../src/billing/providers/provider.registry';
import { JOB_LIMITS } from '../src/jobs/jobs.controller';
import { LedgerMismatchError, LedgerReconcileJob } from '../src/jobs/ledger-reconcile';
import { PaystackMismatchError } from '../src/jobs/paystack-reconcile';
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

  describe('paystack-reconcile (C14, D-124)', () => {
    const SECRET = 'sk_test_jobs_paystack_0123456789abcdef';
    const T0 = new Date('2027-03-03T00:00:00.000Z');
    const ago = (ms: number) => new Date(T0.getTime() - ms);
    const HOUR = 3_600_000;
    const body = (data: unknown[], page: number, pageCount: number) => ({
      status: true,
      message: 'Transactions retrieved',
      data,
      meta: { total: 7, skipped: (page - 1) * 100, perPage: 100, page, pageCount },
    });
    const ptx = (reference: string, status: string, amountKes: number, paidAt: Date | null) => ({
      id: 1,
      status,
      reference,
      amount: amountKes * 100,
      currency: 'KES',
      gateway_response: status === 'success' ? 'Approved' : 'Declined',
      paid_at: paidAt?.toISOString() ?? null,
    });
    const json = (status: number, payload: unknown) => new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });

    /** The configured provider becomes a real Paystack adapter over global fetch, which `answer` replaces. */
    function paystack(answer: (url: URL) => Response) {
      const calls: { url: URL; auth: string | undefined }[] = [];
      const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = new URL(String(input));
        calls.push({ url, auth: (init?.headers as Record<string, string> | undefined)?.Authorization ?? (init?.headers as Record<string, string> | undefined)?.authorization });
        return answer(url);
      });
      const registrySpy = jest.spyOn(ctx.app.get(PaymentProviderRegistry), 'active').mockReturnValue(new PaystackPaymentProvider(SECRET));
      return {
        calls,
        restore: () => {
          fetchSpy.mockRestore();
          registrySpy.mockRestore();
        },
      };
    }

    let number = 0;
    async function company(name: string) {
      const id = randomUUID();
      await ctx.owner.$executeRaw`INSERT INTO companies (id, name, "defaultLocale", "createdAt", "updatedAt") VALUES (${id}::uuid, ${name}, 'en', now(), now())`;
      const invoice = await ctx.owner.invoice.create({
        data: { companyId: id, number: ++number, kind: 'SUBSCRIPTION', status: 'OPEN', amountKes: 4500, effect: {}, description: 'test' },
      });
      return { id, invoiceId: invoice.id };
    }
    async function attempt(c: { id: string; invoiceId: string }, providerRef: string, createdAt: Date) {
      await ctx.owner.paymentAttempt.create({ data: { companyId: c.id, invoiceId: c.invoiceId, provider: 'paystack', providerRef, method: 'MPESA', createdAt } });
    }
    async function payment(c: { id: string; invoiceId: string }, providerRef: string, amountKes: number, paidAt: Date, webhook = true) {
      return ctx.owner.payment.create({
        data: {
          companyId: c.id,
          invoiceId: c.invoiceId,
          amountKes,
          method: webhook ? 'MPESA' : 'BANK_TRANSFER',
          provider: webhook ? 'paystack' : null,
          providerRef,
          providerEventId: webhook ? `charge.success:1:${providerRef}` : null,
          paidAt,
        },
      });
    }
    const counts = async () => ({
      events: await ctx.owner.paymentEvent.count(),
      platformAudit: await ctx.owner.platformAuditLog.count(),
    });

    beforeEach(() => {
      number = 0;
      ctx.clock.set(T0);
    });

    it('paystack-reconcile pages the provider list (2 pages) and reports one finding per mismatch', async () => {
      const a = await company('Paystack A');
      const b = await company('Paystack B');
      // References in Raseed's own format (providerReference), as the pay route writes them.
      const ra = (n: number) => providerReference(a.invoiceId, n);
      const rb = (n: number) => providerReference(b.invoiceId, n);
      // A: clean, paid-not-recorded, amount mismatch, recorded-not-paid, a failed push, an old payment, one in flight.
      for (const [ref, started] of [
        [ra(1), ago(6 * HOUR)],
        [ra(2), ago(6 * HOUR)],
        [ra(3), ago(6 * HOUR)],
        [ra(4), ago(6 * HOUR)],
        [ra(5), ago(6 * HOUR)],
        [ra(6), ago(47.5 * HOUR)],
        [ra(7), ago(3 * 60_000)],
      ] as const) {
        await attempt(a, ref, started);
      }
      await payment(a, ra(1), 4500, ago(5 * HOUR));
      await payment(a, ra(3), 4000, ago(5 * HOUR));
      await payment(a, ra(4), 4500, ago(5 * HOUR));
      await payment(a, ra(6), 4500, ago(47.4 * HOUR));
      // B: a success recorded by a manual payment with its reference (clean); an unapplied payment recorded 47 h ago (a
      // finding) and one 49 h ago (informational, fix round 1); a webhook payment that never applied and that Paystack
      // lists as reversed (refunded: informational, not RECORDED_NOT_PAID; still UNAPPLIED while recent).
      await attempt(b, rb(1), ago(6 * HOUR));
      await payment(b, rb(1), 4500, ago(5 * HOUR), false);
      const markUnapplied = (paymentId: string, at: Date) =>
        ctx.owner.auditLog.create({ data: { companyId: b.id, action: 'PAYMENT_UNAPPLIED', entity: 'Payment', entityId: paymentId, at, after: { reason: 'SHORT_PAYMENT' } } });
      const unapplied = await payment(b, 'BANK-8', 100, ago(47 * HOUR), false);
      await markUnapplied(unapplied.id, ago(47 * HOUR));
      const older = await payment(b, 'BANK-7', 100, new Date('2026-01-05T09:00:00.000Z'), false);
      await markUnapplied(older.id, ago(49 * HOUR));
      await attempt(b, rb(2), ago(6 * HOUR));
      const refunded = await payment(b, rb(2), 4500, ago(5 * HOUR));
      await markUnapplied(refunded.id, ago(5 * HOUR));
      // A success in Raseed's format that no attempt owns (UNKNOWN_REFERENCE) and one in another format (informational).
      const unknownRef = `rsd_${randomUUID().replace(/-/g, '')}_1`;
      const before = { a: await snapshotTenant(ctx, a.id), b: await snapshotTenant(ctx, b.id), ...(await counts()) };

      const pages = [
        body(
          [
            ptx(ra(1), 'success', 4500, ago(5 * HOUR)),
            ptx(ra(2), 'success', 4500, ago(5 * HOUR)),
            ptx(ra(3), 'success', 4500, ago(5 * HOUR)),
            ptx(ra(5), 'failed', 4500, null),
          ],
          1,
          2,
        ),
        body(
          [
            ptx(ra(7), 'success', 4500, ago(2 * 60_000)),
            ptx(rb(1), 'success', 4500, ago(5 * HOUR)),
            ptx('ext_other_1', 'success', 900, ago(3 * HOUR)),
            ptx('ext_other_2', 'abandoned', 900, null),
            ptx(unknownRef, 'success', 900, ago(3 * HOUR)),
            ptx(rb(2), 'reversed', 4500, ago(5 * HOUR)),
          ],
          2,
          2,
        ),
      ];
      const http = paystack((url) => json(200, pages[Number(url.searchParams.get('page')) - 1]));
      let res;
      try {
        res = await job('paystack-reconcile').expect(200);
      } finally {
        http.restore();
      }

      // A: PAID_NOT_RECORDED + AMOUNT_MISMATCH + RECORDED_NOT_PAID; B: UNAPPLIED; no company: UNKNOWN_REFERENCE.
      expect(jobRunResultSchema.parse(res.body)).toEqual({ job: 'paystack-reconcile', processed: 2, findings: 6, nextCursor: null });
      // Both pages, once, for the last 48 h by the app's clock, with the key.
      expect(http.calls.map((c) => c.url.searchParams.get('page'))).toEqual(['1', '2']);
      for (const { url, auth } of http.calls) {
        expect(url.origin + url.pathname).toBe('https://api.paystack.co/transaction');
        expect(url.searchParams.get('from')).toBe(ago(48 * HOUR).toISOString());
        expect(url.searchParams.get('to')).toBe(T0.toISOString());
        expect(auth).toBe(`Bearer ${SECRET}`);
      }

      const log = lines.join('\n');
      for (const expected of [
        `company=${a.id} kind=PAID_NOT_RECORDED reference=${ra(2)}`,
        `company=${a.id} kind=AMOUNT_MISMATCH reference=${ra(3)}`,
        `company=${a.id} kind=RECORDED_NOT_PAID reference=${ra(4)}`,
        `company=${b.id} kind=UNAPPLIED payment=${unapplied.id} invoice=${b.invoiceId}`,
        `company=${b.id} kind=UNAPPLIED payment=${refunded.id} invoice=${b.invoiceId}`,
        `company=none kind=UNKNOWN_REFERENCE reference=${unknownRef}`,
      ]) {
        expect(log).toContain(`paystack mismatch ${expected}`);
      }
      expect(log.match(/paystack mismatch company=[^ ]+ kind=/g)).toHaveLength(6);
      // Informational, never counted: the 49 h old unapplied payment, the refund, the reference in another format.
      expect(log).toContain(`paystack info company=${b.id} unapplied older than 48 h (not counted; resolve in the platform console): count=1 first=${older.id}`);
      expect(log).toContain(`paystack info company=${b.id} refunded (unapplied payment reversed at Paystack; not counted) reference=${rb(2)} payment=${refunded.id}`);
      expect(log).toContain("paystack info company=none references outside Raseed's format (not counted): count=1");
      expect(log).not.toContain('ext_other_1');
      expect(log).not.toContain(`payment=${older.id}`);
      // ONE event per company with findings, and one for the references nobody owns (no company).
      const events = reports.filter((r) => r.err instanceof PaystackMismatchError);
      expect(events).toHaveLength(3);
      expect(reports).toHaveLength(3);
      const eventOf = (companyId: string | undefined) => events.find((r) => r.ctx.companyId === companyId)!;
      expect((eventOf(a.id).err as Error).message).toBe(
        `paystack mismatch company=${a.id} findings=3 ids=3 kinds=PAID_NOT_RECORDED:1,AMOUNT_MISMATCH:1,RECORDED_NOT_PAID:1 first=${ra(2)},${ra(3)},${ra(4)}`,
      );
      expect((eventOf(b.id).err as Error).message).toBe(`paystack mismatch company=${b.id} findings=2 ids=2 kinds=UNAPPLIED:2 first=${unapplied.id},${refunded.id}`);
      expect((eventOf(undefined).err as Error).message).toBe(`paystack mismatch company=none findings=1 ids=1 kinds=UNKNOWN_REFERENCE:1 first=${unknownRef}`);
      // The global event carries the call's request id (fix round 1), and no company.
      expect(eventOf(undefined).ctx).toEqual({ requestId: expect.any(String) });
      expect(eventOf(a.id).ctx).toEqual({ companyId: a.id, requestId: expect.any(String) });

      // Alerts only: nothing written anywhere.
      expect({ a: await snapshotTenant(ctx, a.id), b: await snapshotTenant(ctx, b.id), ...(await counts()) }).toEqual(before);

      // Paged one company per call: each call reads the list once (prepare), the unknown reference is reported once
      // (runGlobal, the call with no cursor), and the run's total is the same.
      const paged = paystack((url) => json(200, pages[Number(url.searchParams.get('page')) - 1]));
      const saved = JOB_LIMITS.companiesPerCall;
      JOB_LIMITS.companiesPerCall = 1;
      reports.length = 0;
      const calls: { findings: number; nextCursor: string | null }[] = [];
      try {
        let cursor: string | null = null;
        do {
          const r = jobRunResultSchema.parse((await job('paystack-reconcile', cursor === null ? {} : { cursor }).expect(200)).body);
          calls.push(r);
          cursor = r.nextCursor;
        } while (cursor !== null && calls.length < 5);
      } finally {
        JOB_LIMITS.companiesPerCall = saved;
        paged.restore();
      }
      expect(calls).toHaveLength(2);
      expect(calls[0]!.findings + calls[1]!.findings).toBe(6);
      expect(paged.calls.map((c) => c.url.searchParams.get('page'))).toEqual(['1', '2', '1', '2']);
      expect(reports.filter((r) => r.ctx.companyId === undefined)).toHaveLength(1);
      expect(reports).toHaveLength(3);
    });

    it('refunds recorded with billing:refund (M17c, C8): reversed and refunded in full, or a success refunded in part, is matched; a reversed one not refunded in full is reported', async () => {
      const c = await company('Refunded');
      const ref = (n: number) => providerReference(c.invoiceId, n);
      const refund = (paymentId: string, amountKes: number) =>
        ctx.owner.paymentRefund.create({ data: { companyId: c.id, paymentId, amountKes, reason: 'WRONG_PLAN', endAccess: 'NONE', recordedBy: 'cli:test' } });
      for (let n = 1; n <= 4; n++) await attempt(c, ref(n), ago(6 * HOUR));
      await refund((await payment(c, ref(1), 4500, ago(5 * HOUR))).id, 4500); // reversed, refunded in full: matched
      await refund((await payment(c, ref(2), 4500, ago(5 * HOUR))).id, 1000); // reversed, refunded in part: reported
      await refund((await payment(c, ref(3), 4500, ago(5 * HOUR))).id, 1000); // a success refunded in part: matched
      await payment(c, ref(4), 4500, ago(5 * HOUR)); // reversed, no refund on record: reported
      const http = paystack(() =>
        json(
          200,
          body(
            [ptx(ref(1), 'reversed', 4500, ago(5 * HOUR)), ptx(ref(2), 'reversed', 4500, ago(5 * HOUR)), ptx(ref(3), 'success', 4500, ago(5 * HOUR)), ptx(ref(4), 'reversed', 4500, ago(5 * HOUR))],
            1,
            1,
          ),
        ),
      );
      try {
        expect((await job('paystack-reconcile').expect(200)).body).toEqual({ job: 'paystack-reconcile', processed: 1, findings: 2, nextCursor: null });
      } finally {
        http.restore();
      }
      const log = lines.join('\n');
      expect(log.match(/paystack mismatch company=[^ ]+ kind=[^ ]+ reference=[A-Za-z0-9._=-]+/g)).toEqual([
        `paystack mismatch company=${c.id} kind=RECORDED_NOT_PAID reference=${ref(2)}`,
        `paystack mismatch company=${c.id} kind=RECORDED_NOT_PAID reference=${ref(4)}`,
      ]);
    });

    it('a provider outage makes the job call 503 and the cron pings /fail', async () => {
      const c = await company('Paystack down');
      const unapplied = await payment(c, 'BANK-1', 100, ago(HOUR), false);
      await ctx.owner.auditLog.create({ data: { companyId: c.id, action: 'PAYMENT_UNAPPLIED', entity: 'Payment', entityId: unapplied.id } });

      // Down on the first page, and down on the second page after a good first one: a partial list is never a run.
      const answers: ((url: URL) => Response)[] = [
        () => json(500, { status: false, message: 'Server error' }),
        (url) =>
          url.searchParams.get('page') === '1'
            ? json(200, body([ptx('ext_1', 'success', 900, ago(HOUR))], 1, 2))
            : json(502, { status: false, message: 'Bad gateway' }),
      ];
      for (const answer of answers) {
        const http = paystack(answer);
        try {
          const res = await job('paystack-reconcile').expect(503);
          expect(res.body.code).toBe(ERROR_CODES.PAYMENT_PROVIDER_UNAVAILABLE);
        } finally {
          http.restore();
        }
      }
      // No company ran and nothing was reported as a finding (the unapplied payment is found on the next good run).
      expect(lines.join('\n')).not.toContain('paystack mismatch');
      expect(reports.filter((r) => r.err instanceof PaystackMismatchError)).toEqual([]);
      // docker/ops/backup.sh calls the route with `curl -f`: a 503 is a failed call, so the reconcile heartbeat gets
      // /fail (scripts/ops-job-test.sh "jobs-paystackdown").
    });

    it('with no payment provider configured, only unapplied payments are checked (no outbound call)', async () => {
      const c = await company('No provider');
      const unapplied = await payment(c, 'BANK-2', 100, ago(HOUR), false);
      await ctx.owner.auditLog.create({ data: { companyId: c.id, action: 'PAYMENT_UNAPPLIED', entity: 'Payment', entityId: unapplied.id, at: ago(HOUR) } });
      const fetchSpy = jest.spyOn(globalThis, 'fetch');
      const registrySpy = jest.spyOn(ctx.app.get(PaymentProviderRegistry), 'active').mockReturnValue(null);
      try {
        expect((await job('paystack-reconcile').expect(200)).body).toEqual({ job: 'paystack-reconcile', processed: 1, findings: 1, nextCursor: null });
        expect(fetchSpy).not.toHaveBeenCalled();
      } finally {
        fetchSpy.mockRestore();
        registrySpy.mockRestore();
      }
      expect(lines.join('\n')).toContain(`paystack mismatch company=${c.id} kind=UNAPPLIED payment=${unapplied.id}`);
    });

    it('a resolved unapplied payment (M16, ruling 36) is neither counted nor listed as older; an unresolved one still is', async () => {
      const c = await company('Resolved');
      const marked = async (ref: string, at: Date) => {
        const p = await payment(c, ref, 100, at, false);
        await ctx.owner.auditLog.create({ data: { companyId: c.id, action: 'PAYMENT_UNAPPLIED', entity: 'Payment', entityId: p.id, at } });
        return p;
      };
      const resolvedRecent = await marked('BANK-R1', ago(HOUR));
      const resolvedOld = await marked('BANK-R2', ago(72 * HOUR));
      const open = await marked('BANK-O1', ago(2 * HOUR));
      // The marker POST /platform/payments/:id/resolve writes (platform-admin.e2e-spec.ts proves the route writes it).
      for (const p of [resolvedRecent, resolvedOld]) {
        await ctx.owner.platformAuditLog.create({
          data: { platformAdminId: null, action: 'PAYMENT_UNAPPLIED_RESOLVED', companyId: c.id, details: { paymentId: p.id, invoiceId: c.invoiceId, note: 'refunded' } },
        });
      }
      const registrySpy = jest.spyOn(ctx.app.get(PaymentProviderRegistry), 'active').mockReturnValue(null);
      try {
        expect((await job('paystack-reconcile').expect(200)).body).toEqual({ job: 'paystack-reconcile', processed: 1, findings: 1, nextCursor: null });
      } finally {
        registrySpy.mockRestore();
      }
      const out = lines.join('\n');
      expect(out).toContain(`paystack mismatch company=${c.id} kind=UNAPPLIED payment=${open.id}`);
      expect(out).not.toContain(resolvedRecent.id);
      expect(out).not.toContain(resolvedOld.id);
      expect(out).not.toContain('unapplied older than 48 h');
    });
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
