import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service';
import { createTestApp, type TestApp } from './helpers/app';

describe('GET /health', () => {
  let ctx: TestApp;
  beforeAll(async () => { ctx = await createTestApp(); });
  afterAll(async () => { await ctx.close(); });

  it('reports the database name the server is connected to, and nothing else about it', async () => {
    const res = await request(ctx.app.getHttpServer()).get('/health').expect(200);
    const expected = new URL(process.env.DATABASE_URL!).pathname.slice(1);
    expect(res.body).toEqual({ status: 'ok', db: 'up', database: expected });
    // A name, never a credential or host.
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(new URL(process.env.DATABASE_URL!).password || 'no-password');
    expect(text).not.toContain('postgresql://');
  });
});

describe('GET /health/live and /health/ready', () => {
  let ctx: TestApp;
  beforeAll(async () => { ctx = await createTestApp(); });
  afterAll(async () => { await ctx.close(); });

  it('live answers 200 without a session', async () => {
    const res = await request(ctx.app.getHttpServer()).get('/health/live').expect(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('ready answers 200 with the database up, without a session', async () => {
    const res = await request(ctx.app.getHttpServer()).get('/health/ready').expect(200);
    expect(res.body).toEqual({ status: 'ok', db: 'up' });
  });

  it('ready answers 503 with the exact body, not an error code, when the database is down', async () => {
    const raw = ctx.app.get(PrismaService).raw;
    const spy = jest.spyOn(raw, '$queryRaw').mockRejectedValue(new Error('down'));
    try {
      const res = await request(ctx.app.getHttpServer()).get('/health/ready').expect(503);
      expect(res.body).toEqual({ status: 'unavailable', db: 'down' });
    } finally {
      spy.mockRestore();
    }
  });
});
