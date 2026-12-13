import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES, type RoleValue } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { forgeAccess, makeTenant, type Tenant } from './helpers/tenants';

interface AuditRowOut {
  id: string;
  at: string;
  action: string;
  entity: string;
  entityId: string | null;
  actor: { id: string; name: string } | null;
}

/** The audit log reader (HANDOVER section 13), MANAGEMENT only (D-023), through the real guards. */
describe('GET /audit-logs', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let a: Tenant;
  let b: Tenant;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  const get = (path: string, t = a.token) => request(app.getHttpServer()).get(path).set('authorization', `Bearer ${t}`);

  const row = (t: Tenant, i: number, extra: Record<string, unknown> = {}) =>
    ctx.owner.auditLog.create({
      data: {
        companyId: t.companyId,
        actorId: t.userId,
        action: 'movement.void',
        entity: 'Movement',
        entityId: `m-${i}`,
        at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)),
        ...extra,
      } as never,
    });

  beforeEach(async () => {
    await resetDb(ctx);
    a = await makeTenant(app, ctx, 'aud-a');
    b = await makeTenant(app, ctx, 'aud-b');
  });

  it("management reads its company's trail newest first, filtered by entity and entityId", async () => {
    await row(a, 1);
    await row(a, 2, { entity: 'Transfer', entityId: 't-1', actorId: null });
    await row(a, 3);

    const all = (await get('/audit-logs?entity=Movement').expect(200)).body;
    expect((all.rows as AuditRowOut[]).map((r) => r.entityId)).toEqual(['m-3', 'm-1']);
    expect(all.rows[0].actor).toEqual({ id: a.userId, name: `User ${a.slug}` });
    expect(all.rows[0]).toEqual(expect.objectContaining({ before: null, after: null, ip: null, deviceId: null }));
    expect(all.nextCursor).toBeNull();

    const one = (await get('/audit-logs?entity=Transfer&entityId=t-1').expect(200)).body;
    expect(one.rows).toHaveLength(1);
    expect(one.rows[0].actor).toBeNull();

    const sorted = (await get('/audit-logs').expect(200)).body.rows as AuditRowOut[];
    const ats = sorted.map((r) => r.at);
    expect([...ats].sort().reverse()).toEqual(ats);
  });

  it('filters by action (D-109: the sign-in events of one user)', async () => {
    await row(a, 1, { action: 'USER_LOGIN_FAILED', entity: 'User', entityId: a.userId, actorId: null, ip: '203.0.113.7', deviceId: 'dev-1' });
    await row(a, 2, { action: 'USER_LOGGED_IN', entity: 'User', entityId: a.userId });
    await row(a, 3);

    const failed = (await get('/audit-logs?action=USER_LOGIN_FAILED').expect(200)).body.rows;
    expect(failed).toHaveLength(1);
    expect(failed[0]).toMatchObject({ action: 'USER_LOGIN_FAILED', ip: '203.0.113.7', deviceId: 'dev-1' });
    const mine = (await get(`/audit-logs?action=USER_LOGGED_IN&entity=User&entityId=${a.userId}`).expect(200)).body.rows as AuditRowOut[];
    // makeTenant signed in too, so there may be more than the row above; there is nothing else.
    expect(mine.length).toBeGreaterThan(0);
    expect(new Set(mine.map((r) => `${r.action} ${r.entityId}`))).toEqual(new Set([`USER_LOGGED_IN ${a.userId}`]));
    expect((await get('/audit-logs?action=NOTHING_LIKE_THIS').expect(200)).body.rows).toEqual([]);
    await get(`/audit-logs?action=${'A'.repeat(101)}`).expect(422);
  });

  it('paging is stable across an insert between pages', async () => {
    for (let i = 1; i <= 5; i++) await row(a, i);
    const total = await ctx.owner.auditLog.count({ where: { companyId: a.companyId } });

    const p1 = (await get('/audit-logs?limit=2').expect(200)).body;
    expect(p1.rows).toHaveLength(2);
    expect(p1.nextCursor).toEqual(expect.any(String));

    // A newer row lands between the requests: it must not shift or repeat the older pages.
    await row(a, 100, { at: new Date(Date.now() + 60_000) });

    const seen = [...p1.rows.map((r: AuditRowOut) => r.id)];
    let cursor: string | null = p1.nextCursor;
    while (cursor) {
      const p = (await get(`/audit-logs?limit=2&cursor=${encodeURIComponent(cursor)}`).expect(200)).body;
      seen.push(...p.rows.map((r: AuditRowOut) => r.id));
      cursor = p.nextCursor;
    }
    expect(seen).toHaveLength(total); // the new, newer row is on none of the later pages
    expect(new Set(seen).size).toBe(total);
  });

  it.each<[RoleValue]>([['STORES_MANAGER'], ['STOREKEEPER'], ['ACCOUNTANT']])('%s gets 403', async (role) => {
    const user = await ctx.owner.user.create({
      data: {
        companyId: a.companyId,
        homeProjectId: a.projectId,
        role,
        name: role,
        email: `${role.toLowerCase()}@example.com`,
        passwordHash: 'x',
        sessionVersion: 1,
        activeDeviceId: 'device-x',
      },
    });
    const token = forgeAccess(a.token, { sub: user.id, role, hpid: a.projectId, sv: 1, did: 'device-x' });
    const res = await get('/audit-logs', token).expect(403);
    expect(res.body.error?.code ?? res.body.code).toBe(ERROR_CODES.FORBIDDEN);
  });

  it("another company's rows never appear", async () => {
    await row(a, 1);
    await row(b, 2, { entityId: 'secret-b' });

    const res = (await get('/audit-logs').expect(200)).body.rows as AuditRowOut[];
    expect(res.length).toBeGreaterThan(0);
    expect(res.some((r) => r.entityId === 'secret-b')).toBe(false);
    const filtered = (await get('/audit-logs?entityId=secret-b').expect(200)).body.rows;
    expect(filtered).toEqual([]);
    const foreignActor = (await get(`/audit-logs?actorId=${b.userId}`).expect(200)).body.rows;
    expect(foreignActor).toEqual([]);
  });

  it('a garbage cursor is 422', async () => {
    const res = await get('/audit-logs?cursor=not-a-cursor').expect(422);
    expect(res.body.error?.code ?? res.body.code).toBe(ERROR_CODES.VALIDATION_FAILED);
  });
});
