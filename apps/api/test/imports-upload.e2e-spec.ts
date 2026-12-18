import { createHash, randomUUID } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import type { Prisma } from '@prisma/client';
import {
  apiErrorSchema,
  bilingualCustomHeader,
  bilingualHeader,
  ERROR_CODES,
  EXAMPLE_MARKER,
  IMPORT_MAX_COLUMNS,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_MAX_INFLATED_BYTES,
  IMPORT_TEMPLATES,
  ImportTooLargeReason,
  importJobDtoSchema,
  importJobListItemSchema,
  importJobPageSchema,
  type ImportIssue,
  type ImportKindValue,
  type RoleValue,
} from '@raseed/shared';
import { ImportPipelineRegistry } from '../src/imports/pipeline/registry';
import type { ImportPipeline, ParsedRow, PipelineContext } from '../src/imports/pipeline/types';
import { PrismaService } from '../src/prisma/prisma.service';
import { tenantCreate } from '../src/tenancy/tenant-create';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { pgRejection } from './helpers/pg-error';
import { forgeAccess, makeTenant, type Tenant } from './helpers/tenants';
import { readZip, writeZip, zeroBomb } from './helpers/zip';

/**
 * A stand-in pipeline (Task 2: the real ones are Tasks 3 and 4), registered only in this test app.
 * It flags a blank code as REQUIRED, and its `mode` lets a test change the outcome between upload
 * and commit.
 */
class StubPipeline implements ImportPipeline {
  mode: 'ok' | 'errors-at-commit' | 'db-write-then-throw' = 'ok';
  validated: { rows: ParsedRow[]; ctx: PipelineContext }[] = [];
  committed: { plan: unknown; ctx: PipelineContext }[] = [];
  constructor(
    readonly kind: ImportKindValue,
    private readonly prisma: PrismaService,
  ) {}

  async validate(rows: ParsedRow[], ctx: PipelineContext) {
    this.validated.push({ rows, ctx });
    const issues: ImportIssue[] = rows
      .filter((r) => r.cells['code'] === null && this.kind === 'ITEMS')
      .map((r) => ({ row: r.row, column: 'code', code: 'REQUIRED', severity: 'ERROR' }));
    if (this.mode === 'errors-at-commit' && this.validated.length > 1) {
      issues.push({ row: rows[0]!.row, column: 'code', code: 'ALREADY_EXISTS', severity: 'ERROR' });
    }
    return { issues, plan: { count: rows.length } };
  }

  async commit(plan: unknown, ctx: PipelineContext) {
    this.committed.push({ plan, ctx });
    if (this.mode === 'db-write-then-throw') {
      await this.prisma.db.category.create({ data: tenantCreate<Prisma.CategoryUncheckedCreateInput>({ nameEn: 'Rolled back' }) });
      throw new Error('stub: deliberate failure after a write');
    }
    return { items: (plan as { count: number }).count };
  }
}

