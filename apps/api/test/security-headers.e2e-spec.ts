import { Logger } from '@nestjs/common';
import request from 'supertest';
import { createTestApp, type TestApp } from './helpers/app';
import { ProbeModule } from './helpers/probe.module';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** M7 hardening: response headers every reply carries, and what a 500 puts in the log. */
describe('security headers and request logging (M7)', () => {
  let ctx: TestApp;
  const http = () => request(ctx.app.getHttpServer());

  beforeAll(async () => {
    ctx = await createTestApp([ProbeModule]);
  });
  afterAll(async () => ctx.close());

  it('a GET carries x-request-id, HSTS and nosniff, and no x-powered-by', async () => {
    const res = await http().get('/health');
    expect(res.headers['x-request-id']).toMatch(UUID_RE);
    expect(res.headers['strict-transport-security']).toMatch(/max-age=\d{7,}/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('honours a well-formed inbound request id and replaces a malformed one', async () => {
    const id = '11111111-2222-4333-8444-555555555555';
    expect((await http().get('/health').set('x-request-id', id)).headers['x-request-id']).toBe(id);
    const bad = await http().get('/health').set('x-request-id', 'line1 line2');
    expect(bad.headers['x-request-id']).toMatch(UUID_RE);
  });

  it('a 500 logs one line with the request id, and neither the body nor the authorization value', async () => {
    const lines: string[] = [];
    const spy = jest.spyOn(Logger.prototype, 'error').mockImplementation((...args: unknown[]) => {
      lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    });
    let res: request.Response;
    try {
      res = await http()
        .post('/__probe/boom')
        .set('authorization', 'Bearer SECRET-TOKEN-VALUE')
        .send({ email: 'person@example.com', password: 'hunter2-SECRET' });
    } finally {
      spy.mockRestore();
    }
    expect(res.status).toBe(500);
    const id = res.headers['x-request-id'] as string;
    expect(id).toMatch(UUID_RE);
    const logged = lines.join('\n');
    expect(logged).toContain(id);
    expect(logged).toContain('"method":"POST"');
    expect(logged).toContain('"path":"/__probe/boom"');
    for (const secret of ['SECRET-TOKEN-VALUE', 'hunter2-SECRET', 'person@example.com']) expect(logged).not.toContain(secret);
  });

  it('a 500 logs the path only, never the query string', async () => {
    const lines: string[] = [];
    const spy = jest.spyOn(Logger.prototype, 'error').mockImplementation((...args: unknown[]) => {
      lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    });
    let res: request.Response;
    try {
      res = await http().post('/__probe/boom?email=a@b.c&token=x').send({});
    } finally {
      spy.mockRestore();
    }
    expect(res.status).toBe(500);
    const logged = lines.join('\n');
    expect(logged).toContain('"method":"POST"');
    expect(logged).toContain('"path":"/__probe/boom"');
    expect(logged).not.toContain('a@b.c');
    expect(logged).not.toContain('token=x');
  });
});
