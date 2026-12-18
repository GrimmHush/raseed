import express from 'express';
import pinoHttp from 'pino-http';
import request from 'supertest';
import { Writable } from 'node:stream';
import type { LogShipper } from './log-shipper';
import { buildPinoHttpOptions } from './pino-options';

const REQ_ID = '11111111-2222-4333-8444-555555555555';

function appWith(env: Parameters<typeof buildPinoHttpOptions>[0], auth?: { sub: string; cid: string }, shipper?: LogShipper | null) {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(...chunk.toString().split('\n').filter(Boolean));
      cb();
    },
  });
  const app = express();
  app.use(express.json());
  // What RequestIdMiddleware and the auth guard do in the real app.
  app.use((req, _res, next) => {
    req.requestId = REQ_ID;
    next();
  });
  app.use(pinoHttp(buildPinoHttpOptions(env, stream, shipper).pinoHttp as never));
  app.use((req, _res, next) => {
    if (auth) req.auth = auth as never;
    next();
  });
  app.post('/auth/login', (_req, res) => res.status(401).json({ code: 'INVALID_CREDENTIALS' }));
  app.get('/ok', (_req, res) => res.json({ ok: true }));
  app.get('/boom', (_req, res) => res.status(500).json({ code: 'INTERNAL' }));
  app.get('/health', (_req, res) => res.json({ ok: true }));
  return { app, lines };
}

const INFO = { NODE_ENV: 'production', LOG_LEVEL: 'info' } as const;

describe('buildPinoHttpOptions', () => {
  it('logs one JSON line per request with reqId, method, path, route, statusCode, responseTime', async () => {
    const { app, lines } = appWith(INFO);
    await request(app).post('/auth/login').send({});
    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0]!);
    expect(line).toMatchObject({ reqId: REQ_ID, method: 'POST', path: '/auth/login', route: '/auth/login', statusCode: 401 });
    expect(typeof line.responseTime).toBe('number');
  });

  it('writes the level as a label, which Railway parses', async () => {
    const { app, lines } = appWith(INFO);
    await request(app).get('/ok');
    await request(app).get('/missing');
    await request(app).get('/boom');
    expect(lines.map((l) => JSON.parse(l).level)).toEqual(['info', 'warn', 'error']);
  });

  it('drops the query string', async () => {
    const { app, lines } = appWith(INFO);
    await request(app).post('/auth/login?email=a@b.c').send({});
    expect(JSON.parse(lines[0]!).path).toBe('/auth/login');
    expect(lines.join('\n')).not.toContain('a@b.c');
  });

  it('redacts authorization, cookie and set-cookie', async () => {
    const { app, lines } = appWith(INFO);
    await request(app).post('/auth/login').set('authorization', 'Bearer secret-token').set('cookie', 'rt=secret').send({});
    const all = lines.join('\n');
    expect(all).not.toContain('Bearer secret-token');
    expect(all).not.toContain('rt=secret');
    expect(all).not.toContain('set-cookie');
  });

  it('never logs bodies', async () => {
    const { app, lines } = appWith(INFO);
    await request(app).post('/auth/login').send({ password: 'hunter2hunter2' });
    expect(lines.join('\n')).not.toContain('hunter2hunter2');
    expect(lines.join('\n')).not.toContain('INVALID_CREDENTIALS');
  });

  it('adds companyId and userId when the request is authenticated', async () => {
    const { app, lines } = appWith(INFO, { sub: 'user-1', cid: 'company-1' });
    await request(app).post('/auth/login').send({});
    expect(JSON.parse(lines[0]!)).toMatchObject({ userId: 'user-1', companyId: 'company-1' });
  });

  it('does not log the healthcheck', async () => {
    const { app, lines } = appWith(INFO);
    await request(app).get('/health');
    expect(lines).toHaveLength(0);
  });

  it('M20 (D-188): with a shipper, each line reaches both the stream and the shipper, with the level label', async () => {
    const shipped: string[] = [];
    const shipper = { write: jest.fn((l: string) => void shipped.push(...l.split('\n').filter(Boolean))) } as unknown as LogShipper;
    const { app, lines } = appWith(INFO, undefined, shipper);
    await request(app).get('/ok');
    expect(lines).toHaveLength(1);
    expect(shipped).toEqual(lines);
    expect(JSON.parse(shipped[0]!)).toMatchObject({ level: 'info', path: '/ok', statusCode: 200 });
  });

  it('M20: without a shipper (null), the stream is passed through as before', () => {
    const stream = new Writable({ write: (_c, _e, cb) => cb() });
    expect(buildPinoHttpOptions(INFO, stream, null).pinoHttp).toMatchObject({ stream });
    expect((buildPinoHttpOptions(INFO).pinoHttp as { stream?: unknown }).stream).toBeUndefined();
  });

  it('is silent under NODE_ENV=test unless LOG_LEVEL is given', async () => {
    const quiet = appWith({ NODE_ENV: 'test' });
    await request(quiet.app).post('/auth/login').send({});
    expect(quiet.lines).toHaveLength(0);
    const loud = appWith({ NODE_ENV: 'test', LOG_LEVEL: 'info' });
    await request(loud.app).post('/auth/login').send({});
    expect(loud.lines).toHaveLength(1);
  });
});
