import request from 'supertest';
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
