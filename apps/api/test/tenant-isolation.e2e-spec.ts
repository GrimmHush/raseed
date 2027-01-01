import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ERROR_CODES } from '@raseed/shared';
import { PrismaService } from '../src/prisma/prisma.service';
import { tenantCreate } from '../src/tenancy/tenant-create';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { withoutRequestId } from './helpers/error-contract';
import { forgeAccess, forgeRefresh, makeTenant, type Tenant } from './helpers/tenants';

describe('tenant isolation (HANDOVER section 13)', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let prisma: PrismaService;
  let a: Tenant;
  let b: Tenant;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
    prisma = app.get(PrismaService);
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    a = await makeTenant(app, ctx, 'alpha');
    b = await makeTenant(app, ctx, 'beta');
    // One audit row per tenant, written through the real endpoint.
    for (const [t, locale] of [[a, 'en'], [b, 'ar']] as const) {
      await request(app.getHttpServer())
        .patch('/me/locale')
        .set('Authorization', `Bearer ${t.token}`)
        .send({ locale })
        .expect(200);
    }
    // Known baseline: every user starts at 'en' so locale changes are attributable.
    await ctx.owner.user.updateMany({ data: { locale: 'en' } });
  });

  const asTenant = (t: Tenant) => ({ companyId: t.companyId, userId: t.userId, role: 'MANAGEMENT' as const, homeProjectId: null });
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
  const get = (token: string) => request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${token}`);

  describe('fixtures (so that "sees nothing of B" is meaningful)', () => {
    it('gives each company its own id and real rows of every tenant kind, confirmed outside the API', async () => {
      expect(a.companyId).not.toBe(b.companyId);
      for (const t of [a, b]) {
        expect(await ctx.owner.user.count({ where: { companyId: t.companyId } })).toBe(2);
        expect(await ctx.owner.project.count({ where: { companyId: t.companyId } })).toBe(1);
        expect(await ctx.owner.subscription.count({ where: { companyId: t.companyId } })).toBe(1);
        // Three audited actions per tenant since D-009: the signup, the login
        // makeTenant performs, and the locale change arranged above. Named rather
        // than counted, so a missing one says which.
        const audited = await ctx.owner.auditLog.findMany({
          where: { companyId: t.companyId },
          select: { action: true },
        });
        expect(audited.map((r) => r.action).sort()).toEqual([
          'COMPANY_CREATED',
          'USER_LOCALE_CHANGED',
          'USER_LOGGED_IN',
        ]);
      }
    });
  });

  describe('Prisma layer, as company A', () => {
    it('positive control: A sees its own two users and project', async () => {
      const [users, projects] = await prisma.runInTenant(asTenant(a), (db) =>
        Promise.all([db.user.findMany({ select: { id: true } }), db.project.findMany({ select: { id: true } })]),
      );
      expect(ids(users)).toEqual([a.userId, a.colleagueId].sort());
      expect(ids(projects)).toEqual([a.projectId]);
    });

    it('findMany returns none of B users', async () => {
      const users = await prisma.runInTenant(asTenant(a), (db) => db.user.findMany({ select: { id: true } }));
      expect(ids(users)).not.toContain(b.userId);
      expect(ids(users)).not.toContain(b.colleagueId);
      expect(users).toHaveLength(2);
    });

    it('findUnique by primary key returns null for B user, and finds A own (control)', async () => {
      const [other, own] = await prisma.runInTenant(asTenant(a), (db) =>
        Promise.all([
          db.user.findUnique({ where: { id: b.userId }, select: { id: true } }),
          db.user.findUnique({ where: { id: a.userId }, select: { id: true } }),
        ]),
      );
      expect(other).toBeNull();
      expect(own).toEqual({ id: a.userId });
    });

    it('findUnique by email, a globally unique field, returns null for B (RLS is the only guard here)', async () => {
      // Prisma accepts only unique keys in findUnique's where, so the extension
      // cannot add companyId. The row certainly exists, and the caller knows the key.
      expect(await ctx.owner.user.count({ where: { email: b.email } })).toBe(1);
      const [other, otherColleague, own] = await prisma.runInTenant(asTenant(a), (db) =>
        Promise.all([
          db.user.findUnique({ where: { email: b.email }, select: { id: true } }),
          db.user.findUnique({ where: { email: b.colleagueEmail }, select: { id: true } }),
          db.user.findUnique({ where: { email: a.email }, select: { id: true } }),
        ]),
      );
      expect(other).toBeNull();
      expect(otherColleague).toBeNull();
      expect(own).toEqual({ id: a.userId });
    });

    it('findUniqueOrThrow on B user rejects', async () => {
      await expect(
        prisma.runInTenant(asTenant(a), (db) => db.user.findUniqueOrThrow({ where: { id: b.userId } })),
      ).rejects.toThrow();
    });

    it('update of B user by id rejects and changes nothing', async () => {
      await expect(
        prisma.runInTenant(asTenant(a), (db) => db.user.update({ where: { id: b.userId }, data: { name: 'hijacked' } })),
      ).rejects.toThrow();
      const unchanged = await ctx.owner.user.findUniqueOrThrow({ where: { id: b.userId } });
      expect(unchanged.name).toBe('User beta');
    });

    it('delete of B user by id rejects and the row survives', async () => {
      await expect(
        prisma.runInTenant(asTenant(a), (db) => db.user.delete({ where: { id: b.colleagueId } })),
      ).rejects.toThrow();
      expect(await ctx.owner.user.count({ where: { id: b.colleagueId } })).toBe(1);
    });

    it('updateMany with no filter touches only A rows', async () => {
      const res = await prisma.runInTenant(asTenant(a), (db) => db.user.updateMany({ data: { name: 'renamed' } }));
      expect(res.count).toBe(2);
      expect(await ctx.owner.user.count({ where: { companyId: b.companyId, name: 'renamed' } })).toBe(0);
      expect(await ctx.owner.user.count({ where: { companyId: a.companyId, name: 'renamed' } })).toBe(2);
    });

    it('deleteMany by a shared attribute deletes only A rows', async () => {
      // Both tenants have one STOREKEEPER colleague. (audit_logs is append-only
      // for the app role, so users is the table that can be deleted from.)
      const res = await prisma.runInTenant(asTenant(a), (db) => db.user.deleteMany({ where: { role: 'STOREKEEPER' } }));
      expect(res.count).toBe(1);
      expect(await ctx.owner.user.count({ where: { id: a.colleagueId } })).toBe(0);
      expect(await ctx.owner.user.count({ where: { id: b.colleagueId } })).toBe(1);
    });

    it('deleteMany naming B by id matches nothing', async () => {
      const res = await prisma.runInTenant(asTenant(a), (db) => db.user.deleteMany({ where: { id: b.userId } }));
      expect(res.count).toBe(0);
      expect(await ctx.owner.user.count({ where: { id: b.userId } })).toBe(1);
    });

    it('refuses a forged companyId in where, and leaves BOTH tenants rows untouched', async () => {
      // Rejected, not rewritten: rewriting would turn this into "delete A own rows".
      await expect(
        prisma.runInTenant(asTenant(a), (db) => db.user.deleteMany({ where: { companyId: b.companyId } })),
      ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
      await expect(
        prisma.runInTenant(asTenant(a), (db) => db.user.findMany({ where: { companyId: b.companyId } })),
      ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
      expect(await ctx.owner.user.count({ where: { companyId: a.companyId } })).toBe(2);
      expect(await ctx.owner.user.count({ where: { companyId: b.companyId } })).toBe(2);
    });

    it('neutralises a forged companyId nested in AND: a no-op, not a leak', async () => {
      const res = await prisma.runInTenant(asTenant(a), async (db) => ({
        rows: await db.user.findMany({ where: { AND: [{ companyId: b.companyId }] } }),
        count: await db.user.count({ where: { AND: [{ companyId: b.companyId }] } }),
      }));
      expect(res.rows).toEqual([]);
      expect(res.count).toBe(0);
    });

    it('scopes companies: A sees only itself, and B is unreachable by id', async () => {
      const [all, byUnique, byFilter] = await prisma.runInTenant(asTenant(a), (db) =>
        Promise.all([
          db.company.findMany({ select: { id: true } }),
          db.company.findUnique({ where: { id: b.companyId }, select: { id: true } }),
          db.company.findFirst({ where: { name: 'Company beta' }, select: { id: true } }),
        ]),
      );
      expect(all).toEqual([{ id: a.companyId }]);
      expect(byUnique).toBeNull();
      expect(byFilter).toBeNull();
      // The company key is `id`, so naming B there is a forged key.
      await expect(
        prisma.runInTenant(asTenant(a), (db) => db.company.findMany({ where: { id: b.companyId } })),
      ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
    });

    it('update of company B rejects and changes nothing', async () => {
      await expect(
        prisma.runInTenant(asTenant(a), (db) => db.company.update({ where: { id: b.companyId }, data: { name: 'hijacked' } })),
      ).rejects.toThrow();
      expect((await ctx.owner.company.findUniqueOrThrow({ where: { id: b.companyId } })).name).toBe('Company beta');
    });

    it('scopes subscriptions, including lookup by the unique companyId', async () => {
      const [all, byUnique] = await prisma.runInTenant(asTenant(a), (db) =>
        Promise.all([
          db.subscription.findMany({ select: { companyId: true } }),
          db.subscription.findUnique({ where: { companyId: b.companyId }, select: { companyId: true } }),
        ]),
      );
      expect(all).toEqual([{ companyId: a.companyId }]);
      expect(byUnique).toBeNull();
    });

    it('scopes audit rows: every row A sees is its own, and B rows exist but are invisible', async () => {
      const rows = await prisma.runInTenant(asTenant(a), (db) => db.auditLog.findMany({}));
      // Asserted as "no foreign companyId among them" rather than as a count: the
      // number of auth rows per tenant is D-009's business, the isolation is this
      // test's. The two bounds below keep it meaningful -- A must see something,
      // and B must have rows for "sees nothing of B" to say anything at all.
      expect(rows.length).toBeGreaterThan(0);
      expect([...new Set(rows.map((r) => r.companyId))]).toEqual([a.companyId]);
      expect(await ctx.owner.auditLog.count({ where: { companyId: b.companyId } })).toBeGreaterThan(0);
    });

    it('rejects create, createMany and upsert attributed to B and writes nothing', async () => {
      await expect(
        prisma.runInTenant(asTenant(a), (db) =>
          db.project.create({ data: { name: 'Smuggled', companyId: b.companyId } }),
        ),
      ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
      await expect(
        prisma.runInTenant(asTenant(a), (db) =>
          db.project.createMany({ data: [{ name: 'Smuggled', companyId: b.companyId }] }),
        ),
      ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
      await expect(
        prisma.runInTenant(asTenant(a), (db) =>
          db.project.upsert({
            where: { id: '00000000-0000-4000-8000-000000000001' },
            create: { name: 'Smuggled', companyId: b.companyId },
            update: {},
          }),
        ),
      ).rejects.toMatchObject({ code: ERROR_CODES.FORBIDDEN });
      expect(await ctx.owner.project.count({ where: { name: 'Smuggled' } })).toBe(0);
    });

    it('creates under the context company when no companyId is supplied', async () => {
      const created = await prisma.runInTenant(asTenant(a), (db) =>
        db.project.create({ data: tenantCreate<Prisma.ProjectUncheckedCreateInput>({ name: 'Legit' }) }),
      );
      expect(created.companyId).toBe(a.companyId);
      expect(await ctx.owner.project.count({ where: { companyId: b.companyId, name: 'Legit' } })).toBe(0);
    });

    it('shares the global plans table with both tenants', async () => {
      const [fromA, fromB] = await Promise.all([
        prisma.runInTenant(asTenant(a), (db) => db.plan.count()),
        prisma.runInTenant(asTenant(b), (db) => db.plan.count()),
      ]);
      expect(fromA).toBe(3);
      expect(fromB).toBe(3);
    });

    it('keeps contexts separate under twenty interleaved requests', async () => {
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          prisma.runInTenant(asTenant(i % 2 === 0 ? a : b), (db) => db.user.findMany({ select: { id: true } })),
        ),
      );
      results.forEach((rows, i) => {
        const t = i % 2 === 0 ? a : b;
        expect(ids(rows)).toEqual([t.userId, t.colleagueId].sort());
      });
    });
  });

  describe('Postgres RLS alone (the extension bypassed entirely)', () => {
    // prisma.raw is the unextended client: no filter injection at all. Only the
    // transaction-local setting stands between A and B here.
    const asRawA = <T>(fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
      prisma.raw.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_company_id', ${a.companyId}, true)`;
        return fn(tx);
      });

    it('an unfiltered read sees only A rows, on every tenant table', async () => {
      const seen = await asRawA(async (tx) => ({
        users: await tx.user.findMany({ select: { id: true } }),
        projects: await tx.project.findMany({ select: { id: true } }),
        subscriptions: await tx.subscription.findMany({ select: { companyId: true } }),
        audit: await tx.auditLog.findMany({ select: { companyId: true } }),
        companies: await tx.company.findMany({ select: { id: true } }),
      }));
      expect(ids(seen.users)).toEqual([a.userId, a.colleagueId].sort());
      expect(ids(seen.projects)).toEqual([a.projectId]);
      expect(seen.subscriptions).toEqual([{ companyId: a.companyId }]);
      expect(seen.audit.length).toBeGreaterThan(0);
      expect([...new Set(seen.audit.map((r) => r.companyId))]).toEqual([a.companyId]);
      expect(seen.companies).toEqual([{ id: a.companyId }]);
    });

    it('lookup by B email returns null and update of B user rejects', async () => {
      const found = await asRawA((tx) => tx.user.findUnique({ where: { email: b.email } }));
      expect(found).toBeNull();
      await expect(
        asRawA((tx) => tx.user.update({ where: { id: b.userId }, data: { name: 'hijacked' } })),
      ).rejects.toThrow();
      expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: b.userId } })).name).toBe('User beta');
    });

    it('refuses an insert attributed to B, with the forged companyId passing straight through', async () => {
      await expect(
        asRawA((tx) => tx.project.create({ data: { name: 'Smuggled', companyId: b.companyId } })),
      ).rejects.toThrow();
      expect(await ctx.owner.project.count({ where: { name: 'Smuggled' } })).toBe(0);
    });

    it('sees nothing at all with no tenant setting', async () => {
      expect(await prisma.raw.user.count()).toBe(0);
    });
  });

  describe('HTTP surface', () => {
    describe('GET /me', () => {
      it('each token returns only its own company, and neither body mentions the other', async () => {
        const [ra, rb] = await Promise.all([get(a.token).expect(200), get(b.token).expect(200)]);
        expect(ra.body).toMatchObject({ id: a.userId, email: a.email, company: { id: a.companyId, name: 'Company alpha' } });
        expect(rb.body).toMatchObject({ id: b.userId, email: b.email, company: { id: b.companyId, name: 'Company beta' } });
        const sa = JSON.stringify(ra.body);
        const sb = JSON.stringify(rb.body);
        for (const needle of [b.companyId, b.userId, b.email, 'beta']) expect(sa).not.toContain(needle);
        for (const needle of [a.companyId, a.userId, a.email, 'alpha']) expect(sb).not.toContain(needle);
      });

      it('rejects A user id under B company id, and B user id under A company id', async () => {
        await get(forgeAccess(a.token, { cid: b.companyId })).expect(401);
        await get(forgeAccess(a.token, { sub: b.userId })).expect(401);
        await get(forgeAccess(b.token, { cid: a.companyId })).expect(401);
      });

      it('rejects a forged token the same way as a garbage one', async () => {
        const forged = await get(forgeAccess(a.token, { cid: b.companyId })).expect(401);
        const garbage = await get('not.a.jwt').expect(401);
        expect(withoutRequestId(forged.body)).toEqual(withoutRequestId(garbage.body));
      });
    });

    describe('PATCH /me/locale', () => {
      it('with a plain body, A changes A and B stays put', async () => {
        await request(app.getHttpServer())
          .patch('/me/locale')
          .set('Authorization', `Bearer ${a.token}`)
          .send({ locale: 'ar' })
          .expect(200);
        expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: a.userId } })).locale).toBe('ar');
        expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: b.userId } })).locale).toBe('en');
        expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: b.colleagueId } })).locale).toBe('en');
        const fresh = await ctx.owner.auditLog.findMany({ where: { entityId: a.userId, after: { equals: { locale: 'ar' } } } });
        expect(fresh).toHaveLength(1);
        expect(fresh[0]!.companyId).toBe(a.companyId);
      });

      it('extra body keys naming B cannot steer the write', async () => {
        const bRows = () => ctx.owner.auditLog.count({ where: { companyId: b.companyId } });
        const before = await bRows();
        const res = await request(app.getHttpServer())
          .patch('/me/locale')
          .set('Authorization', `Bearer ${a.token}`)
          .send({ locale: 'ar', id: b.userId, userId: b.userId, companyId: b.companyId });
        expect(res.status).toBe(200);
        expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: b.userId } })).locale).toBe('en');
        // A delta of exactly zero: not one new row under B, whatever B already had.
        expect(await bRows()).toBe(before);
        expect(await ctx.owner.auditLog.count({ where: { entityId: b.userId, companyId: a.companyId } })).toBe(0);
      });

      it('a token naming B company is rejected and writes nothing', async () => {
        const before = await ctx.owner.auditLog.count();
        await request(app.getHttpServer())
          .patch('/me/locale')
          .set('Authorization', `Bearer ${forgeAccess(a.token, { cid: b.companyId })}`)
          .send({ locale: 'ar' })
          .expect(401);
        expect(await ctx.owner.auditLog.count()).toBe(before);
        expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: a.userId } })).locale).toBe('en');
        expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: b.userId } })).locale).toBe('en');
      });
    });

    describe('POST /auth/logout', () => {
      it('ends only the caller session; B token and device binding are untouched', async () => {
        const before = await ctx.owner.user.findUniqueOrThrow({ where: { id: b.userId } });
        await request(app.getHttpServer()).post('/auth/logout').set('Authorization', `Bearer ${a.token}`).expect(204);
        const afterA = await ctx.owner.user.findUniqueOrThrow({ where: { id: a.userId } });
        const afterB = await ctx.owner.user.findUniqueOrThrow({ where: { id: b.userId } });
        expect(afterA.activeDeviceId).toBeNull();
        expect(afterB.sessionVersion).toBe(before.sessionVersion);
        expect(afterB.activeDeviceId).toBe(b.deviceId);
        await get(b.token).expect(200);
        await get(a.token).expect(401);
      });

      it('a token pairing one company with the other user logs nobody out', async () => {
        const snapshot = () =>
          ctx.owner.user.findMany({ select: { id: true, sessionVersion: true, activeDeviceId: true }, orderBy: { id: 'asc' } });
        const before = await snapshot();
        for (const forged of [forgeAccess(a.token, { cid: b.companyId }), forgeAccess(a.token, { sub: b.userId })]) {
          await request(app.getHttpServer()).post('/auth/logout').set('Authorization', `Bearer ${forged}`).expect(401);
        }
        expect(await snapshot()).toEqual(before);
      });
    });

    describe('POST /auth/refresh', () => {
      it('each cookie mints a token for its own tenant only', async () => {
        const [ra, rb] = await Promise.all([
          request(app.getHttpServer()).post('/auth/refresh').set('Cookie', a.refreshCookie).send({}).expect(200),
          request(app.getHttpServer()).post('/auth/refresh').set('Cookie', b.refreshCookie).send({}).expect(200),
        ]);
        expect(ra.body.company.id).toBe(a.companyId);
        expect(rb.body.company.id).toBe(b.companyId);
        expect(ra.body.user.id).toBe(a.userId);
        expect(rb.body.user.id).toBe(b.userId);
        const meA = await get(ra.body.accessToken).expect(200);
        const meB = await get(rb.body.accessToken).expect(200);
        expect(meA.body.company.id).toBe(a.companyId);
        expect(meB.body.company.id).toBe(b.companyId);
      });

      it('rejects a validly signed cookie pairing one company with the other user, and sets no cookie', async () => {
        const ua = await ctx.owner.user.findUniqueOrThrow({ where: { id: a.userId } });
        const ub = await ctx.owner.user.findUniqueOrThrow({ where: { id: b.userId } });
        const crossed = [
          forgeRefresh({ sub: a.userId, cid: b.companyId, sv: ua.sessionVersion, did: ua.activeDeviceId! }),
          forgeRefresh({ sub: b.userId, cid: a.companyId, sv: ub.sessionVersion, did: ub.activeDeviceId! }),
        ];
        for (const token of crossed) {
          const res = await request(app.getHttpServer()).post('/auth/refresh').set('Cookie', `raseed_rt=${token}`).send({}).expect(401);
          expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.UNAUTHENTICATED });
          expect(res.headers['set-cookie']).toBeUndefined();
        }
      });

      it('control: the same forged shape with the matching company is accepted', async () => {
        // Without this, the rejections above could come from a bad forge helper.
        const ua = await ctx.owner.user.findUniqueOrThrow({ where: { id: a.userId } });
        const ok = forgeRefresh({ sub: a.userId, cid: a.companyId, sv: ua.sessionVersion, did: ua.activeDeviceId! });
        await request(app.getHttpServer()).post('/auth/refresh').set('Cookie', `raseed_rt=${ok}`).send({}).expect(200);
      });
    });

    describe('every M1 endpoint, with A tokens against B ids (HANDOVER section 13: through any endpoint)', () => {
      let aMgr: string;
      let aMgmt: string;
      let bCategoryId: string;
      let bItemId: string;
      let bPendingMovementId: string;
      let aPendingMovementId: string;
      let aCategoryId: string;
      let aItemId: string;

      const send = (method: 'get' | 'post' | 'patch', path: string, token: string, body?: object) => {
        const req = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
        return body ? req.send(body) : req;
      };

      /** A refusal that is specifically a 404 NOT_FOUND: a 500, a timeout or a mistyped route would not satisfy it. */
      const notFound = async (req: request.Test) => {
        const res = await req;
        expect(res.status).toBe(404);
        expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
        return res;
      };

      /** A user of the given role made with the admin client, and a token the interceptor accepts for them. */
      async function tokenFor(t: Tenant, role: 'STORES_MANAGER' | 'MANAGEMENT'): Promise<string> {
        const user = await ctx.owner.user.create({
          data: {
            companyId: t.companyId,
            homeProjectId: role === 'STORES_MANAGER' ? t.projectId : null,
            role,
            name: `${role} ${t.slug}`,
            email: `${role.toLowerCase()}-${t.slug}@example.com`,
            passwordHash: 'not-a-real-hash',
            sessionVersion: 1,
            activeDeviceId: 'device-x',
          },
        });
        return forgeAccess(t.token, { sub: user.id, role, hpid: user.homeProjectId, sv: 1, did: 'device-x' });
      }

      /** Everything company B owns that an M1 endpoint can reach, in a comparable form. */
      const snapshot = async (companyId: string) => {
        const where = { companyId };
        const orderBy = { id: 'asc' as const };
        return JSON.parse(
          JSON.stringify({
            categories: await ctx.owner.category.findMany({ where, orderBy }),
            items: await ctx.owner.item.findMany({ where, orderBy }),
            movements: await ctx.owner.movement.findMany({ where, orderBy }),
            balances: await ctx.owner.itemBalance.findMany({ where, orderBy: { itemId: 'asc' } }),
            projects: await ctx.owner.project.findMany({ where, orderBy }),
            users: await ctx.owner.user.findMany({ where, orderBy }),
            audit: await ctx.owner.auditLog.count({ where }),
          }),
        );
      };

      beforeEach(async () => {
        const aTokens = [await tokenFor(a, 'STORES_MANAGER'), await tokenFor(a, 'MANAGEMENT')];
        const bMgr = await tokenFor(b, 'STORES_MANAGER');
        [aMgr, aMgmt] = aTokens as [string, string];

        const make = async (token: string, project: string, tag: string) => {
          const category = (await send('post', '/catalog/categories', token, { nameEn: `Cat ${tag}` }).expect(201)).body.id as string;
          const item = (
            await send('post', '/catalog/items', token, { code: `ITM-${tag}`, nameEn: `Item ${tag}`, categoryId: category, unit: 'bag' }).expect(201)
          ).body.id as string;
          const occurredAt = new Date(Date.now() - 86_400_000).toISOString();
          await send('post', '/movements/receipt', token, { projectId: project, itemId: item, qty: '10', unitPrice: '100', occurredAt }).expect(201);
          const pending = (await send('post', '/movements/receipt', token, { projectId: project, itemId: item, qty: '5', occurredAt }).expect(201)).body.id as string;
          return { category, item, pending };
        };
        const mine = await make(aMgr, a.projectId, 'alpha');
        const theirs = await make(bMgr, b.projectId, 'beta');
        aCategoryId = mine.category;
        aItemId = mine.item;
        bCategoryId = theirs.category;
        bItemId = theirs.item;
        bPendingMovementId = theirs.pending;
        aPendingMovementId = mine.pending;
      });

      it('fixtures: B has a category, an item, two movements and a balance, confirmed outside the API', async () => {
        const where = { companyId: b.companyId };
        expect(await ctx.owner.category.count({ where })).toBe(1);
        expect(await ctx.owner.item.count({ where })).toBe(1);
        expect(await ctx.owner.movement.count({ where })).toBe(2);
        expect(await ctx.owner.itemBalance.count({ where })).toBe(1);
        expect(await ctx.owner.movement.count({ where: { id: bPendingMovementId, pricePending: true } })).toBe(1);
      });

      describe('reads', () => {
        it('lists and searches: A sees only its own categories, items and projects, and a forged companyId query key changes nothing', async () => {
          for (const suffix of ['', `?companyId=${b.companyId}`]) {
            const categories = (await send('get', `/catalog/categories${suffix}`, aMgr).expect(200)).body as { id: string }[];
            expect(categories.map((c) => c.id)).toEqual([aCategoryId]);
            const items = (await send('get', `/catalog/items${suffix}`, aMgr).expect(200)).body.items as { id: string }[];
            expect(items.map((i) => i.id)).toEqual([aItemId]);
            const projects = (await send('get', `/projects${suffix}`, aMgmt).expect(200)).body.projects as { id: string }[];
            expect(projects.map((p) => p.id)).toEqual([a.projectId]);
          }
          // Searching for B's own name finds nothing, though the item exists.
          const found = (await send('get', '/catalog/items?q=beta', aMgr).expect(200)).body.items as unknown[];
          expect(found).toEqual([]);
        });

        it('users: A sees none of B users, listed or by project', async () => {
          const listed = (await send('get', '/users', aMgmt).expect(200)).body as { users: { id: string }[] };
          const ids = listed.users.map((u) => u.id);
          expect(ids).toContain(a.colleagueId);
          expect(ids).not.toContain(b.userId);
          expect(ids).not.toContain(b.colleagueId);
          const byProject = await notFound(send('get', `/users?projectId=${b.projectId}`, aMgmt));
          expect(JSON.stringify(byProject.body)).not.toContain(b.colleagueId);
        });

        it('by id: B item and B project read as NOT_FOUND, never FORBIDDEN, and A own are found (control)', async () => {
          for (const path of [`/catalog/items/${bItemId}`, `/projects/${b.projectId}`]) {
            const res = await notFound(send('get', path, aMgmt));
            expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
          }
          await send('get', `/catalog/items/${aItemId}`, aMgr).expect(200);
          await send('get', `/projects/${a.projectId}`, aMgmt).expect(200);
        });

        it('the item card and the stock balance: B item, B project and the cross pairings are NOT_FOUND', async () => {
          const paths = [
            `/items/${bItemId}/card`,
            `/items/${bItemId}/card?projectId=${a.projectId}`,
            `/items/${bItemId}/card?projectId=${b.projectId}`,
            `/items/${aItemId}/card?projectId=${b.projectId}`,
            `/stock/balance?itemId=${bItemId}`,
            `/stock/balance?itemId=${bItemId}&projectId=${a.projectId}`,
            `/stock/balance?itemId=${aItemId}&projectId=${b.projectId}`,
          ];
          for (const path of paths) {
            const res = await notFound(send('get', path, aMgr));
            expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
            expect(JSON.stringify(res.body)).not.toContain(b.companyId);
          }
          // Control: the same routes answer for A's own item and project.
          await send('get', `/items/${aItemId}/card?projectId=${a.projectId}`, aMgr).expect(200);
          await send('get', `/stock/balance?itemId=${aItemId}&projectId=${a.projectId}`, aMgr).expect(200);
        });

        it('the consolidated card and balance cover A only: B quantities never appear', async () => {
          // A holds 15 (10 + 5 pending); B holds the same, so a leak would double it.
          const card = (await send('get', `/items/${aItemId}/card`, aMgr).expect(200)).body;
          expect(card.balance.qty).toBe('15');
          expect(card.rows).toHaveLength(2);
          expect(new Set(card.rows.map((r: { projectId: string }) => r.projectId))).toEqual(new Set([a.projectId]));
          const stock = (await send('get', `/stock/balance?itemId=${aItemId}`, aMgr).expect(200)).body;
          expect(stock.qty).toBe('15');
        });
      });

      describe('writes', () => {
        it('catalog: A cannot edit B category or item, nor create an item in B category', async () => {
          const before = await snapshot(b.companyId);
          await notFound(send('patch', `/catalog/categories/${bCategoryId}`, aMgr, { nameEn: 'hijacked' }));
          await notFound(send('patch', `/catalog/items/${bItemId}`, aMgr, { nameEn: 'hijacked', active: false }));
          await notFound(send('post', '/catalog/items', aMgr, { code: 'SMUGGLE', nameEn: 'S', categoryId: bCategoryId, unit: 'bag' }));
          expect(await ctx.owner.item.count({ where: { code: 'SMUGGLE' } })).toBe(0);
          expect(await snapshot(b.companyId)).toEqual(before);
          // Controls: the same two PATCH routes succeed on A's own category and item.
          await send('patch', `/catalog/categories/${aCategoryId}`, aMgr, { nameEn: 'Renamed' }).expect(200);
          await send('patch', `/catalog/items/${aItemId}`, aMgr, { nameEn: 'Renamed' }).expect(200);
        });

        it('movements: A cannot post against B item or B project, nor price B movement', async () => {
          const before = await snapshot(b.companyId);
          const aMovements = await ctx.owner.movement.count({ where: { companyId: a.companyId } });
          const occurredAt = new Date().toISOString();
          const cases: [string, object][] = [
            ['/movements/receipt', { projectId: a.projectId, itemId: bItemId, qty: '1', unitPrice: '1', occurredAt }],
            ['/movements/receipt', { projectId: b.projectId, itemId: aItemId, qty: '1', unitPrice: '1', occurredAt }],
            ['/movements/issue', { projectId: a.projectId, itemId: bItemId, qty: '1', occurredAt }],
            ['/movements/issue', { projectId: b.projectId, itemId: bItemId, qty: '1', occurredAt }],
            ['/movements/opening-balance', { projectId: a.projectId, itemId: bItemId, qty: '1', unitCost: '1', occurredAt }],
            ['/movements/opening-balance', { projectId: b.projectId, itemId: aItemId, qty: '1', unitCost: '1', occurredAt }],
          ];
          for (const [path, body] of cases) {
            const res = await send('post', path, aMgr, body);
            expect(res.status).toBe(404);
            expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
          }
          const priced = await notFound(send('patch', `/movements/${bPendingMovementId}/price`, aMgr, { unitPrice: '999' }));
          expect(priced.body.code).toBe(ERROR_CODES.NOT_FOUND);
          expect(await ctx.owner.movement.count({ where: { companyId: a.companyId } })).toBe(aMovements);
          expect(await snapshot(b.companyId)).toEqual(before);
          // Control: the same route prices A's own pending receipt, so the 404s above are about B's id and not a dead route.
          await send('patch', `/movements/${aPendingMovementId}/price`, aMgr, { unitPrice: '150' }).expect(200);
        });

        it('projects: A cannot rename, reconfigure, archive or restore B project', async () => {
          const before = await snapshot(b.companyId);
          await notFound(send('patch', `/projects/${b.projectId}`, aMgmt, { name: 'hijacked', extraSeats: 50 }));
          await notFound(send('post', `/projects/${b.projectId}/archive`, aMgmt));
          await notFound(send('post', `/projects/${b.projectId}/restore`, aMgmt));
          expect(await snapshot(b.companyId)).toEqual(before);
          // Controls: the same two routes succeed on A's own project, so the 404s above are
          // about B's id and not about a route that answers 404 for everyone. Without them,
          // a query broken for every tenant satisfies the refusals.
          const renamed = await send('patch', `/projects/${a.projectId}`, aMgmt, { name: 'Renamed', extraSeats: 50 }).expect(200);
          expect(renamed.body).toMatchObject({ name: 'Renamed', extraSeats: 50 });
          const archived = await send('post', `/projects/${a.projectId}/archive`, aMgmt).expect(201);
          expect(archived.body.status).toBe('ARCHIVED');
        });

        it('users: A cannot edit, deactivate or reactivate B user, nor seat anyone in B project', async () => {
          const before = await snapshot(b.companyId);
          await notFound(send('patch', `/users/${b.colleagueId}`, aMgmt, { name: 'hijacked', role: 'MANAGEMENT' }));
          await notFound(send('post', `/users/${b.colleagueId}/deactivate`, aMgmt));
          await notFound(send('post', `/users/${b.colleagueId}/reactivate`, aMgmt));
          await notFound(send('post', '/users', aMgmt, { name: 'Smuggled', email: 'smuggled@example.com', role: 'STOREKEEPER', homeProjectId: b.projectId }));
          await notFound(send('patch', `/users/${a.colleagueId}`, aMgmt, { homeProjectId: b.projectId }));
          expect(await ctx.owner.user.count({ where: { email: 'smuggled@example.com' } })).toBe(0);
          expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: a.colleagueId } })).homeProjectId).toBe(a.projectId);
          expect(await snapshot(b.companyId)).toEqual(before);
          // Controls: the same three routes succeed on A's own colleague.
          await send('patch', `/users/${a.colleagueId}`, aMgmt, { name: 'Renamed' }).expect(200);
          await send('post', `/users/${a.colleagueId}/deactivate`, aMgmt).expect(201);
          await send('post', `/users/${a.colleagueId}/reactivate`, aMgmt).expect(201);
        });
      });

      describe('a body naming B companyId', () => {
        it('cannot steer a create over HTTP: the boundary strips the key, and what is written belongs to A', async () => {
          const res = await send('post', '/catalog/categories', aMgr, { nameEn: 'Forged', companyId: b.companyId }).expect(201);
          expect((await ctx.owner.category.findUniqueOrThrow({ where: { id: res.body.id } })).companyId).toBe(a.companyId);
          expect(await ctx.owner.category.count({ where: { companyId: b.companyId, nameEn: 'Forged' } })).toBe(0);

          const receipt = await send('post', '/movements/receipt', aMgr, {
            projectId: a.projectId, itemId: aItemId, qty: '1', unitPrice: '1', occurredAt: new Date().toISOString(), companyId: b.companyId,
          }).expect(201);
          expect((await ctx.owner.movement.findUniqueOrThrow({ where: { id: receipt.body.id } })).companyId).toBe(a.companyId);
          expect(await ctx.owner.movement.count({ where: { companyId: b.companyId } })).toBe(2);
        });

        it('is refused with FORBIDDEN, not rewritten, where it reaches the data layer: M1 models as A', async () => {
          const before = await snapshot(b.companyId);
          const forged: ((db: Prisma.TransactionClient) => Promise<unknown>)[] = [
            (db) => db.item.findMany({ where: { companyId: b.companyId } }),
            (db) => db.movement.deleteMany({ where: { companyId: b.companyId } }),
            (db) => db.itemBalance.updateMany({ where: { companyId: b.companyId }, data: { qty: '0' } }),
            (db) => db.category.create({ data: { companyId: b.companyId, nameEn: 'Smuggled' } }),
            (db) =>
              db.movement.create({
                data: {
                  companyId: b.companyId, projectId: b.projectId, itemId: bItemId, createdById: b.userId,
                  type: 'RECEIPT', direction: 'IN', qty: '1', occurredAt: new Date(),
                },
              }),
          ];
          for (const op of forged) {
            await expect(prisma.runInTenant(asTenant(a), (db) => op(db as unknown as Prisma.TransactionClient))).rejects.toMatchObject({
              code: ERROR_CODES.FORBIDDEN,
            });
          }
          expect(await snapshot(b.companyId)).toEqual(before);
        });
      });

      describe('Postgres RLS alone, on the M1 tables', () => {
        it('an unfiltered read as A sees none of B categories, items, movements or balances', async () => {
          const seen = await prisma.raw.$transaction(async (tx) => {
            await tx.$executeRaw`SELECT set_config('app.current_company_id', ${a.companyId}, true)`;
            return {
              categories: await tx.category.findMany({ select: { companyId: true } }),
              items: await tx.item.findMany({ select: { companyId: true } }),
              movements: await tx.movement.findMany({ select: { companyId: true } }),
              balances: await tx.itemBalance.findMany({ select: { companyId: true } }),
            };
          });
          for (const rows of Object.values(seen)) {
            expect(rows.length).toBeGreaterThan(0);
            expect(new Set(rows.map((r) => r.companyId))).toEqual(new Set([a.companyId]));
          }
        });
      });
    });
  });
});
