import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ERROR_CODES } from '@raseed/shared';
import { PrismaService } from '../src/prisma/prisma.service';
import { tenantCreate } from '../src/tenancy/tenant-create';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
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
        expect(await ctx.owner.auditLog.count({ where: { companyId: t.companyId } })).toBe(1);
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

    it('scopes audit rows: A sees its own one, B row exists but is invisible', async () => {
      const rows = await prisma.runInTenant(asTenant(a), (db) => db.auditLog.findMany({}));
      expect(rows).toHaveLength(1);
      expect(rows[0]!.companyId).toBe(a.companyId);
      expect(await ctx.owner.auditLog.count({ where: { companyId: b.companyId } })).toBe(1);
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
      expect(seen.audit).toEqual([{ companyId: a.companyId }]);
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
        expect(forged.body).toEqual(garbage.body);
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
        const res = await request(app.getHttpServer())
          .patch('/me/locale')
          .set('Authorization', `Bearer ${a.token}`)
          .send({ locale: 'ar', id: b.userId, userId: b.userId, companyId: b.companyId });
        expect(res.status).toBe(200);
        expect((await ctx.owner.user.findUniqueOrThrow({ where: { id: b.userId } })).locale).toBe('en');
        expect(await ctx.owner.auditLog.count({ where: { companyId: b.companyId } })).toBe(1);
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
          expect(res.body).toEqual({ code: ERROR_CODES.UNAUTHENTICATED });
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
  });
});
