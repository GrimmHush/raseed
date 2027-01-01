import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import ExcelJS from 'exceljs';
import {
  bilingualCustomHeader,
  bilingualHeader,
  ERROR_CODES,
  EXAMPLE_MARKER,
  IMPORT_TEMPLATES,
  type ImportIssue,
  type ImportKindValue,
  type RoleValue,
} from '@raseed/shared';
import { AssetsImportPipeline } from '../src/imports/pipeline/assets.pipeline';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant, type Tenant } from './helpers/tenants';

/**
 * The ITEMS, ASSETS and PLAN_LINES pipelines end to end (D-041): upload, the issue report, commit,
 * and the rows readable through the existing routes. Cells are mixed on purpose: numbers typed as
 * number cells and as text, including Eastern Arabic digits.
 */

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function workbook(kind: ImportKindValue, rows: unknown[][], extraHeaders: string[] = []): Promise<Buffer> {
  const columns = IMPORT_TEMPLATES[kind].columns;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('data');
  ws.addRow([...columns.map((c) => bilingualHeader(c)), ...extraHeaders]);
  ws.addRow([EXAMPLE_MARKER, ...columns.slice(1).map((c) => c.example)]);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const pick = (issues: ImportIssue[]) => issues.map((i) => ({ row: i.row, column: i.column, code: i.code, severity: i.severity }));

describe('imports: ITEMS, ASSETS and PLAN_LINES pipelines (D-041)', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let a: Tenant;
  let sm: string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const server = () => app.getHttpServer();
  const auth = (t: string) => ({ authorization: `Bearer ${t}` });
  const upload = (file: Buffer, fields: Record<string, string>) => {
    let req = request(server()).post('/imports').set(auth(sm));
    for (const [k, v] of Object.entries(fields)) req = req.field(k, v);
    return req.attach('file', file, { filename: 'import.xlsx', contentType: XLSX });
  };
  const commit = (id: string) => request(server()).post(`/imports/${id}/commit`).set(auth(sm)).send({});

  async function roleToken(t: Tenant, role: RoleValue) {
    const user = await ctx.owner.user.create({
      data: {
        companyId: t.companyId,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${Math.random().toString(36).slice(2)}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return forgeAccess(t.token, { sub: user.id, role, hpid: null, sv: 1, did: 'device-x' });
  }

  beforeEach(async () => {
    await resetDb(ctx);
    a = await makeTenant(app, ctx, 'impcat-a');
    sm = await roleToken(a, 'STORES_MANAGER');
  });

  const committedAudits = () => ctx.owner.auditLog.count({ where: { companyId: a.companyId, action: 'IMPORT_COMMITTED' } });

  describe('ITEMS', () => {
    const brandHeader = bilingualCustomHeader({ key: 'brand', labelEn: 'Brand', labelAr: 'العلامة' });

    async function seedCatalog() {
      const cement = await ctx.owner.category.create({ data: { companyId: a.companyId, nameEn: 'Cement' } });
      await ctx.owner.item.create({
        data: { companyId: a.companyId, code: 'OLD-001', nameEn: 'Old item', categoryId: cement.id, unit: 'bag' },
      });
      await ctx.owner.fieldDefinition.create({
        data: { companyId: a.companyId, entity: 'ITEM', key: 'brand', labelEn: 'Brand', labelAr: 'العلامة', type: 'TEXT', required: true },
      });
      return cement;
    }

    // code, nameEn, nameAr, category, unit, minQty, tracksExpiry, dimensions, pcsPerBox, m2PerBox, notes, brand
    const fixedRows = (): unknown[][] => [
      ['CEM-001', 'Cement 50kg', '', 'cement', 'bag', 20, 'no', null, 4, '1.44', null, 'Lafarge'],
      ['til-002', 'Tile', 'بلاط', 'مواد', 'box', '١٢٠٠', 'نعم', '60x60', '4', 1.44, 'glazed', 'RAK'],
    ];

    it('M37: with automatic codes on, blank codes are made at the commit, and the same file is refused the second time', async () => {
      await ctx.owner.company.update({ where: { id: a.companyId }, data: { autoItemCodes: true } });
      const file = await workbook('ITEMS', [['', 'Portland', '', 'Cement', 'bag'], ['', 'White', '', 'Cement', 'bag']]);
      const first = await upload(file, { kind: 'ITEMS' }).expect(201);
      const twin = await upload(file, { kind: 'ITEMS' }).expect(201);
      expect([first.body.status, twin.body.status]).toEqual(['VALIDATED', 'VALIDATED']);
      // Coded by hand between the upload and the confirm: the made codes step over it.
      const cement = await ctx.owner.category.create({ data: { companyId: a.companyId, nameEn: 'Cement' } });
      await ctx.owner.item.create({ data: { companyId: a.companyId, code: 'CEM-001', nameEn: 'Gypsum', categoryId: cement.id, unit: 'bag' } });
      expect((await commit(first.body.id).expect(200)).body.status).toBe('COMMITTED');
      const made = await ctx.owner.item.findMany({ where: { companyId: a.companyId }, orderBy: { code: 'asc' }, select: { code: true, nameEn: true } });
      expect(made).toEqual([{ code: 'CEM-001', nameEn: 'Gypsum' }, { code: 'CEM-002', nameEn: 'Portland' }, { code: 'CEM-003', nameEn: 'White' }]);
      const again = await commit(twin.body.id).expect(200);
      expect(again.body.status).toBe('INVALID');
      expect((again.body.issues as ImportIssue[]).map((i) => i.code)).toContain('ALREADY_IMPORTED');
    });

    it('reports every row issue, refuses the commit, then commits a fixed file once', async () => {
      const cement = await seedCatalog();
      const bad = await upload(
        await workbook(
          'ITEMS',
          [
            ['CEM-001', 'Cement 50kg', '', 'cement', 'bag', 20, 'no', null, 4, '1.44', null, 'Lafarge'],
            ['OLD-001', 'Again', '', 'Cement', 'bag', null, null, null, null, null, null, 'X'],
            ['cem-001', 'Repeat', '', 'Cement', 'bag', null, null, null, null, null, null, 'X'],
            ['TIL-002', '', '', 'مواد', 'box', '١٢٠٠', 'نعم', '60x60', '2.5', null, null, null],
            ['TIL-003', 'Tile 3', '', 'مواد', 'box', null, null, null, null, null, null, 'Y'],
          ],
          [brandHeader],
        ),
        { kind: 'ITEMS' },
      ).expect(201);
      expect(bad.body.status).toBe('INVALID');
      const issues = bad.body.issues as ImportIssue[];
      expect(pick(issues)).toEqual(
        expect.arrayContaining([
          { row: 4, column: 'code', code: 'ALREADY_EXISTS', severity: 'ERROR' },
          { row: 5, column: 'code', code: 'DUPLICATE_IN_FILE', severity: 'ERROR' },
          { row: 6, column: 'nameEn', code: 'REQUIRED', severity: 'ERROR' },
          { row: 6, column: 'pcsPerBox', code: 'INVALID_NUMBER', severity: 'ERROR' },
          { row: 6, column: 'brand', code: 'CUSTOM_FIELD_INVALID', severity: 'ERROR' },
          { row: 6, column: 'category', code: 'NEW_CATEGORY', severity: 'WARNING' },
        ]),
      );
      expect(issues.find((i) => i.code === 'CUSTOM_FIELD_INVALID')?.detail).toEqual({ reason: 'REQUIRED' });
      expect(issues.find((i) => i.code === 'DUPLICATE_IN_FILE')?.detail).toEqual({ firstRow: 3 });
      // Once per new category, on its first row; the valid row 3 has no issue at all.
      expect(issues.filter((i) => i.code === 'NEW_CATEGORY')).toHaveLength(1);
      expect(issues.filter((i) => i.row === 3)).toEqual([]);
      expect(issues.filter((i) => i.row === 7)).toEqual([]);

      const refused = await commit(bad.body.id).expect(422);
      expect(refused.body.code).toBe(ERROR_CODES.IMPORT_HAS_ERRORS);

      // A required custom field whose column the file lacks is missing on every row.
      const noBrand = await upload(await workbook('ITEMS', [['ZZ-1', 'Z', '', 'Cement', 'pcs']]), { kind: 'ITEMS' }).expect(201);
      expect(pick(noBrand.body.issues)).toEqual([{ row: 3, column: 'brand', code: 'CUSTOM_FIELD_INVALID', severity: 'ERROR' }]);

      // Review Focus 2: the same fixed file uploaded twice, both previews valid, both committed.
      const fixed = await workbook('ITEMS', fixedRows(), [brandHeader]);
      const first = await upload(fixed, { kind: 'ITEMS' }).expect(201);
      const second = await upload(fixed, { kind: 'ITEMS' }).expect(201);
      expect(first.body.status).toBe('VALIDATED');
      expect(second.body.status).toBe('VALIDATED');
      expect(pick(first.body.issues)).toEqual([{ row: 4, column: 'category', code: 'NEW_CATEGORY', severity: 'WARNING' }]);

      const done = await commit(first.body.id).expect(200);
      expect(done.body).toMatchObject({ status: 'COMMITTED', summary: { items: 2, categories: 1 } });
      expect(await committedAudits()).toBe(1);
      const audit = await ctx.owner.auditLog.findFirst({ where: { companyId: a.companyId, action: 'IMPORT_COMMITTED' } });
      expect(audit?.after).toEqual({ jobId: first.body.id, kind: 'ITEMS', projectId: null, summary: { items: 2, categories: 1 } });
      expect(await ctx.owner.auditLog.count({ where: { companyId: a.companyId, action: { in: ['ITEM_CREATED', 'CATEGORY_CREATED'] } } })).toBe(0);

      const created = await ctx.owner.category.findFirst({ where: { companyId: a.companyId, nameAr: 'مواد' } });
      expect(created).toMatchObject({ nameAr: 'مواد', nameEn: null });

      const list = await request(server()).get('/catalog/items').set(auth(sm)).expect(200);
      const byCode = Object.fromEntries((list.body.items as { code: string; id: string }[]).map((i) => [i.code, i]));
      const item = async (code: string) => (await request(server()).get(`/catalog/items/${byCode[code]!.id}`).set(auth(sm)).expect(200)).body as unknown;
      expect(Object.keys(byCode).sort()).toEqual(['CEM-001', 'OLD-001', 'TIL-002']);
      expect(await item('CEM-001')).toMatchObject({
        nameEn: 'Cement 50kg',
        nameAr: null,
        categoryId: cement.id,
        unit: 'bag',
        minQty: '20',
        tracksExpiry: false,
        pcsPerBox: 4,
        m2PerBox: '1.44',
        customFields: { brand: 'Lafarge' },
        active: true,
      });
      expect(await item('TIL-002')).toMatchObject({
        nameEn: 'Tile',
        nameAr: 'بلاط',
        categoryId: created!.id,
        minQty: '1200',
        tracksExpiry: true,
        dimensions: '60x60',
        pcsPerBox: 4,
        m2PerBox: '1.44',
        notes: 'glazed',
        customFields: { brand: 'RAK' },
      });

      // The second job re-validates under its lock: the codes now exist, so it turns INVALID and writes nothing.
      const again = await commit(second.body.id).expect(200);
      expect(again.body.status).toBe('INVALID');
      expect(pick(again.body.issues)).toEqual(
        expect.arrayContaining([
          { row: 3, column: 'code', code: 'ALREADY_EXISTS', severity: 'ERROR' },
          { row: 4, column: 'code', code: 'ALREADY_EXISTS', severity: 'ERROR' },
        ]),
      );
      expect(again.body.issues.some((i: ImportIssue) => i.code === 'NEW_CATEGORY')).toBe(false);
      expect(await ctx.owner.item.count({ where: { companyId: a.companyId } })).toBe(3);
      expect(await ctx.owner.category.count({ where: { companyId: a.companyId } })).toBe(2);
      expect(await committedAudits()).toBe(1);

      const twice = await commit(first.body.id).expect(409);
      expect(twice.body.code).toBe(ERROR_CODES.IMPORT_ALREADY_COMMITTED);
    });

    it('Ruling T3-d: a category matching more than one existing category is an error naming them, never a pick', async () => {
      await seedCatalog();
      const lower = await ctx.owner.category.create({ data: { companyId: a.companyId, nameEn: 'tools' } });
      const upper = await ctx.owner.category.create({ data: { companyId: a.companyId, nameEn: 'Tools' } });
      // A category whose Arabic name equals another's English name, case aside, is just as ambiguous.
      const cross = await ctx.owner.category.create({ data: { companyId: a.companyId, nameAr: 'PAINT' } });
      const paint = await ctx.owner.category.create({ data: { companyId: a.companyId, nameEn: 'Paint' } });
      const res = await upload(
        await workbook(
          'ITEMS',
          [
            ['T-1', 'Hammer', '', 'TOOLS', 'pcs', null, null, null, null, null, null, 'B'],
            ['P-1', 'Primer', '', 'paint', 'pcs', null, null, null, null, null, null, 'B'],
            ['C-1', 'Cement', '', 'CEMENT', 'bag', null, null, null, null, null, null, 'B'],
          ],
          [brandHeader],
        ),
        { kind: 'ITEMS' },
      ).expect(201);
      expect(res.body.status).toBe('INVALID');
      expect(pick(res.body.issues)).toEqual([
        { row: 3, column: 'category', code: 'INVALID_VALUE', severity: 'ERROR' },
        { row: 4, column: 'category', code: 'INVALID_VALUE', severity: 'ERROR' },
      ]);
      const [tools, paints] = res.body.issues as ImportIssue[];
      expect(tools!.detail).toEqual({
        reason: 'AMBIGUOUS_CATEGORY',
        candidates: expect.arrayContaining([
          { id: lower.id, nameEn: 'tools', nameAr: null },
          { id: upper.id, nameEn: 'Tools', nameAr: null },
        ]),
      });
      expect((tools!.detail!['candidates'] as unknown[]).length).toBe(2);
      expect((paints!.detail!['candidates'] as { id: string }[]).map((c) => c.id).sort()).toEqual([cross.id, paint.id].sort());
      // Nothing new is proposed for an ambiguous name.
      expect(res.body.issues.some((i: ImportIssue) => i.code === 'NEW_CATEGORY')).toBe(false);
    });

    it('a formula, an over-long text and a bad boolean are row issues; text numbers and Eastern digits are read', async () => {
      await seedCatalog();
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('data');
      ws.addRow([...IMPORT_TEMPLATES.ITEMS.columns.map((c) => bilingualHeader(c)), brandHeader]);
      ws.addRow([1001, 'Numeric code', '', 'Cement', 'bag', '1,250.5', 'maybe', null, null, null, null, 'B']);
      ws.addRow(['X-2', 'x'.repeat(121), '', 'Cement', 'bag', { formula: '1+1', result: 2 }, null, null, null, '-1', null, 'B']);
      const res = await upload(Buffer.from(await wb.xlsx.writeBuffer()), { kind: 'ITEMS' }).expect(201);
      expect(pick(res.body.issues)).toEqual([
        { row: 2, column: 'tracksExpiry', code: 'INVALID_VALUE', severity: 'ERROR' },
        { row: 3, column: 'nameEn', code: 'TOO_LONG', severity: 'ERROR' },
        { row: 3, column: 'minQty', code: 'FORMULA_NOT_ALLOWED', severity: 'ERROR' },
        // m2PerBox -1 parses as a number; the create schema refuses its sign.
        { row: 3, column: 'm2PerBox', code: 'INVALID_VALUE', severity: 'ERROR' },
      ]);
      expect(res.body.issues[3].detail).toMatchObject({ message: expect.any(String) });
    });
  });

  describe('ASSETS', () => {
    it('the same ASSETS data committed twice at once: one commits, the other is ALREADY_IMPORTED (A6)', async () => {
      const file = () =>
        workbook('ASSETS', [
          ['Mixer', 'Plant', 1200, 2, 'M-1;M-2', null],
          ['Ladder', null, '١٥٠', '3', null, 'aluminium'],
        ]);
      const first = await upload(await file(), { kind: 'ASSETS' }).expect(201);
      const second = await upload(await file(), { kind: 'ASSETS' }).expect(201);
      expect([first.body.status, second.body.status]).toEqual(['VALIDATED', 'VALIDATED']);
      // The write is slowed so the first commit's transaction is surely still open when the second
      // runs its check: only the advisory lock then keeps the second from committing too.
      const pipeline = app.get(AssetsImportPipeline);
      const write = pipeline.commit.bind(pipeline);
      const slow = jest.spyOn(pipeline, 'commit').mockImplementation(async (...args: Parameters<typeof write>) => {
        await new Promise((resolve) => setTimeout(resolve, 500));
        return write(...args);
      });
      let results: Awaited<ReturnType<typeof commit>>[];
      try {
        results = await Promise.all([commit(first.body.id), commit(second.body.id)]);
      } finally {
        slow.mockRestore();
      }
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      expect(results.map((r) => r.body.status).sort()).toEqual(['COMMITTED', 'INVALID']);
      const loser = results.find((r) => r.body.status === 'INVALID')!;
      expect(pick(loser.body.issues)).toEqual([{ row: 0, column: null, code: 'ALREADY_IMPORTED', severity: 'ERROR' }]);
      expect(await ctx.owner.asset.count({ where: { companyId: a.companyId } })).toBe(2);
      expect(await committedAudits()).toBe(1);

      // Uploaded again afterwards: refused at the preview.
      const third = await upload(await file(), { kind: 'ASSETS' }).expect(201);
      expect(third.body.status).toBe('INVALID');
      expect(pick(third.body.issues)).toEqual([
        { row: 0, column: null, code: 'ALREADY_IMPORTED', severity: 'ERROR' },
        { row: 3, column: 'name', code: 'DUPLICATE_NAME', severity: 'WARNING' },
        { row: 4, column: 'name', code: 'DUPLICATE_NAME', severity: 'WARNING' },
      ]);
    });

    it('a repeated or existing name is a DUPLICATE_NAME warning only; commit creates the assets', async () => {
      await ctx.owner.asset.create({ data: { companyId: a.companyId, name: 'Drill', unitPrice: '100', totalQty: 1 } });
      // name, category, unitPrice, totalQty, serialNumbers, notes
      const res = await upload(
        await workbook('ASSETS', [
          ['drill', 'Power tools', 450, 4, 'SN1, SN2;SN3;;', 'heavy'],
          ['Ladder', '', '1,250.5', '٣', null, null],
          ['ladder', null, '99', 1, null, null],
        ]),
        { kind: 'ASSETS' },
      ).expect(201);
      expect(res.body.status).toBe('VALIDATED');
      expect(pick(res.body.issues)).toEqual([
        { row: 3, column: 'name', code: 'DUPLICATE_NAME', severity: 'WARNING' },
        { row: 5, column: 'name', code: 'DUPLICATE_NAME', severity: 'WARNING' },
      ]);
      expect(res.body.issues[0].detail).toEqual({ existing: true });
      expect(res.body.issues[1].detail).toEqual({ firstRow: 4 });

      const done = await commit(res.body.id).expect(200);
      expect(done.body).toMatchObject({ status: 'COMMITTED', summary: { assets: 3 } });
      expect(await committedAudits()).toBe(1);

      const list = await request(server()).get('/assets').set(auth(sm)).expect(200);
      const imported = (list.body as { name: string; unitPrice: string }[]).filter((x) => x.name !== 'Drill' || x.unitPrice !== '100');
      expect(imported).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'drill', category: 'Power tools', unitPrice: '450', totalQty: 4, availableQty: 4, value: '1800' }),
          expect.objectContaining({ name: 'Ladder', category: null, unitPrice: '1250.5', totalQty: 3, value: '3751.5' }),
          expect.objectContaining({ name: 'ladder', unitPrice: '99', totalQty: 1 }),
        ]),
      );
      const drill = await ctx.owner.asset.findFirst({ where: { companyId: a.companyId, name: 'drill' } });
      expect(drill).toMatchObject({ serialNumbers: ['SN1', 'SN2', 'SN3'], notes: 'heavy' });
    });

    it('a fractional quantity and a negative price are errors', async () => {
      const res = await upload(
        await workbook('ASSETS', [
          ['Saw', null, '-5', 2, null, null],
          ['Saw 2', null, 10, '2.5', null, null],
          // Past int4: the shared schema's cap refuses it, so the commit can never 500 on it.
          ['Saw 3', null, 10, 3000000000, null, null],
          ['Saw 4', null, 10, '1,000,000', null, null],
        ]),
        { kind: 'ASSETS' },
      ).expect(201);
      expect(res.body.status).toBe('INVALID');
      expect(pick(res.body.issues)).toEqual([
        { row: 3, column: 'unitPrice', code: 'INVALID_VALUE', severity: 'ERROR' },
        { row: 4, column: 'totalQty', code: 'INVALID_NUMBER', severity: 'ERROR' },
        { row: 5, column: 'totalQty', code: 'INVALID_VALUE', severity: 'ERROR' },
      ]);
    });
  });

  describe('PLAN_LINES', () => {
    async function seed() {
      const cat = await ctx.owner.category.create({ data: { companyId: a.companyId, nameEn: 'Cement' } });
      const cem = await ctx.owner.item.create({
        data: { companyId: a.companyId, code: 'CEM-001', nameEn: 'Cement', categoryId: cat.id, unit: 'bag' },
      });
      const til = await ctx.owner.item.create({
        data: { companyId: a.companyId, code: 'TIL-002', nameEn: 'Tile', categoryId: cat.id, unit: 'box' },
      });
      await ctx.owner.projectListEntry.create({ data: { companyId: a.companyId, projectId: a.projectId, kind: 'ELEMENT', value: 'Slab' } });
      await ctx.owner.planLine.create({
        data: { companyId: a.companyId, projectId: a.projectId, itemId: cem.id, block: 'A', element: null, plannedQty: '10' },
      });
      return { cem, til };
    }

    it('normalises tags by the project lists, refuses duplicates and unknown items, then commits', async () => {
      const { cem, til } = await seed();
      // itemCode, block, element, plannedQty
      const bad = await upload(
        await workbook('PLAN_LINES', [
          ['cem-001', '', 'slab', 500],
          ['TIL-002', 'B', 'Beam', '10'],
          ['CEM-001', 'a', '', '٥٠'],
          ['NOPE-1', null, null, 5],
          ['CEM-001', null, 'SLAB', 3],
          ['TIL-002', null, null, '0'],
        ]),
        { kind: 'PLAN_LINES', projectId: a.projectId },
      ).expect(201);
      expect(bad.body.status).toBe('INVALID');
      expect(pick(bad.body.issues)).toEqual([
        { row: 4, column: 'element', code: 'TAG_NOT_IN_LIST', severity: 'ERROR' },
        { row: 5, column: null, code: 'ALREADY_EXISTS', severity: 'ERROR' },
        { row: 6, column: 'itemCode', code: 'UNKNOWN_ITEM', severity: 'ERROR' },
        { row: 7, column: null, code: 'DUPLICATE_IN_FILE', severity: 'ERROR' },
        { row: 8, column: 'plannedQty', code: 'INVALID_VALUE', severity: 'ERROR' },
      ]);
      expect(bad.body.issues[3].detail).toEqual({ firstRow: 3 });

      const fixed = await upload(
        await workbook('PLAN_LINES', [
          ['cem-001', '', 'slab', 500],
          ['TIL-002', 'B', null, '١٢.٥'],
        ]),
        { kind: 'PLAN_LINES', projectId: a.projectId },
      ).expect(201);
      expect(fixed.body).toMatchObject({ status: 'VALIDATED', issues: [] });
      const done = await commit(fixed.body.id).expect(200);
      expect(done.body).toMatchObject({ status: 'COMMITTED', summary: { planLines: 2 } });
      expect(await committedAudits()).toBe(1);

      const lines = await request(server()).get('/plans').query({ projectId: a.projectId }).set(auth(sm)).expect(200);
      const view = (lines.body as { itemId: string; block: string | null; element: string | null; plannedQty: string }[]).map((l) => ({
        itemId: l.itemId,
        block: l.block,
        element: l.element,
        plannedQty: l.plannedQty,
      }));
      expect(view).toEqual(
        expect.arrayContaining([
          { itemId: cem.id, block: 'A', element: null, plannedQty: '10' },
          { itemId: cem.id, block: null, element: 'Slab', plannedQty: '500' },
          { itemId: til.id, block: 'B', element: null, plannedQty: '12.5' },
        ]),
      );
      expect(view).toHaveLength(3);
    });

    it('an archived project refuses the upload with PROJECT_ARCHIVED', async () => {
      await seed();
      await ctx.owner.project.update({ where: { id: a.projectId }, data: { status: 'ARCHIVED' } });
      const res = await upload(await workbook('PLAN_LINES', [['CEM-001', null, null, 5]]), { kind: 'PLAN_LINES', projectId: a.projectId }).expect(409);
      expect(res.body.code).toBe(ERROR_CODES.PROJECT_ARCHIVED);
      expect(await ctx.owner.importJob.count({ where: { companyId: a.companyId } })).toBe(0);
    });
  });
  /**
   * C24 (M15 Task 4): every row an import writes carries its job's id, the categories the ITEMS import creates
   * included, so an undo can find them. A row made by hand through the app carries none.
   */
  describe('every row an import writes carries its job id', () => {
    const post = (path: string, body: object) => request(server()).post(path).set(auth(sm)).send(body);

    it('ITEMS: the items and the categories it created; an item and a category made by hand have no importJobId', async () => {
      const hand = (await post('/catalog/categories', { nameEn: 'Hand' }).expect(201)).body as { id: string };
      const handItem = (await post('/catalog/items', { code: 'HAND-1', nameEn: 'By hand', categoryId: hand.id, unit: 'bag' }).expect(201)).body as { id: string };
      // code, nameEn, nameAr, category, unit: one row in the hand-made category, two in a new one.
      const res = await upload(
        await workbook('ITEMS', [
          ['IMP-1', 'One', null, 'Hand', 'bag'],
          ['IMP-2', 'Two', null, 'Imported cat', 'box'],
          ['IMP-3', 'Three', null, 'Imported cat', 'box'],
        ]),
        { kind: 'ITEMS' },
      ).expect(201);
      expect(res.body.status).toBe('VALIDATED');
      await commit(res.body.id).expect(200);

      const items = await ctx.owner.item.findMany({ where: { companyId: a.companyId }, select: { id: true, code: true, importJobId: true } });
      expect(items).toHaveLength(4);
      for (const i of items) expect(i.importJobId).toBe(i.id === handItem.id ? null : res.body.id);
      const categories = await ctx.owner.category.findMany({ where: { companyId: a.companyId }, select: { id: true, nameEn: true, importJobId: true } });
      expect(categories).toHaveLength(2);
      expect(categories.find((c) => c.id === hand.id)?.importJobId).toBeNull();
      expect(categories.find((c) => c.id !== hand.id)).toMatchObject({ nameEn: 'Imported cat', importJobId: res.body.id });
    });

    it('ASSETS: every asset it wrote; an asset made by hand has no importJobId', async () => {
      const hand = (await post('/assets', { name: 'Hand drill', unitPrice: '10', totalQty: 1 }).expect(201)).body as { id: string };
      // name, category, unitPrice, totalQty
      const res = await upload(await workbook('ASSETS', [['Mixer', null, 100, 2], ['Pump', 'Water', 50, 1]]), { kind: 'ASSETS' }).expect(201);
      expect(res.body.status).toBe('VALIDATED');
      await commit(res.body.id).expect(200);

      const assets = await ctx.owner.asset.findMany({ where: { companyId: a.companyId }, select: { id: true, importJobId: true } });
      expect(assets).toHaveLength(3);
      for (const x of assets) expect(x.importJobId).toBe(x.id === hand.id ? null : res.body.id);
    });

    it('PLAN_LINES: every line it wrote; a line made by hand has no importJobId', async () => {
      const cat = (await post('/catalog/categories', { nameEn: 'Cement' }).expect(201)).body as { id: string };
      const cem = (await post('/catalog/items', { code: 'CEM-001', nameEn: 'Cement', categoryId: cat.id, unit: 'bag' }).expect(201)).body as { id: string };
      const hand = (await post('/plans', { projectId: a.projectId, itemId: cem.id, block: 'A', plannedQty: '10' }).expect(201)).body as { id: string };
      // itemCode, block, element, plannedQty
      const res = await upload(await workbook('PLAN_LINES', [['CEM-001', 'B', null, 5], ['CEM-001', 'C', null, 7]]), {
        kind: 'PLAN_LINES',
        projectId: a.projectId,
      }).expect(201);
      expect(res.body).toMatchObject({ status: 'VALIDATED', issues: [] });
      await commit(res.body.id).expect(200);

      const lines = await ctx.owner.planLine.findMany({ where: { companyId: a.companyId }, select: { id: true, importJobId: true } });
      expect(lines).toHaveLength(3);
      for (const l of lines) expect(l.importJobId).toBe(l.id === hand.id ? null : res.body.id);
    });
  });

  describe('issue report workbook (Task 5)', () => {
    const OB = IMPORT_TEMPLATES.OPENING_BALANCES.columns;
    const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    };
    const report = (id: string, token = sm) => request(server()).get(`/imports/${id}/issues.xlsx`).set(auth(token)).buffer(true).parse(binary);

    async function obJob() {
      const cat = await ctx.owner.category.create({ data: { companyId: a.companyId, nameEn: 'Cement' } });
      for (const code of ['CEM-001', 'TIL-002']) {
        await ctx.owner.item.create({ data: { companyId: a.companyId, code, nameEn: code, categoryId: cat.id, unit: 'bag' } });
      }
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('data');
      ws.addRow(OB.map((c) => bilingualHeader(c)));
      ws.addRow([EXAMPLE_MARKER, ...OB.slice(1).map((c) => c.example)]);
      ws.addRow(['CEM-001', 10, '2.5', '1/2/3/4']); // row 3: AMBIGUOUS_DATE
      ws.addRow(['TIL-002', '١٢', 3, new Date('2026-08-22T00:00:00.000Z')]); // row 4: clean (a day over 12, so no DATE_MAY_BE_SWAPPED)
      ws.addRow(['NOPE-9', { formula: '1+1' }, 1, null]); // row 5: UNKNOWN_ITEM, FORMULA_NOT_ALLOWED
      const file = Buffer.from(await wb.xlsx.writeBuffer());
      const res = await request(server())
        .post('/imports')
        .set(auth(sm))
        .field('kind', 'OPENING_BALANCES')
        .field('projectId', a.projectId)
        .attach('file', file, { filename: 'ob.xlsx', contentType: XLSX })
        .expect(201);
      return { id: res.body.id as string, issues: res.body.issues as ImportIssue[], file };
    }

    it('downloads the whole upload with the Issues column, named import-issues-<kind>-<company day>.xlsx', async () => {
      const job = await obJob();
      const res = await report(job.id).expect(200);
      expect(res.headers['content-type']).toContain('spreadsheetml.sheet');
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="import-issues-opening-balances-\d{4}-\d{2}-\d{2}\.xlsx"$/);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as unknown as ArrayBuffer);
      const ws = wb.worksheets[0]!;
      const col = OB.length + 1;
      expect(String(ws.getRow(3).getCell(col).value)).toContain('تاريخ غير واضح');
      expect(String(ws.getRow(3).getCell(col).value)).toContain('"1/2/3/4"');
      expect(ws.getRow(4).getCell(col).value).toBeNull(); // a clean row is included, with nothing in Issues
      expect(ws.getRow(4).getCell(1).value).toBe('TIL-002');
      expect(String(ws.getRow(5).getCell(col).value)).toContain('الصيغ غير مسموحة');
      expect(ws.getRow(5).getCell(2).value).toBeNull();
    });

    // O7 (D-130): the issue report carries company rows, so it is audited; the blank template is not.
    it('an issue report writes IMPORT_ISSUES_EXPORTED; a template writes nothing', async () => {
      const exported = () => ctx.owner.auditLog.findMany({ where: { companyId: a.companyId, action: 'IMPORT_ISSUES_EXPORTED' } });
      const before = await ctx.owner.auditLog.count({ where: { companyId: a.companyId } });
      await request(server()).get('/imports/templates/OPENING_BALANCES.xlsx').set(auth(sm)).buffer(true).parse(binary).expect(200);
      expect(await ctx.owner.auditLog.count({ where: { companyId: a.companyId } })).toBe(before);

      const job = await obJob();
      await report(job.id).expect(200);
      const rows = await exported();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ entity: 'ImportJob', entityId: job.id, after: { jobId: job.id, kind: 'OPENING_BALANCES' } });
      expect(rows[0]!.actorId).not.toBeNull();

      // A job that is not there (or another company's, under RLS) writes nothing.
      await report('00000000-0000-4000-8000-000000000000').expect(404);
      expect(await exported()).toHaveLength(1);
    });

    it('an English-locale user gets English issue words', async () => {
      const job = await obJob();
      await ctx.owner.user.updateMany({ where: { companyId: a.companyId, role: 'STORES_MANAGER' }, data: { locale: 'en' } });
      const res = await report(job.id).expect(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as unknown as ArrayBuffer);
      const cell = String(wb.worksheets[0]!.getRow(3).getCell(OB.length + 1).value);
      expect(cell).toContain('Error - Date: Ambiguous date');
      expect(cell).toContain('"1/2/3/4"');
    });

    it('re-uploading the report unchanged gives the same issue set, apart from the blanked formula cell', async () => {
      const job = await obJob();
      const res = await report(job.id).expect(200);
      const again = await request(server())
        .post('/imports')
        .set(auth(sm))
        .field('kind', 'OPENING_BALANCES')
        .field('projectId', a.projectId)
        .attach('file', res.body as Buffer, { filename: 'import-issues.xlsx', contentType: XLSX })
        .expect(201);
      // Row 5's qty now reads as blank (REQUIRED instead of FORMULA_NOT_ALLOWED); every other issue is identical.
      const before = pick(job.issues.filter((i) => !(i.row === 5 && i.column === 'qty')));
      const after = pick((again.body.issues as ImportIssue[]).filter((i) => !(i.row === 5 && i.column === 'qty')));
      expect(after).toEqual(before);
      expect(job.issues.some((i) => i.row === 5 && i.code === 'FORMULA_NOT_ALLOWED')).toBe(true);
      expect(((again.body.issues as ImportIssue[]).filter((i) => i.code === 'UNKNOWN_COLUMN'))).toEqual([]);
    });

    it("is another company's 404, and only STORES_MANAGER may download", async () => {
      const job = await obJob();
      const b = await makeTenant(app, ctx, 'impcat-b');
      const smB = await roleToken(b, 'STORES_MANAGER');
      await report(job.id, smB).expect(404);
      await report(job.id, await roleToken(a, 'MANAGEMENT')).expect(403);
    });
  });
});
