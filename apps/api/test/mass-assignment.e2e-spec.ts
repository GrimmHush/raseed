import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, createIssueSchema, type RoleValue } from '@raseed/shared';
import { CompanyService } from '../src/company/company.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant, type Tenant } from './helpers/tenants';

const DAY = 24 * 3_600_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/**
 * Mass assignment (audit-10 items 2 and 45): server-owned columns sent in a body are never written. None of these
 * routes' schemas is `.strict()`, so each answers 2xx with the extra keys dropped (or refuses for its own reason),
 * and the stored row is what the legitimate fields alone would make. Every forged value is a decoy that differs
 * from the real one (the other company, the other user, a fresh uuid, a price off the average), so "ignored" and
 * "applied" cannot look alike.
 */
describe('mass assignment', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let a: Tenant;
  let b: Tenant;
  let categoryId: string;
  let itemId: string;
  /** A STORES_MANAGER of A: the ledger and catalog writer (MANAGEMENT, `a.token`, owns company, users and projects). */
  let sm: { id: string; token: string };

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'patch', path: string, body: object, token = a.token) =>
    http()[method](path).set('authorization', `Bearer ${token}`).send(body);

  /** The server-owned keys a client must never set, each with a decoy value. */
  const forged = () => ({
    companyId: b.companyId,
    role: 'MANAGEMENT',
    unitCost: '0.0100',
    voided: true,
    id: randomUUID(),
    createdById: b.userId,
    plan: 'enterprise',
    planId: 'enterprise',
    status: 'ARCHIVED',
    exportUsed: true,
  });

  async function userOf(role: RoleValue): Promise<{ id: string; token: string }> {
    const user = await ctx.owner.user.create({
      data: {
        companyId: a.companyId,
        homeProjectId: a.projectId,
        role,
        name: `${role} user`,
        email: `${role.toLowerCase()}-${randomUUID()}@example.com`,
        passwordHash: 'not-a-real-hash',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    return { id: user.id, token: forgeAccess(a.token, { sub: user.id, role, hpid: a.projectId, sv: 1, did: 'device-x' }) };
  }
  const storekeeper = () => userOf('STOREKEEPER');

  beforeEach(async () => {
    await resetDb(ctx);
    a = await makeTenant(app, ctx, 'ma-a');
    b = await makeTenant(app, ctx, 'ma-b');
    categoryId = (await ctx.owner.category.create({ data: { companyId: a.companyId, nameEn: 'Cement' } })).id;
    sm = await userOf('STORES_MANAGER');
    itemId = (await ctx.owner.item.create({ data: { companyId: a.companyId, categoryId, code: 'CEM-1', nameEn: 'Cement', unit: 'bag' } })).id;
    // Two prices, so the weighted average (150) differs from either receipt and from the forged unitCost.
    for (const unitPrice of ['100', '200']) {
      await send('post', '/movements/receipt', { projectId: a.projectId, itemId, qty: '10', unitPrice, occurredAt: ago(3 * DAY) }, sm.token).expect(201);
    }
  });

  it('POST /movements/issue: the cost is still the weighted average, and the row is the caller company and user', async () => {
    const sent = forged();
    const res = await send('post', '/movements/issue', { projectId: a.projectId, itemId, qty: '2', occurredAt: ago(DAY), ...sent }, sm.token).expect(201);
    const row = await ctx.owner.movement.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.id).not.toBe(sent.id);
    expect({
      companyId: row.companyId,
      createdById: row.createdById,
      voided: row.voided,
      unitCost: row.unitCost?.toFixed(4),
      type: row.type,
    }).toEqual({ companyId: a.companyId, createdById: sm.id, voided: false, unitCost: '150.0000', type: 'ISSUE' });
    expect(await ctx.owner.movement.count({ where: { id: sent.id } })).toBe(0);
    expect(await ctx.owner.movement.count({ where: { companyId: b.companyId } })).toBe(0);
  });

  it('PATCH /company: only the named settings change; ids, counters, plan and status are untouched', async () => {
    const companyBefore = await ctx.owner.company.findUniqueOrThrow({ where: { id: a.companyId } });
    const subBefore = await ctx.owner.subscription.findUniqueOrThrow({ where: { companyId: a.companyId } });
    const otherBefore = await ctx.owner.company.findUniqueOrThrow({ where: { id: b.companyId } });
    const res = await send('patch', '/company', {
      name: 'Renamed Builders',
      ...forged(),
      nextInvoiceNumber: 999,
      signupEmailKey: 'forged@example.com',
      defaultLocale: 'ar',
      createdAt: '2000-01-01T00:00:00Z',
    }).expect(200);
    expect(res.body.name).toBe('Renamed Builders');

    const { updatedAt: _u, ...after } = await ctx.owner.company.findUniqueOrThrow({ where: { id: a.companyId } });
    const { updatedAt: _b, ...before } = companyBefore;
    expect(after).toEqual({ ...before, name: 'Renamed Builders' });
    expect(await ctx.owner.subscription.findUniqueOrThrow({ where: { companyId: a.companyId } })).toEqual(subBefore);
    expect(await ctx.owner.company.findUniqueOrThrow({ where: { id: b.companyId } })).toEqual(otherBefore);
  });

  it('CompanyService.update writes only the schema fields, even when an extra column reaches it', async () => {
    // The seam behind the HTTP strip: were the schema ever widened or `.passthrough()`, the service still names its
    // columns. A parsed input cannot carry these keys today, so they are handed to the service directly.
    const before = await ctx.owner.company.findUniqueOrThrow({ where: { id: a.companyId } });
    const smuggled = { name: 'Direct', nextInvoiceNumber: 999, defaultLocale: 'ar', signupEmailKey: 'forged@example.com' };
    await app.get(PrismaService).runInTenant(
      { companyId: a.companyId, userId: a.userId, role: 'MANAGEMENT', homeProjectId: null },
      () => app.get(CompanyService).update(smuggled as unknown as Parameters<CompanyService['update']>[0]),
    );
    const after = await ctx.owner.company.findUniqueOrThrow({ where: { id: a.companyId } });
    expect({ name: after.name, nextInvoiceNumber: after.nextInvoiceNumber, defaultLocale: after.defaultLocale, signupEmailKey: after.signupEmailKey }).toEqual({
      name: 'Direct',
      nextInvoiceNumber: before.nextInvoiceNumber,
      defaultLocale: before.defaultLocale,
      signupEmailKey: before.signupEmailKey,
    });
    expect(before.nextInvoiceNumber).not.toBe(999);
    expect(before.defaultLocale).not.toBe('ar');
  });

  it('PATCH /catalog/items/:id: only the item fields change', async () => {
    const before = await ctx.owner.item.findUniqueOrThrow({ where: { id: itemId } });
    await send('patch', `/catalog/items/${itemId}`, { nameEn: 'Cement 50kg', ...forged(), active: true }, sm.token).expect(200);
    const { updatedAt: _u, ...after } = await ctx.owner.item.findUniqueOrThrow({ where: { id: itemId } });
    const { updatedAt: _b, ...rest } = before;
    expect(after).toEqual({ ...rest, nameEn: 'Cement 50kg' });
    expect(await ctx.owner.item.count({ where: { companyId: b.companyId } })).toBe(0);
  });

  it('PATCH /users/:id: a manager renames a colleague and nothing else moves; their own role change is refused', async () => {
    const sk = await storekeeper();
    const { role: _r, ...noRole } = forged();
    const before = await ctx.owner.user.findUniqueOrThrow({ where: { id: sk.id } });
    await send('patch', `/users/${sk.id}`, { name: 'Renamed Keeper', ...noRole }).expect(200);
    const { updatedAt: _u, ...after } = await ctx.owner.user.findUniqueOrThrow({ where: { id: sk.id } });
    const { updatedAt: _b, ...rest } = before;
    expect(after).toEqual({ ...rest, name: 'Renamed Keeper' });

    // `role` is a real field here (MANAGEMENT only), so on oneself it meets the self-change guard, not the strip.
    const selfBefore = await ctx.owner.user.findUniqueOrThrow({ where: { id: a.userId } });
    const res = await send('patch', `/users/${a.userId}`, { name: 'Self', ...forged(), role: 'STOREKEEPER' });
    expect({ status: res.status, body: res.body }).toEqual({ status: 403, body: { requestId: expect.any(String), code: ERROR_CODES.FORBIDDEN, details: { reason: 'SELF_CHANGE' } } });
    expect(await ctx.owner.user.findUniqueOrThrow({ where: { id: a.userId } })).toEqual(selfBefore);
  });

  it('PATCH /me/locale: a storekeeper cannot raise their own role or move company', async () => {
    const sk = await storekeeper();
    await send('patch', '/me/locale', { locale: 'ar', ...forged() }, sk.token).expect(200);
    const row = await ctx.owner.user.findUniqueOrThrow({ where: { id: sk.id } });
    expect({ locale: row.locale, role: row.role, companyId: row.companyId, active: row.active }).toEqual({
      locale: 'ar',
      role: 'STOREKEEPER',
      companyId: a.companyId,
      active: true,
    });
  });

  it('POST /projects: the project is the caller company, active, with a server id', async () => {
    // Room for one more project on the trial plan, so the plan limit is not what answers.
    await ctx.owner.subscription.update({ where: { companyId: a.companyId }, data: { extraProjects: 1 } });
    const sent = forged();
    const res = await send('post', '/projects', { name: 'Forged Site', ...sent, extraSeats: 50 }).expect(201);
    const row = await ctx.owner.project.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.id).not.toBe(sent.id);
    expect({ companyId: row.companyId, status: row.status, extraSeats: row.extraSeats }).toEqual({ companyId: a.companyId, status: 'ACTIVE', extraSeats: 0 });
    expect(await ctx.owner.project.count({ where: { companyId: b.companyId, name: 'Forged Site' } })).toBe(0);
  });

  it('POST /edit-requests: a correction stores the parsed replacement, never the keys the schema does not name', async () => {
    const sk = await storekeeper();
    const issue = (await send('post', '/movements/issue', { projectId: a.projectId, itemId, qty: '2', occurredAt: ago(2 * DAY) }, sk.token).expect(201)).body;
    await ctx.owner.movement.update({ where: { id: issue.id }, data: { createdAt: new Date(Date.now() - 2 * DAY) } });

    const replacement = { projectId: a.projectId, itemId, qty: '3', occurredAt: ago(2 * DAY), ...forged(), note: 'smuggled' };
    const res = await send('post', '/edit-requests', { kind: 'CORRECT', movementId: issue.id, reason: 'wrong quantity', replacement, ...forged() }, sk.token).expect(201);

    const row = await ctx.owner.editRequest.findUniqueOrThrow({ where: { id: res.body.id } });
    expect({ companyId: row.companyId, requestedById: row.requestedById, status: row.status }).toEqual({ companyId: a.companyId, requestedById: sk.id, status: 'PENDING' });
    const proposed = row.proposed as Record<string, unknown>;
    expect(Object.keys(proposed).sort()).toEqual(['itemId', 'occurredAt', 'projectId', 'qty']);
    // What is stored is what the issue schema makes of it, so approval re-parses the same thing.
    expect(createIssueSchema.parse(proposed)).toMatchObject({ projectId: a.projectId, itemId, qty: '3' });
    expect(new Date(proposed.occurredAt as string).getTime()).toBe(new Date(replacement.occurredAt).getTime());
  });

  it('a 150 KB JSON body on an ordinary route is 413 REQUEST_TOO_LARGE and writes nothing', async () => {
    const res = await send('patch', '/me/locale', { locale: 'ar', pad: 'x'.repeat(150 * 1024) }).expect(413);
    expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.REQUEST_TOO_LARGE });
    expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: a.userId } })).locale).toBe('en');
  });
});