const ITEMS = IMPORT_TEMPLATES.ITEMS;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function itemsWorkbook(rows: unknown[][], extraHeaders: string[] = []): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('data');
  ws.addRow([...ITEMS.columns.map((c) => bilingualHeader(c)), ...extraHeaders]);
  ws.addRow([EXAMPLE_MARKER, ...ITEMS.columns.slice(1).map((c) => c.example)]);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** JSON with every object's keys sorted, independent of the API's own helper. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('imports: jobs, upload, template (D-039, A5)', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let prisma: PrismaService;
  let items: StubPipeline;
  let movements: StubPipeline;
  let a: Tenant;
  let b: Tenant;
  let smA: string;
  let smB: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
    prisma = app.get(PrismaService);
    const registry = app.get(ImportPipelineRegistry);
    items = new StubPipeline('ITEMS', prisma);
    movements = new StubPipeline('MOVEMENTS', prisma);
    registry.register(items);
    registry.register(movements);
  });
  afterAll(() => ctx.close());

  const server = () => app.getHttpServer();
  const auth = (t: string) => ({ authorization: `Bearer ${t}` });
  const upload = (t: string, file: Buffer | null, fields: Record<string, string>, name = 'items.xlsx') => {
    let req = request(server()).post('/imports').set(auth(t));
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    return file ? req.attach('file', file, { filename: name, contentType: XLSX }) : req;
  };
  /**
   * Every `runInTenant` call, and how many are open right now. D-049 (A4): the interceptor's read-only
   * pre-check runs one short transaction before the body is read and commits it; A5's rule is that none
   * is OPEN while the body streams or is parsed.
   */
  function watchTransactions() {
    const original = prisma.runInTenant.bind(prisma);
    const seen = { open: 0, calls: [] as Parameters<PrismaService['runInTenant']>[] };
    const spy = jest.spyOn(prisma, 'runInTenant').mockImplementation((async (...args: Parameters<PrismaService['runInTenant']>) => {
      seen.calls.push(args);
      seen.open += 1;
      try {
        return await original(...args);
      } finally {
        seen.open -= 1;
      }
    }) as PrismaService['runInTenant']);
    return { seen, restore: () => spy.mockRestore() };
  }
  const commit = (t: string, id: string, body: object = {}) => request(server()).post(`/imports/${id}/commit`).set(auth(t)).send(body);

  async function roleToken(t: Tenant, role: RoleValue) {
    const user = await ctx.owner.user.create({
      data: {
        companyId: t.companyId,
        homeProjectId: role === 'STOREKEEPER' || role === 'ACCOUNTANT' ? t.projectId : null,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return forgeAccess(t.token, { sub: user.id, role, hpid: user.homeProjectId, sv: 1, did: 'device-x' });
  }

  beforeEach(async () => {
    await resetDb(ctx);
    a = await makeTenant(app, ctx, 'imp-a');
    b = await makeTenant(app, ctx, 'imp-b');
    smA = await roleToken(a, 'STORES_MANAGER');
    smB = await roleToken(b, 'STORES_MANAGER');
    for (const s of [items, movements]) {
      s.mode = 'ok';
      s.validated = [];
      s.committed = [];
    }
    jest.restoreAllMocks();
  });

  const twoRows = () =>
    itemsWorkbook(
      [
        ['CEM-001', 'Cement', '', 'Cement', 'bag', 20, 'no', null, null, null, null, 'red'],
        ['TIL-002', '', 'بلاط', 'Tiles', 'box', '١٢٠٠', true, '60x60', 4, 1.44, 'note', ''],
      ],
      ['Colour'],
    );

  describe('template download', () => {
    it('STORES_MANAGER gets import-items.xlsx (a PK zip) with the company ITEM custom fields; MANAGEMENT gets 403', async () => {
      await ctx.owner.fieldDefinition.create({
        data: { companyId: a.companyId, entity: 'ITEM', key: 'brand', labelEn: 'Brand', labelAr: 'العلامة', type: 'TEXT' },
      });
      await ctx.owner.fieldDefinition.create({
        data: { companyId: a.companyId, entity: 'MOVEMENT', key: 'truck', labelEn: 'Truck', type: 'TEXT' },
      });
      await ctx.owner.fieldDefinition.create({
        data: { companyId: a.companyId, entity: 'ITEM', key: 'old', labelEn: 'Old', type: 'TEXT', active: false },
      });
      const res = await request(server()).get('/imports/templates/ITEMS.xlsx').set(auth(smA)).buffer(true).parse(binary).expect(200);
      expect(res.headers['content-type']).toContain(XLSX);
      expect(res.headers['content-disposition']).toBe('attachment; filename="import-items.xlsx"');
      const body = res.body as Buffer;
      expect(body.subarray(0, 2).toString()).toBe('PK');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(body as unknown as ArrayBuffer);
      const header = (wb.worksheets[0]!.getRow(1).values as unknown[]).slice(1);
      expect(header).toEqual([
        ...ITEMS.columns.map((c) => bilingualHeader(c)),
        bilingualCustomHeader({ key: 'brand', labelEn: 'Brand', labelAr: 'العلامة' }),
      ]);
      // The caller's stored language decides the direction: this user has the default, ar.
      expect(wb.worksheets[0]!.views[0]?.rightToLeft).toBe(true);
      await ctx.owner.user.updateMany({ where: { companyId: a.companyId, role: 'STORES_MANAGER' }, data: { locale: 'en' } });
      const en = await request(server()).get('/imports/templates/ITEMS.xlsx').set(auth(smA)).buffer(true).parse(binary).expect(200);
      const wbEn = new ExcelJS.Workbook();
      await wbEn.xlsx.load(en.body as unknown as ArrayBuffer);
      expect(wbEn.worksheets[0]!.views[0]?.rightToLeft ?? false).toBe(false);

      await request(server()).get('/imports/templates/ITEMS.xlsx').set(auth(a.token)).expect(403);
      await request(server()).get('/imports/templates/TRANSFERS.xlsx').set(auth(smA)).expect(422);
    });

    it('M17 (audit 11j): the ITEMS template lists this company\'s units and category names, never another\'s', async () => {
      const cement = await ctx.owner.category.create({ data: { companyId: a.companyId, nameEn: 'Cement', nameAr: 'أسمنت' } });
      await ctx.owner.item.create({ data: { companyId: a.companyId, code: 'LST-1', nameEn: 'Bag', categoryId: cement.id, unit: 'bag' } });
      const other = await ctx.owner.category.create({ data: { companyId: b.companyId, nameEn: 'Other company paint' } });
      await ctx.owner.item.create({ data: { companyId: b.companyId, code: 'LST-2', nameEn: 'Drum', categoryId: other.id, unit: 'drum' } });
      const res = await request(server()).get('/imports/templates/ITEMS.xlsx').set(auth(smA)).buffer(true).parse(binary).expect(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as unknown as ArrayBuffer);
      const lists = wb.getWorksheet('_lists')!;
      const values: string[] = [];
      lists.eachRow((row) => row.eachCell((cell) => values.push(String(cell.value))));
      expect(values.sort()).toEqual(['Cement', 'bag', 'أسمنت'].sort());
      const unit = ITEMS.columns.findIndex((c) => c.key === 'unit') + 1;
      expect(wb.worksheets[0]!.getCell(3, unit).dataValidation?.type).toBe('list');
      expect(wb.getWorksheet('_raseed')!.getCell('B1').value).toBe(1);
    });

    it('names the project kinds by kind', async () => {
      const res = await request(server()).get('/imports/templates/OPENING_BALANCES.xlsx').set(auth(smA)).buffer(true).parse(binary).expect(200);
      expect(res.headers['content-disposition']).toBe('attachment; filename="import-opening-balances.xlsx"');
    });
  });

  describe('POST /imports', () => {
    it('a valid ITEMS workbook gives 201 with the job, its issues and no rows; the stored rows are ImportCells', async () => {
      const file = await twoRows();
      const res = await upload(smA, file, { kind: 'ITEMS' }).expect(201);
      const job = importJobDtoSchema.parse(res.body);
      expect(res.body).not.toHaveProperty('rows');
      expect(job).toMatchObject({ kind: 'ITEMS', projectId: null, status: 'VALIDATED', fileName: 'items.xlsx', rowCount: 2, summary: null, committedAt: null, planned: { create: 2, update: 0, skip: 0 } });
      expect(job.issues).toEqual([
        { row: 0, column: null, code: 'UNKNOWN_COLUMN', severity: 'WARNING', value: 'Colour', detail: { column: 'L' } },
      ]);

      const stored = await ctx.owner.importJob.findUniqueOrThrow({ where: { id: job.id } });
      expect(stored).toMatchObject({ companyId: a.companyId, date1904: false, fileSha256: sha256(file), status: 'VALIDATED' });
      const rows = stored.rows as unknown as ParsedRow[];
      expect(rows.map((r) => r.row)).toEqual([3, 4]);
      expect(rows[0]!.cells).toMatchObject({ code: { t: 's', v: 'CEM-001' }, minQty: { t: 'n', v: 20 }, nameAr: null });
      expect(rows[1]!.cells).toMatchObject({ minQty: { t: 's', v: '١٢٠٠' }, tracksExpiry: { t: 's', v: 'true' }, m2PerBox: { t: 'n', v: 1.44 } });
      // Rulings F-8, F-8b: per data row, its non-null built-in cells by template key; the unknown `Colour` is left out.
      const keyed = rows.map((r) => Object.fromEntries(Object.entries(r.cells).filter(([, cell]) => cell !== null)));
      expect(stored.rowsSha256).toBe(sha256(canonical(keyed)));

      // The pipeline saw the same rows and a context with the job's identity.
      expect(items.validated).toHaveLength(1);
      expect(items.validated[0]!.ctx).toEqual({ jobId: job.id, projectId: null, date1904: false, acceptNegative: false, createdAt: stored.createdAt });
      expect(items.validated[0]!.rows).toEqual(rows);
    });

    it('the same file hashes the same rows whatever custom fields the company defines meanwhile', async () => {
      const file = await twoRows();
      const first = (await upload(smA, file, { kind: 'ITEMS' }).expect(201)).body as { id: string };
      await ctx.owner.fieldDefinition.create({
        data: { companyId: a.companyId, entity: 'ITEM', key: 'brand', labelEn: 'Brand', type: 'TEXT', required: true },
      });
      const second = (await upload(smA, file, { kind: 'ITEMS' }).expect(201)).body as { id: string };
      const [j1, j2] = await Promise.all([first.id, second.id].map((id) => ctx.owner.importJob.findUniqueOrThrow({ where: { id } })));
      expect(j2!.rowsSha256).toBe(j1!.rowsSha256);
      expect(j2!.rows).toEqual(j1!.rows);
    });

    it('Ruling T2-a: the untouched template uploaded back gives 422 IMPORT_NO_ROWS and no job', async () => {
      const tpl = await request(server()).get('/imports/templates/ITEMS.xlsx').set(auth(smA)).buffer(true).parse(binary).expect(200);
      const res = await upload(smA, tpl.body as Buffer, { kind: 'ITEMS' }).expect(422);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.IMPORT_NO_ROWS });
      expect(items.validated).toHaveLength(0);
      expect(await ctx.owner.importJob.count()).toBe(0);
    });

    it('strips NUL and other control characters from cells and headers instead of failing on jsonb', async () => {
      const headers = ITEMS.columns.map((c) => bilingualHeader(c));
      headers[1] = `Name${'_x0001_'} (English)`;
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('data');
      ws.addRow(headers);
      ws.addRow(['C_x0000_1', 'c_x0000_d', '', 'Cat', 'pcs', null, null, null, null, null, `line one${String.fromCharCode(10)}line two`]);
      const res = await upload(smA, Buffer.from(await wb.xlsx.writeBuffer()), { kind: 'ITEMS' }).expect(201);
      const stored = await ctx.owner.importJob.findUniqueOrThrow({ where: { id: res.body.id } });
      const rows = stored.rows as unknown as ParsedRow[];
      expect(rows[0]!.cells.code).toEqual({ t: 's', v: 'C1' });
      expect(rows[0]!.cells.nameEn).toEqual({ t: 's', v: 'cd' });
      expect(rows[0]!.cells.notes).toEqual({ t: 's', v: 'line one line two' });
    });

    it('a row with errors gives status INVALID', async () => {
      const file = await itemsWorkbook([['', 'No code', '', 'Cat', 'pcs'], ['OK-1', 'Fine', '', 'Cat', 'pcs']]);
      const res = await upload(smA, file, { kind: 'ITEMS' }).expect(201);
      expect(res.body).toMatchObject({ status: 'INVALID', rowCount: 2, issues: [{ row: 3, column: 'code', code: 'REQUIRED', severity: 'ERROR' }] });
    });

    it('a 6 MB file gives 413 FILE_TOO_LARGE; only the read-only pre-check opened a transaction, before the body', async () => {
      const { seen, restore } = watchTransactions();
      const big = Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(6 * 1024 * 1024, 7)]);
      const res = await upload(smA, big, { kind: 'ITEMS' }).catch((e: { response?: request.Response }) => {
        // The server may answer before the client has finished sending; the answer is what counts.
        if (e.response) return e.response;
        throw e;
      });
      expect(res.status).toBe(413);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.FILE_TOO_LARGE });
      restore();
      // Only the A4 pre-check (the default timeout, not the upload's 60 s), already committed.
      expect(seen.calls.map((c) => c[2])).toEqual([undefined]);
      expect(seen.open).toBe(0);
    });

    it("a .txt gives 422 IMPORT_FILE_INVALID, refused before the upload's transaction", async () => {
      const { seen, restore } = watchTransactions();
      const res = await upload(smA, Buffer.from('code,name\nA-1,One\n'), { kind: 'ITEMS' }, 'items.txt').expect(422);
      restore();
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.IMPORT_FILE_INVALID });
      expect(seen.calls.map((c) => c[2])).toEqual([undefined]);
      expect(await ctx.owner.importJob.count()).toBe(0);
    });

    it('M14-j: a workbook that inflates past 50 MB, its headers lying about the sizes, gives 422 IMPORT_TOO_LARGE { reason } before any transaction but the pre-check, and no job', async () => {
      // A real items workbook plus 53 media entries of 1,000,000 zeros, each declaring 10 bytes: ~60 KB on the wire.
      const pad = zeroBomb(1_000_000, 1);
      const bomb = writeZip([
        ...readZip(await itemsWorkbook([['A-1', 'One', null, 'Cat', 'pcs']])),
        ...Array.from({ length: 53 }, (_, i) => ({ name: `xl/media/pad${i}.bin`, raw: pad, declaredSize: 10 })),
      ]);
      expect(bomb.length).toBeLessThan(IMPORT_MAX_FILE_BYTES);
      const { seen, restore } = watchTransactions();
      const res = await upload(smA, bomb, { kind: 'ITEMS' }).expect(422);
      restore();
      expect(res.body).toEqual({
        requestId: expect.any(String),
        code: ERROR_CODES.IMPORT_TOO_LARGE,
        details: { reason: ImportTooLargeReason.INFLATED_SIZE, maxBytes: IMPORT_MAX_INFLATED_BYTES },
      });
      expect(seen.calls.map((c) => c[2])).toEqual([undefined]);
      expect(await ctx.owner.importJob.count()).toBe(0);
    });

    it('M14-j: a 201-column sheet gives 422 IMPORT_TOO_LARGE { reason: COLUMNS, columns, max }', async () => {
      const wide = await itemsWorkbook([['A-1', 'One', null, 'Cat', 'pcs']], Array.from({ length: IMPORT_MAX_COLUMNS + 1 - ITEMS.columns.length }, (_, i) => `extra ${i}`));
      const res = await upload(smA, wide, { kind: 'ITEMS' }).expect(422);
      expect(res.body).toEqual({
        requestId: expect.any(String),
        code: ERROR_CODES.IMPORT_TOO_LARGE,
        details: { reason: ImportTooLargeReason.COLUMNS, columns: IMPORT_MAX_COLUMNS + 1, max: IMPORT_MAX_COLUMNS },
      });
      expect(await ctx.owner.importJob.count()).toBe(0);
    });

    it('a workbook missing a required column gives 422 IMPORT_TEMPLATE_MISMATCH { missing }', async () => {
      const wb = new ExcelJS.Workbook();
      wb.addWorksheet('data').addRow(['code', 'nameEn']);
      const res = await upload(smA, Buffer.from(await wb.xlsx.writeBuffer()), { kind: 'ITEMS' }).expect(422);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.IMPORT_TEMPLATE_MISMATCH, details: { missing: ['category', 'unit'] } });
    });

    it('M17 (audit 11k): a template-version cell other than 1 gives 422 IMPORT_TEMPLATE_MISMATCH { version, expected }; none, or 1, is accepted', async () => {
      const withVersion = async (version: number | null) => {
        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet('data');
        ws.addRow(ITEMS.columns.map((c) => bilingualHeader(c)));
        ws.addRow(['VER-1', 'One', '', 'Cat', 'pcs']);
        if (version !== null) {
          const hidden = wb.addWorksheet('_raseed', { state: 'veryHidden' });
          hidden.getCell('A1').value = '_raseed_template_version';
          hidden.getCell('B1').value = version;
        }
        return Buffer.from(await wb.xlsx.writeBuffer());
      };
      const before = await ctx.owner.importJob.count();
      const refused = await upload(smA, await withVersion(2), { kind: 'ITEMS' }).expect(422);
      expect(refused.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.IMPORT_TEMPLATE_MISMATCH, details: { version: '2', expected: 1 } });
      expect(await ctx.owner.importJob.count()).toBe(before);
      await upload(smA, await withVersion(1), { kind: 'ITEMS' }).expect(201);
      await upload(smA, await withVersion(null), { kind: 'ITEMS' }).expect(201);
    });

    it('no file or an unknown kind gives 422 VALIDATION_FAILED', async () => {
      const file = await twoRows();
      expect((await upload(smA, null, { kind: 'ITEMS' }).expect(422)).body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect((await upload(smA, file, { kind: 'TRANSFERS' }).expect(422)).body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      // Every ImportKind has a pipeline since Task 4b; a kind with none is refused in imports.service.test.ts.
    });

    it('a project kind needs an active project of the company; other kinds refuse one', async () => {
      const wb = new ExcelJS.Workbook();
      wb.addWorksheet('data').addRow(IMPORT_TEMPLATES.MOVEMENTS.columns.map((c) => bilingualHeader(c)));
      wb.worksheets[0]!.addRow(['21/8/26', 'RECEIPT', 'CEM-001', 5]);
      const file = Buffer.from(await wb.xlsx.writeBuffer());
      const noProject = await upload(smA, file, { kind: 'MOVEMENTS' }).expect(422);
      expect(noProject.body.details).toEqual({ fields: [{ path: 'projectId', code: 'custom' }] });
      await upload(smA, await twoRows(), { kind: 'ITEMS', projectId: a.projectId }).expect(422);
      await upload(smA, file, { kind: 'MOVEMENTS', projectId: b.projectId }).expect(404);
      const ok = await upload(smA, file, { kind: 'MOVEMENTS', projectId: a.projectId }).expect(201);
      expect(ok.body).toMatchObject({ projectId: a.projectId, status: 'VALIDATED', rowCount: 1 });
      await ctx.owner.project.update({ where: { id: a.projectId }, data: { status: 'ARCHIVED' } });
      const archived = await upload(smA, file, { kind: 'MOVEMENTS', projectId: a.projectId }).expect(409);
      expect(archived.body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
    });

    it('keeps an Arabic file name as sent', async () => {
      const res = await upload(smA, await twoRows(), { kind: 'ITEMS' }, 'أصناف المخزن.xlsx').expect(201);
      expect(res.body.fileName).toBe('أصناف المخزن.xlsx');
    });

    it('every role but STORES_MANAGER gets 403 on every /imports route', async () => {
      const file = await twoRows();
      const job = (await upload(smA, file, { kind: 'ITEMS' }).expect(201)).body as { id: string };
      for (const t of [a.token, await roleToken(a, 'ACCOUNTANT'), await roleToken(a, 'STOREKEEPER')]) {
        await upload(t, file, { kind: 'ITEMS' }).expect(403);
        await request(server()).get('/imports/templates/ITEMS.xlsx').set(auth(t)).expect(403);
        await request(server()).get('/imports').set(auth(t)).expect(403);
        await request(server()).get(`/imports/${job.id}`).set(auth(t)).expect(403);
        await commit(t, job.id).expect(403);
      }
      expect(await ctx.owner.importJob.count()).toBe(1);
    });

    it('A5: the body streams and is parsed with no transaction open; the upload transaction runs once, after, with 60 s', async () => {
      const { seen, restore } = watchTransactions();
      const file = await twoRows();
      const boundary = `----raseed${Date.now()}`;
      const head = Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="kind"\r\n\r\nITEMS\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="slow.xlsx"\r\nContent-Type: ${XLSX}\r\n\r\n`,
      );
      const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
      const body = Buffer.concat([head, file, tail]);
      const half = head.length + Math.floor(file.length / 2);

      const srv = server() as http.Server;
      if (!srv.listening) await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
      const { port } = srv.address() as AddressInfo;
      const done = new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port,
            method: 'POST',
            path: '/imports',
            headers: { ...auth(smA), 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': body.length },
          },
          (res) => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', (c: string) => (text += c));
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
          },
        );
        req.on('error', reject);
        req.write(body.subarray(0, half));
        setTimeout(() => {
          // Half the file has arrived and the client is stalling: no transaction may be open. Only the
          // A4 read-only pre-check has run, and it has committed.
          try {
            expect({ open: seen.open, calls: seen.calls.length }).toEqual({ open: 0, calls: 1 });
          } catch (e) {
            reject(e);
          }
          req.end(body.subarray(half));
        }, 400);
      });
      const res = await done;
      expect(res.status).toBe(201);
      expect(JSON.parse(res.body)).toMatchObject({ status: 'VALIDATED', rowCount: 2, fileName: 'slow.xlsx' });
      restore();
      expect(seen.calls.map((c) => c[2])).toEqual([undefined, { timeoutMs: 60_000 }]);
    });

    it('A5: the manual transaction still runs the session check: a replaced session gets 401 and no job', async () => {
      const user = await ctx.owner.user.findFirstOrThrow({ where: { companyId: a.companyId, role: 'STORES_MANAGER' } });
      await ctx.owner.user.update({ where: { id: user.id }, data: { sessionVersion: 2 } });
      const res = await upload(smA, await twoRows(), { kind: 'ITEMS' }).expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.SESSION_REPLACED });
      const demoted = await roleToken(a, 'STORES_MANAGER');
      const row = await ctx.owner.user.findFirstOrThrow({ where: { companyId: a.companyId, role: 'STORES_MANAGER', sessionVersion: 1 } });
      await ctx.owner.user.update({ where: { id: row.id }, data: { role: 'MANAGEMENT' } });
      await upload(demoted, await twoRows(), { kind: 'ITEMS' }).expect(401);
      expect(await ctx.owner.importJob.count()).toBe(0);
      // A malformed company claim is still refused before anything else.
      await upload(forgeAccess(smA, { cid: 'not-a-uuid' }), await twoRows(), { kind: 'ITEMS' }).expect(401);
    });
  });

  describe('reads', () => {
    it('GET /imports lists the newest jobs without rows; GET /imports/:id gives one; company B sees neither', async () => {
      const first = (await upload(smA, await twoRows(), { kind: 'ITEMS' }).expect(201)).body as { id: string };
      const second = (await upload(smA, await twoRows(), { kind: 'ITEMS' }, 'second.xlsx').expect(201)).body as { id: string };
      const list = await request(server()).get('/imports').set(auth(smA)).expect(200);
      expect(list.body.map((j: { id: string }) => j.id)).toEqual([second.id, first.id]);
      for (const j of list.body) {
        expect(j).not.toHaveProperty('rows');
        // Ruling T2-c: the list carries counts, not issues.
        expect(j).not.toHaveProperty('issues');
        expect(importJobListItemSchema.strict().parse(j)).toMatchObject({ errorCount: 0, warningCount: 1 });
      }
      const invalid = (await upload(smA, await itemsWorkbook([['', 'a', '', 'Cat', 'pcs'], ['', 'b', '', 'Cat', 'pcs']]), { kind: 'ITEMS' }).expect(201))
        .body as { id: string };
      const listed = (await request(server()).get('/imports').set(auth(smA)).expect(200)).body as { id: string; errorCount: number; warningCount: number }[];
      expect(listed[0]).toMatchObject({ id: invalid.id, errorCount: 2, warningCount: 0 });
      const one = await request(server()).get(`/imports/${first.id}`).set(auth(smA)).expect(200);
      expect(one.body).not.toHaveProperty('rows');
      expect(importJobDtoSchema.parse(one.body).id).toBe(first.id);

      expect((await request(server()).get(`/imports/${first.id}`).set(auth(smB)).expect(404)).body.code).toBe(ERROR_CODES.NOT_FOUND);
      expect((await request(server()).get('/imports').set(auth(smB)).expect(200)).body).toEqual([]);
      await commit(smB, first.id).expect(404);
      await request(server()).get('/imports/not-a-uuid').set(auth(smA)).expect(422);
    });

    describe('paged history (M23 Task 10, D-129)', () => {
      const page = async (t: string, qs: string) => importJobPageSchema.parse((await request(server()).get(`/imports${qs}`).set(auth(t)).expect(200)).body);

      it('pages import history with limit and cursor, newest first, every job once', async () => {
        const ids: string[] = [];
        for (const name of ['one.xlsx', 'two.xlsx', 'three.xlsx']) {
          ids.unshift(((await upload(smA, await twoRows(), { kind: 'ITEMS' }, name).expect(201)).body as { id: string }).id);
        }
        const first = await page(smA, '?limit=2');
        expect(first.imports.map((j) => j.id)).toEqual(ids.slice(0, 2));
        expect(first.nextCursor).not.toBeNull();
        const second = await page(smA, `?limit=2&cursor=${first.nextCursor}`);
        expect(second.imports.map((j) => j.id)).toEqual(ids.slice(2));
        expect(second.nextCursor).toBeNull();
        // A cursor alone pages at the default size.
        expect((await page(smA, `?cursor=${first.nextCursor}`)).imports.map((j) => j.id)).toEqual(ids.slice(2));
      });

      it('with neither key the answer is the bare array as before', async () => {
        await upload(smA, await twoRows(), { kind: 'ITEMS' }).expect(201);
        const res = await request(server()).get('/imports').set(auth(smA)).expect(200);
        expect(Array.isArray(res.body)).toBe(true);
        expect(res.body).toHaveLength(1);
      });

      it('a forged cursor is 422 VALIDATION_FAILED on cursor', async () => {
        for (const cursor of ['not-a-cursor', Buffer.from(JSON.stringify(['x', 'y'])).toString('base64url')]) {
          const res = await request(server()).get(`/imports?cursor=${cursor}`).set(auth(smA)).expect(422);
          const body = apiErrorSchema.parse(res.body);
          expect(body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
          expect(JSON.stringify(body.details)).toContain('cursor');
        }
      });

      it("another company's jobs never appear on a page", async () => {
        await upload(smA, await twoRows(), { kind: 'ITEMS' }).expect(201);
        const own = await page(smA, '?limit=1');
        expect(own.imports).toHaveLength(1);
        expect(await page(smB, '?limit=5')).toEqual({ imports: [], nextCursor: null });
        // A's cursor read as B's pages B's (empty) history, not A's.
        const forged = own.nextCursor ?? Buffer.from(JSON.stringify([new Date().toISOString(), own.imports[0]!.id])).toString('base64url');
        expect((await page(smB, `?limit=5&cursor=${forged}`)).imports).toEqual([]);
      });

      it('limit=101 is 422', async () => {
        const res = await request(server()).get('/imports?limit=101').set(auth(smA)).expect(422);
        expect(apiErrorSchema.parse(res.body).code).toBe(ERROR_CODES.VALIDATION_FAILED);
      });
    });
  });

  describe('POST /imports/:id/commit', () => {
    it('commits a VALIDATED job once: 200 COMMITTED with the summary and one audit row, then 409', async () => {
      const job = (await upload(smA, await twoRows(), { kind: 'ITEMS' }).expect(201)).body as { id: string };
      const spy = jest.spyOn(prisma, 'runInTenant');
      const res = await commit(smA, job.id).expect(200);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]![2]).toEqual({ timeoutMs: 120_000 });
      const dto = importJobDtoSchema.parse(res.body);
      expect(dto).toMatchObject({ status: 'COMMITTED', summary: { items: 2 } });
      expect(dto.committedAt).not.toBeNull();
      expect(dto.committedById).toBe(spy.mock.calls[0]![0].userId);
      // The file-level warning survives the re-validation.
      expect(dto.issues).toEqual([expect.objectContaining({ code: 'UNKNOWN_COLUMN' })]);
      expect(items.committed).toHaveLength(1);
      expect(items.committed[0]!.ctx).toMatchObject({ jobId: job.id, acceptNegative: false });

      const audits = await ctx.owner.auditLog.findMany({ where: { companyId: a.companyId, action: 'IMPORT_COMMITTED' } });
      expect(audits).toHaveLength(1);
      expect(audits[0]).toMatchObject({ entity: 'ImportJob', entityId: job.id });
      expect(audits[0]!.after).toEqual({ jobId: job.id, kind: 'ITEMS', projectId: null, summary: { items: 2 } });

      const again = await commit(smA, job.id, { acceptNegative: true, negativeKey: '0'.repeat(64) }).expect(409);
      expect(again.body.code).toBe(ERROR_CODES.IMPORT_ALREADY_COMMITTED);
      expect(items.committed).toHaveLength(1);
    });

    it('an INVALID job gives 422 IMPORT_HAS_ERRORS and writes nothing', async () => {
      const job = (await upload(smA, await itemsWorkbook([['', 'x', '', 'Cat', 'pcs']]), { kind: 'ITEMS' }).expect(201)).body as { id: string };
      const res = await commit(smA, job.id).expect(422);
      expect(res.body.code).toBe(ERROR_CODES.IMPORT_HAS_ERRORS);
      expect(items.committed).toHaveLength(0);
    });

    it('errors found on re-validation: 200 with the job INVALID and the new issues, nothing written, no audit', async () => {
      const job = (await upload(smA, await twoRows(), { kind: 'ITEMS' }).expect(201)).body as { id: string };
      items.mode = 'errors-at-commit';
      const res = await commit(smA, job.id, { acceptNegative: true, negativeKey: '0'.repeat(64) }).expect(200);
      expect(res.body).toMatchObject({ status: 'INVALID', committedAt: null, summary: null });
      expect(res.body.issues).toEqual([
        expect.objectContaining({ code: 'UNKNOWN_COLUMN' }),
        { row: 3, column: 'code', code: 'ALREADY_EXISTS', severity: 'ERROR' },
      ]);
      expect(items.validated[1]!.ctx.acceptNegative).toBe(true);
      expect(items.committed).toHaveLength(0);
      expect(await ctx.owner.auditLog.count({ where: { action: 'IMPORT_COMMITTED' } })).toBe(0);
      expect((await ctx.owner.importJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('INVALID');
    });

    it('an unexpected failure during the commit rolls everything back and leaves the job VALIDATED for a retry', async () => {
      const job = (await upload(smA, await twoRows(), { kind: 'ITEMS' }).expect(201)).body as { id: string };
      items.mode = 'db-write-then-throw';
      await commit(smA, job.id).expect(500);
      expect(await ctx.owner.category.count({ where: { nameEn: 'Rolled back' } })).toBe(0);
      expect((await ctx.owner.importJob.findUniqueOrThrow({ where: { id: job.id } })).status).toBe('VALIDATED');
      items.mode = 'ok';
      await commit(smA, job.id).expect(200);
    });

    it('refuses an unknown body field', async () => {
      const job = (await upload(smA, await twoRows(), { kind: 'ITEMS' }).expect(201)).body as { id: string };
      expect((await commit(smA, job.id, { force: true }).expect(422)).body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect(items.committed).toHaveLength(0);
    });

    it('refuses a wrongly typed acceptNegative', async () => {
      const job = (await upload(smA, await twoRows(), { kind: 'ITEMS' }).expect(201)).body as { id: string };
      expect((await commit(smA, job.id, { acceptNegative: 'yes' }).expect(422)).body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect(items.committed).toHaveLength(0);
    });
  });

  describe('grants (D-039)', () => {
    it('raseed_app may SELECT and INSERT, UPDATE only the outcome columns, and never DELETE', async () => {
      const job = (await upload(smA, await twoRows(), { kind: 'ITEMS' }).expect(201)).body as { id: string };
      const granted = await ctx.owner.$queryRawUnsafe<{ column_name: string }[]>(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'import_jobs'
           AND has_column_privilege('raseed_app', 'public.import_jobs', column_name, 'UPDATE')`,
      );
      expect(granted.map((r) => r.column_name).sort()).toEqual([
        'committedAt',
        'committedById',
        'issues',
        'reversedAt',
        'reversedById',
        'status',
        'summary',
      ]);
      const table = await ctx.owner.$queryRawUnsafe<{ s: boolean; i: boolean; u: boolean; d: boolean; auth: boolean }[]>(
        `SELECT has_table_privilege('raseed_app', 'public.import_jobs', 'SELECT') AS s,
                has_table_privilege('raseed_app', 'public.import_jobs', 'INSERT') AS i,
                has_table_privilege('raseed_app', 'public.import_jobs', 'UPDATE') AS u,
                has_table_privilege('raseed_app', 'public.import_jobs', 'DELETE') AS d,
                has_any_column_privilege('raseed_auth', 'public.import_jobs', 'SELECT, INSERT, UPDATE, REFERENCES') AS auth`,
      );
      expect(table[0]).toEqual({ s: true, i: true, u: false, d: false, auth: false });

      const tenant = { companyId: a.companyId, userId: a.userId, role: 'STORES_MANAGER' as const, homeProjectId: null };
      const asApp = (sql: string) => prisma.runInTenant(tenant, (db) => db.$executeRawUnsafe(sql, job.id));
      expect((await pgRejection(asApp(`DELETE FROM "import_jobs" WHERE "id" = $1::uuid`))).code).toBe('42501');
      expect((await pgRejection(asApp(`UPDATE "import_jobs" SET "rows" = '[]'::jsonb WHERE "id" = $1::uuid`))).code).toBe('42501');
      expect((await pgRejection(asApp(`UPDATE "import_jobs" SET "rowsSha256" = "rowsSha256" WHERE "id" = $1::uuid`))).code).toBe('42501');
      await expect(asApp(`UPDATE "import_jobs" SET "status" = 'INVALID', "issues" = '[]'::jsonb WHERE "id" = $1::uuid`)).resolves.toBe(1);
    });

    // C24, Task 4: a REVERSED job keeps its commit stamp and carries its own; no other status carries a reversal.
    it('the status CHECKs: COMMITTED and REVERSED carry the commit stamp, REVERSED and only REVERSED the reversal', async () => {
      const job = (await upload(smA, await twoRows(), { kind: 'ITEMS' }).expect(201)).body as { id: string };
      const tenant = { companyId: a.companyId, userId: a.userId, role: 'STORES_MANAGER' as const, homeProjectId: null };
      const asApp = (sql: string, ...params: unknown[]) => prisma.runInTenant(tenant, (db) => db.$executeRawUnsafe(sql, job.id, ...params));
      const stamp = `"committedAt" = now(), "committedById" = $2::uuid`;
      const reversal = `"reversedAt" = now(), "reversedById" = $2::uuid`;

      // REVERSED without its reversal stamp, or without its commit stamp.
      for (const set of [`"status" = 'REVERSED', ${stamp}`, `"status" = 'REVERSED', ${reversal}`]) {
        const refusal = await pgRejection(asApp(`UPDATE "import_jobs" SET ${set} WHERE "id" = $1::uuid`, a.userId));
        expect(refusal.code).toBe('23514');
      }
      // A reversal stamp on a COMMITTED or VALIDATED job.
      for (const set of [`"status" = 'COMMITTED', ${stamp}, ${reversal}`, `${reversal}`]) {
        const refusal = await pgRejection(asApp(`UPDATE "import_jobs" SET ${set} WHERE "id" = $1::uuid`, a.userId));
        expect(refusal.code).toBe('23514');
      }
      // Another company's user as the reverser: the composite foreign key (D-014).
      const foreign = await pgRejection(asApp(`UPDATE "import_jobs" SET "status" = 'REVERSED', ${stamp}, ${reversal} WHERE "id" = $1::uuid`, b.userId));
      expect(foreign.code).toBe('23503');
      // Control: the app role may write the whole reversal (the column grant), and the row then reads REVERSED.
      await expect(asApp(`UPDATE "import_jobs" SET "status" = 'REVERSED', ${stamp}, ${reversal} WHERE "id" = $1::uuid`, a.userId)).resolves.toBe(1);
      const dto = importJobDtoSchema.parse((await request(server()).get(`/imports/${job.id}`).set(auth(smA)).expect(200)).body);
      expect(dto).toMatchObject({ status: 'REVERSED', committedById: a.userId, reversedById: a.userId, reversedAt: expect.any(String) });
    });

    /**
     * C24: a row an import wrote is tagged once, at insert. movements, assets and plan_lines have column UPDATE grants
     * without importJobId, so the grant refuses first (42501); items and categories hold table-level UPDATE, so the
     * trigger refuses (P0001). The superuser owner is refused by the trigger on all five, which proves it is there.
     */
    describe('importJobId cannot be updated by the app role', () => {
      let jobId: string;
      const rows: Record<string, string> = {};
      const tenant = () => ({ companyId: a.companyId, userId: a.userId, role: 'STORES_MANAGER' as const, homeProjectId: null });
      const asApp = (sql: string, ...params: unknown[]) => prisma.runInTenant(tenant(), (db) => db.$executeRawUnsafe(sql, ...params));

      beforeEach(async () => {
        jobId = ((await upload(smA, await twoRows(), { kind: 'ITEMS' }).expect(201)).body as { id: string }).id;
        const ids = {
          categories: randomUUID(),
          items: randomUUID(),
          movements: randomUUID(),
          assets: randomUUID(),
          plan_lines: randomUUID(),
          handItem: randomUUID(),
          handCategory: randomUUID(),
        };
        Object.assign(rows, ids);
        const o = ctx.owner;
        await o.$executeRaw`INSERT INTO categories (id, "companyId", "nameEn", "updatedAt", "importJobId")
          VALUES (${ids.categories}::uuid, ${a.companyId}::uuid, 'Imported', now(), ${jobId}::uuid)`;
        await o.$executeRaw`INSERT INTO items (id, "companyId", code, "nameEn", "categoryId", unit, "updatedAt", "importJobId")
          VALUES (${ids.items}::uuid, ${a.companyId}::uuid, 'IMP-1', 'Imported', ${ids.categories}::uuid, 'bag', now(), ${jobId}::uuid)`;
        await o.$executeRaw`INSERT INTO categories (id, "companyId", "nameEn", "updatedAt")
          VALUES (${ids.handCategory}::uuid, ${a.companyId}::uuid, 'By hand', now())`;
        await o.$executeRaw`INSERT INTO items (id, "companyId", code, "nameEn", "categoryId", unit, "updatedAt")
          VALUES (${ids.handItem}::uuid, ${a.companyId}::uuid, 'HAND-1', 'By hand', ${ids.categories}::uuid, 'bag', now())`;
        await o.$executeRaw`INSERT INTO movements (id, "companyId", "projectId", "itemId", type, direction, qty, "unitPrice",
            "occurredAt", "createdById", "importJobId")
          VALUES (${ids.movements}::uuid, ${a.companyId}::uuid, ${a.projectId}::uuid, ${ids.items}::uuid, 'RECEIPT', 'IN', 5, 2,
            now(), ${a.userId}::uuid, ${jobId}::uuid)`;
        await o.$executeRaw`INSERT INTO assets (id, "companyId", name, "unitPrice", "totalQty", "updatedAt", "importJobId")
          VALUES (${ids.assets}::uuid, ${a.companyId}::uuid, 'Mixer', 100, 1, now(), ${jobId}::uuid)`;
        await o.$executeRaw`INSERT INTO plan_lines (id, "companyId", "projectId", "itemId", "plannedQty", "updatedAt", "importJobId")
          VALUES (${ids.plan_lines}::uuid, ${a.companyId}::uuid, ${a.projectId}::uuid, ${ids.items}::uuid, 10, now(), ${jobId}::uuid)`;
      });

      it.each([
        ['movements', '42501'],
        ['assets', '42501'],
        ['plan_lines', '42501'],
        ['items', 'P0001'],
        ['categories', 'P0001'],
      ])('%s: the app role is refused (%s), and so is the owner (the trigger)', async (table, appCode) => {
        const sql = `UPDATE "${table}" SET "importJobId" = NULL WHERE "id" = $1::uuid`;
        expect((await pgRejection(asApp(sql, rows[table]))).code).toBe(appCode);
        expect((await pgRejection(ctx.owner.$executeRawUnsafe(sql, rows[table]))).code).toBe('P0001');
        const [row] = await ctx.owner.$queryRawUnsafe<{ importJobId: string | null }[]>(
          `SELECT "importJobId" FROM "${table}" WHERE "id" = $1::uuid`,
          rows[table],
        );
        expect(row?.importJobId).toBe(jobId);
      });

      it('a row made by hand cannot be tagged after the fact, and an untouched tag lets other columns change', async () => {
        expect((await pgRejection(asApp(`UPDATE "items" SET "importJobId" = $2::uuid WHERE "id" = $1::uuid`, rows['handItem'], jobId))).code).toBe('P0001');
        // T4 minor: the same NULL -> value refusal on categories (table-level UPDATE, so only the trigger stops it).
        expect((await pgRejection(asApp(`UPDATE "categories" SET "importJobId" = $2::uuid WHERE "id" = $1::uuid`, rows['handCategory'], jobId))).code).toBe('P0001');
        expect((await ctx.owner.category.findUniqueOrThrow({ where: { id: rows['handCategory'] } })).importJobId).toBeNull();
        // Control: the item's ordinary edit, and writing the tag back unchanged (no change, so nothing to refuse).
        await expect(asApp(`UPDATE "items" SET "nameEn" = 'Renamed', "importJobId" = "importJobId" WHERE "id" = $1::uuid`, rows['items'])).resolves.toBe(1);
        await expect(asApp(`UPDATE "categories" SET "nameEn" = 'Renamed' WHERE "id" = $1::uuid`, rows['categories'])).resolves.toBe(1);
      });

      // Task 5 voids imported movements; Task 3's value trigger (BEFORE UPDATE OF voided, ...) and this one are separate.
      it('a tagged movement can still be voided and revalued by the app role', async () => {
        await expect(asApp(`UPDATE "movements" SET "voided" = true WHERE "id" = $1::uuid`, rows['movements'])).resolves.toBe(1);
        await expect(asApp(`UPDATE "movements" SET "unitCost" = 2, "totalValue" = 10 WHERE "id" = $1::uuid`, rows['movements'])).resolves.toBe(1);
      });
    });
  });
});
