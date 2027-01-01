import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import type { RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { readPdfText } from './helpers/pdf-text';
import { forgeAccess, makeTenant } from './helpers/tenants';

const PASSWORD = 'correct horse battery';
const DEVICE = 'device-x';
const HOUR = 3_600_000;

/** D-244: the notes to sign, printed through the real renderer. */
describe('printed notes', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let companyId: string;
  let siteA: string;
  let siteB: string;
  let founder: string;
  let sm: string;
  let skA: string;
  let skB: string;
  let accountantA: string;
  let items: string[];

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const post = (path: string, body: object, t = sm) => http().post(path).set('authorization', `Bearer ${t}`).send(body);
  const get = (path: string, t = sm) => http().get(path).set('authorization', `Bearer ${t}`);
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const print = async (path: string, t = sm) => {
    const res = await get(path, t)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    return { text: readPdfText(res.body as Buffer).text, disposition: String(res.headers['content-disposition']) };
  };
  const printed = () => ctx.owner.auditLog.findMany({ where: { companyId, action: 'NOTE_EXPORTED' }, orderBy: { at: 'asc' } });

  async function user(role: RoleValue, home: string | null): Promise<string> {
    const row = await ctx.owner.user.create({
      data: { companyId, homeProjectId: home, role, name: `${role} user`, email: `${randomUUID()}@example.com`, passwordHash: 'not-a-real-hash', sessionVersion: 1, activeDeviceId: DEVICE, locale: 'en' },
    });
    return forgeAccess(founder, { sub: row.id, role, hpid: home, sv: 1, did: DEVICE });
  }

  beforeEach(async () => {
    await resetDb(ctx);
    const email = 'founder@example.com';
    const signup = await http().post('/auth/signup').send({ companyName: 'Dar Construction', name: 'Founder', email, password: PASSWORD, locale: 'en' }).expect(201);
    companyId = signup.body.company.id;
    founder = (await http().post('/auth/login').send({ identifier: email, password: PASSWORD, deviceId: 'device-founder' }).expect(200)).body.accessToken;
    siteA = (await ctx.owner.project.create({ data: { companyId, name: 'Site A' } })).id;
    siteB = (await ctx.owner.project.create({ data: { companyId, name: 'Site B' } })).id;
    sm = await user('STORES_MANAGER', null);
    skA = await user('STOREKEEPER', siteA);
    skB = await user('STOREKEEPER', siteB);
    accountantA = await user('ACCOUNTANT', siteA);
    const category = await ctx.owner.category.create({ data: { companyId, nameEn: 'Materials' } });
    items = [];
    for (const [code, nameEn] of [['CEM-01', 'Cement'], ['SND-01', 'Sand'], ['STL-01', 'Steel']] as const) {
      items.push((await ctx.owner.item.create({ data: { companyId, code, nameEn, categoryId: category.id, unit: 'bag' } })).id);
    }
  });

  const delivery = async () =>
    (
      await post('/movements/receipts', {
        projectId: siteA, occurredAt: ago(3 * HOUR), supplier: 'Bamburi', docNo: 'DN-7',
        lines: [{ itemId: items[0], qty: '1250', unitPrice: '7777' }, { itemId: items[1], qty: '20', unitPrice: '5' }],
      }).expect(201)
    ).body as { id: string; movements: { id: string }[] };

  it('a receipt of several items is one note, from any of its lines, without a price', async () => {
    const doc = await delivery();
    const first = await print(`/movements/${doc.movements[0]!.id}/note.pdf`, skA);
    for (const part of ['Dar Construction', 'Receipt note', 'Site A', 'Bamburi', 'DN-7', 'CEM-01', '1,250', 'SND-01', 'Delivered by', 'Received by', 'Signature']) expect(first.text).toContain(part);
    expect(first.text).not.toMatch(/7,777|9,721,250|Currency|KES/);
    expect(first.text).not.toContain('Corrected');
    const reference = doc.id.slice(0, 8).toUpperCase();
    expect(first.text).toContain(reference);
    expect(first.disposition).toMatch(new RegExp(`filename="receipt-note-${reference}_Site-A_\\d{4}-\\d{2}-\\d{2}\\.pdf"`));
    expect((await print(`/movements/${doc.movements[1]!.id}/note.pdf`)).text).toContain('CEM-01');
    expect((await printed()).map((a) => a.after)).toEqual([{ kind: 'receipt', reference }, { kind: 'receipt', reference }]);
  });

  it('prints what is left after a correction and a void, and marks an entry voided whole', async () => {
    const doc = await delivery();
    const [cement, sand] = doc.movements.map((m) => m.id) as [string, string];
    await post(`/movements/${cement}/correct`, {
      reason: 'Counted again', replacement: { projectId: siteA, itemId: items[0], qty: '1111', unitPrice: '7777', occurredAt: ago(3 * HOUR), supplier: 'Bamburi', docNo: 'DN-7' },
    }).expect(201);
    const corrected = (await print(`/movements/${sand}/note.pdf`)).text;
    expect(corrected).toContain('1,111');
    expect(corrected).not.toContain('1,250');
    // Two papers now carry one reference: the later one says so, and its lines keep their places.
    expect(corrected).toContain('Corrected after it was first recorded');
    expect(corrected.indexOf('CEM-01')).toBeGreaterThan(-1);
    expect(corrected.indexOf('CEM-01')).toBeLessThan(corrected.indexOf('SND-01'));
    await post(`/movements/${sand}/void`, { reason: 'Never came' }).expect(201);
    const left = (await print(`/movements/${sand}/note.pdf`)).text;
    expect(left).toContain('CEM-01');
    expect(left).not.toContain('SND-01');
    expect(left).not.toContain('Voided');
    expect(left).toContain('Corrected after it was first recorded');
    // The rest voided too: each line as it last was, never the corrected one beside its replacement.
    const row = await ctx.owner.movement.findFirstOrThrow({ where: { companyId, replacesMovementId: cement } });
    await post(`/movements/${row.id}/void`, { reason: 'Never came' }).expect(201);
    const whole = (await print(`/movements/${cement}/note.pdf`)).text;
    for (const part of ['1,111', 'SND-01', 'Voided']) expect(whole).toContain(part);
    expect(whole).not.toContain('1,250');

    const alone = (await post('/movements/receipt', { projectId: siteA, itemId: items[2], qty: '4', occurredAt: ago(2 * HOUR) }).expect(201)).body.id as string;
    await post(`/movements/${alone}/void`, { reason: 'Mistake' }).expect(201);
    const gone = (await print(`/movements/${alone}/note.pdf`)).text;
    expect(gone).toContain('STL-01');
    expect(gone).toContain('Voided');
  });

  it('a note of two pages: each names the note, and the signatures are never without a line', async () => {
    const category = await ctx.owner.category.findFirstOrThrow({ where: { companyId } });
    const many: string[] = [];
    for (let n = 101; n <= 132; n++) many.push((await ctx.owner.item.create({ data: { companyId, code: `LONG-${n}`, nameEn: `Material ${n}`, categoryId: category.id, unit: 'pcs' } })).id);
    const doc = (await post('/movements/receipts', { projectId: siteA, occurredAt: ago(HOUR), lines: many.map((itemId) => ({ itemId, qty: '1' })) }).expect(201)).body as { id: string; movements: { id: string }[] };
    for (const locale of ['en', 'ar'] as const) {
      await ctx.owner.user.updateMany({ where: { companyId }, data: { locale } });
      const { text } = await print(`/movements/${doc.movements[0]!.id}/note.pdf`);
      // The facts once, and the foot of the two pages.
      expect(text.match(new RegExp(doc.id.slice(0, 8).toUpperCase(), 'g'))).toHaveLength(3);
      expect(text).toMatch(/2\s*\/\s*2/);
      // The second page repeats the table's head, then has the last two lines and the signatures.
      const head = locale === 'en' ? 'Quantity' : 'الكمية';
      expect(text.split(head)).toHaveLength(3);
      const second = text.slice(text.lastIndexOf(head));
      expect(second).toContain('LONG-131');
      expect(second).toContain('LONG-132');
      expect(second).toContain(locale === 'en' ? 'Received by' : 'استلمها');
    }
  });

  it('an issue names its place; a movement of another type has no note', async () => {
    await delivery();
    const issue = (await post('/movements/issue', { projectId: siteA, itemId: items[0], qty: '3', occurredAt: ago(HOUR), apartment: 'Apt 9' }).expect(201)).body.id as string;
    const { text } = await print(`/movements/${issue}/note.pdf`);
    for (const part of ['Issue note', 'Apt 9', 'Issued by']) expect(text).toContain(part);
    const adjustment = (await post('/movements/adjustment', { projectId: siteA, itemId: items[0], qty: '1', direction: 'IN', occurredAt: ago(HOUR), reason: 'Found' }).expect(201)).body.id as string;
    await get(`/movements/${adjustment}/note.pdf`).expect(404);
    expect(await printed()).toHaveLength(1);
  });

  it('a transfer: to be filled in on its way, then what arrived', async () => {
    await delivery();
    const sent = (await post('/transfers', { fromProjectId: siteA, toProjectId: siteB, occurredAt: ago(HOUR), lines: [{ itemId: items[0], qty: '40' }] }, skA).expect(201)).body as { id: string; lines: { id: string }[] };
    const onTheWay = (await print(`/transfers/${sent.id}/note.pdf`, skB)).text;
    for (const part of ['Transfer note', 'Site A', 'Site B', 'CEM-01', '40', 'Received', 'Driver', 'Sent by']) expect(onTheWay).toContain(part);
    expect(onTheWay).not.toContain('37.125');
    await post(`/transfers/${sent.id}/receive`, { occurredAt: ago(0), lines: [{ lineId: sent.lines[0]!.id, receivedQty: '37.125' }] }, skB).expect(201);
    expect((await print(`/transfers/${sent.id}/note.pdf`, skB)).text).toContain('37.125');
  });

  it('only whoever may read the entry prints it, and a refusal leaves no trace', async () => {
    const id = (await delivery()).movements[0]!.id;
    await print(`/movements/${id}/note.pdf`, accountantA);
    await print(`/movements/${id}/note.pdf`, founder);
    await get(`/movements/${id}/note.pdf`, skB).expect(403);
    const other = await makeTenant(app, ctx, 'other');
    await get(`/movements/${id}/note.pdf`, other.token).expect(404);
    await get(`/movements/${randomUUID()}/note.pdf`).expect(404);
    expect(await printed()).toHaveLength(2);
  });

  it('prints in the reader\'s own language', async () => {
    const id = (await delivery()).movements[0]!.id;
    await ctx.owner.user.updateMany({ where: { companyId }, data: { locale: 'ar' } });
    const { text } = await print(`/movements/${id}/note.pdf`);
    expect(text).toContain('إذن استلام');
    expect(text).toContain('1,250');
  });
});
