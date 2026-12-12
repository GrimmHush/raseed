import request from 'supertest';
import type { INestApplication } from '@nestjs/common';
import { getEnv } from '../src/config/env';
import { createTestApp, type TestApp } from './helpers/app';

describe('HTTP security controls (helmet, CORS allowlist)', () => {
  let ctx: TestApp;
  let app: INestApplication;
  const allowed = (): string => getEnv().CORS_ORIGINS[0] as string;

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
  });
  afterAll(async () => ctx.close());

  it('sets helmet security headers on a response', async () => {
    const res = await request(app.getHttpServer()).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBeDefined();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('allows a listed origin, with credentials', async () => {
    const res = await request(app.getHttpServer()).get('/health').set('Origin', allowed());
    expect(res.headers['access-control-allow-origin']).toBe(allowed());
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('does not grant CORS to an origin outside CORS_ORIGINS', async () => {
    const res = await request(app.getHttpServer()).get('/health').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers a preflight from a listed origin and refuses one from an unlisted origin', async () => {
    const ok = await request(app.getHttpServer())
      .options('/auth/login')
      .set('Origin', allowed())
      .set('Access-Control-Request-Method', 'POST');
    expect(ok.headers['access-control-allow-origin']).toBe(allowed());

    const bad = await request(app.getHttpServer())
      .options('/auth/login')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  // Sentry RASEED-API-3: body-parser client errors (aborted or malformed bodies) rendered as 500 and were reported.
  it('a malformed JSON body is 400 VALIDATION_FAILED, not 500', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .set('content-type', 'application/json')
      .send('{"identifier":');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ code: 'VALIDATION_FAILED' });
  });
});
