import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { ERROR_CODES } from '@raseed/shared';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { ProbeModule, probeState } from './helpers/probe.module';

const signup = {
  companyName: 'Nairobi Contractors Ltd',
  name: 'Saif',
  email: 'saif@example.com',
  password: 'correct horse battery',
  locale: 'ar',
};

describe('guards through the real pipeline', () => {
  let app: INestApplication;
  let ctx: TestApp;
  let token: string;

  const login = async (): Promise<string> =>
    (
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ identifier: signup.email, password: signup.password, deviceId: 'device-a' })
        .expect(200)
    ).body.accessToken;

  beforeAll(async () => {
    ctx = await createTestApp([ProbeModule]);
    app = ctx.app;
  });
  afterAll(() => ctx.close());

  beforeEach(async () => {
    await resetDb(ctx);
    probeState.auditRowsVisibleInsideTx = -1;
    await request(app.getHttpServer()).post('/auth/signup').send(signup).expect(201);
    token = await login();
  });

  describe('@Roles', () => {
    it('admits a listed role', async () => {
      await request(app.getHttpServer()).get('/__probe/roles').set('Authorization', `Bearer ${token}`).expect(200);
    });

    it('refuses an unlisted role with 403 FORBIDDEN', async () => {
      await ctx.owner.$executeRawUnsafe(`UPDATE users SET role = 'STOREKEEPER'`);
      const keeper = await login(); // a fresh token carries the real, current role
      const res = await request(app.getHttpServer())
        .get('/__probe/roles')
        .set('Authorization', `Bearer ${keeper}`)
        .expect(403);
      expect(res.body.code).toBe(ERROR_CODES.FORBIDDEN);
    });

    it('refuses a route that declares no roles, whatever the role (M14-h, deny by default)', async () => {
      const res = await request(app.getHttpServer())
        .get('/__probe/undeclared')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.FORBIDDEN, details: { reason: 'NO_ROLE_DECLARED' } });
    });

    it('answers an unauthenticated request with 401, not 403 (guard ordering)', async () => {
      // JwtAuthGuard must run before RolesGuard; the reverse order would say 403.
      const res = await request(app.getHttpServer()).get('/__probe/roles').expect(401);
      expect(res.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.UNAUTHENTICATED });
    });
  });

  describe('role revalidation against the database', () => {
    it('refuses a stale token after a demotion, on a role-gated route and on /me alike', async () => {
      await request(app.getHttpServer()).get('/__probe/roles').set('Authorization', `Bearer ${token}`).expect(200);

      await ctx.owner.$executeRawUnsafe(`UPDATE users SET role = 'STOREKEEPER'`);

      const gated = await request(app.getHttpServer())
        .get('/__probe/roles')
        .set('Authorization', `Bearer ${token}`)
        .expect(401);
      expect(gated.body).toEqual({ requestId: expect.any(String), code: ERROR_CODES.UNAUTHENTICATED });
      await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${token}`).expect(401);
    });

    it('refuses a stale token after the home project changes', async () => {
      const project = await ctx.owner.$queryRaw<{ id: string }[]>`
        INSERT INTO projects (id, "companyId", name, "updatedAt")
        SELECT gen_random_uuid(), "companyId", 'Site A', now() FROM users RETURNING id`;
      await ctx.owner.$executeRawUnsafe(`UPDATE users SET "homeProjectId" = '${project[0]!.id}'`);
      await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${token}`).expect(401);
    });
  });

  describe('audit atomicity', () => {
    it('rolls back an audit row when the handler throws after writing it', async () => {
      await request(app.getHttpServer())
        .post('/__probe/audit-then-throw')
        .set('Authorization', `Bearer ${token}`)
        .expect(500);

      // Visible inside the transaction first: this is what makes it a rollback
      // test rather than a test that nothing was ever written.
      expect(probeState.auditRowsVisibleInsideTx).toBe(1);
      const rows = await ctx.owner.$queryRaw<{ n: number }[]>`
        SELECT count(*)::int AS n FROM audit_logs WHERE action = 'PROBE_ROLLBACK'`;
      expect(rows[0]!.n).toBe(0);
    });
  });
});
