import { Writable } from 'node:stream';
import request from 'supertest';
import { createTestApp, resetDb, type TestApp } from './helpers/app';
import { ProbeModule } from './helpers/probe.module';
import { makeTenant } from './helpers/tenants';

/** M9 (checklist 16): the structured log the live service emits, driven through the real app. */
describe('structured request and error logs (M9)', () => {
  let ctx: TestApp;
  let lines: string[];
  const http = () => request(ctx.app.getHttpServer());
  const logged = () => lines.map((l) => JSON.parse(l) as Record<string, unknown>);

  beforeAll(async () => {
    lines = [];
    const stream = new Writable({
      write(chunk: Buffer, _enc, cb) {
        lines.push(...chunk.toString().split('\n').filter(Boolean));
        cb();
      },
    });
    ctx = await createTestApp([ProbeModule], stream);
    await resetDb(ctx);
  });
  afterAll(async () => ctx.close());
  beforeEach(() => {
    lines.length = 0;
  });

  it('a failed login logs one line carrying the response request id and status, and no password', async () => {
    const res = await http()
      .post('/auth/login?email=nobody@example.com')
      .send({ identifier: 'nobody@example.com', password: 'wrong-password-SECRET', deviceId: 'd1' });
    expect(res.status).toBe(401);
    const id = res.headers['x-request-id'] as string;
    const mine = logged().filter((l) => l.reqId === id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ method: 'POST', path: '/auth/login', route: '/auth/login', statusCode: 401 });
    const all = lines.join('\n');
    expect(all).not.toContain('wrong-password-SECRET');
    expect(all).not.toContain('nobody@example.com');
  });

  it('a 500 logs the error line with reqId and code INTERNAL, and no body', async () => {
    const res = await http()
      .post('/__probe/boom')
      .set('authorization', 'Bearer SECRET-TOKEN-VALUE')
      .send({ password: 'hunter2-SECRET' });
    expect(res.status).toBe(500);
    const id = res.headers['x-request-id'] as string;
    const errorLine = logged().find((l) => l.reqId === id && l.code === 'INTERNAL');
    expect(errorLine).toMatchObject({ method: 'POST', path: '/__probe/boom', code: 'INTERNAL', level: 'error' });
    expect(logged().some((l) => l.reqId === id && l.statusCode === 500)).toBe(true);
    for (const secret of ['hunter2-SECRET', 'SECRET-TOKEN-VALUE']) expect(lines.join('\n')).not.toContain(secret);
  });

  it('a Prisma-style 500 logs the class name only, not the call with its name and phone', async () => {
    const res = await http().post('/__probe/boom-prisma');
    expect(res.status).toBe(500);
    const id = res.headers['x-request-id'] as string;
    const errorLine = logged().find((l) => l.reqId === id && l.code === 'INTERNAL');
    expect(JSON.stringify(errorLine)).toContain('PrismaClientValidationError');
    for (const secret of ['Wanjiru', '254712345678']) expect(lines.join('\n')).not.toContain(secret);
  });

  it('an authenticated request logs the signed-in user and company', async () => {
    const t = await makeTenant(ctx.app, ctx, 'logging');
    lines.length = 0;
    const res = await http().get('/me').set('authorization', `Bearer ${t.token}`);
    expect(res.status).toBe(200);
    const mine = logged().filter((l) => l.reqId === res.headers['x-request-id']);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ companyId: t.companyId, userId: t.userId, statusCode: 200 });
    expect(lines.join('\n')).not.toContain(t.token);
  });

  it('does not log the healthcheck', async () => {
    await http().get('/health').expect(200);
    expect(logged().filter((l) => String(l.path).startsWith('/health'))).toHaveLength(0);
  });
});
