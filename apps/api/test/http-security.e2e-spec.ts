import request from 'supertest';
import { Controller, Get, Module, Res, type INestApplication } from '@nestjs/common';
import { getEnv } from '../src/config/env';
import { Public } from '../src/auth/decorators/public.decorator';
import { createTestApp, type TestApp } from './helpers/app';

/** A test-only route that sets its own Cache-Control, to prove the no-store default yields to a handler. */
@Controller('test-own-cache-control')
class OwnCacheControlProbe {
  @Public()
  @Get()
  get(@Res({ passthrough: true }) res: { setHeader(n: string, v: string): void }) {
    res.setHeader('Cache-Control', 'private, max-age=60');
    return { ok: true };
  }
}
@Module({ controllers: [OwnCacheControlProbe] })
class OwnCacheControlModule {}

describe('HTTP security controls (helmet, CORS allowlist)', () => {
  let ctx: TestApp;
  let app: INestApplication;
  const allowed = (): string => getEnv().CORS_ORIGINS[0] as string;

  beforeAll(async () => {
    ctx = await createTestApp([OwnCacheControlModule]);
    app = ctx.app;
  });
  afterAll(async () => ctx.close());

  // M14-k (audit-10 item 20): exact values, on a success, a 404 and an auth error alike. The API serves JSON and
  // attachments only, so its CSP allows nothing, and no page anywhere may frame an API response.
  it.each([
    ['a 200', '/health', 200],
    ['a 404', '/no-such-route', 404],
    ['a 401', '/me', 401],
  ])('sets the helmet security headers, exactly, on %s', async (_label, path, status) => {
    const res = await request(app.getHttpServer()).get(path);
    expect(res.status).toBe(status);
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toBe("default-src 'none';base-uri 'none';form-action 'none';frame-ancestors 'none'");
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  // M13-a: an API response is never cached by a browser or an intermediary, and carries no ETag (so no 304 revalidation).
  it('authenticated API responses are Cache-Control: no-store and carry no ETag', async () => {
    const signup = await request(app.getHttpServer())
      .post('/auth/signup')
      .send({ companyName: 'No Store Co', name: 'Founder', email: `nostore-${Date.now()}@example.com`, password: 'correct horse battery', locale: 'en' })
      .expect(201);
    const me = await request(app.getHttpServer()).get('/me').set('Authorization', `Bearer ${signup.body.accessToken}`).expect(200);
    const plans = await request(app.getHttpServer()).get('/public/plans').expect(200);
    for (const res of [me, plans]) {
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['etag']).toBeUndefined();
    }
  });

  // M13-e: advisory client level. Every response says the minimum web-client level, errors and 404s included.
  it('every API response carries X-Raseed-Min-Client', async () => {
    const ok = await request(app.getHttpServer()).get('/health').expect(200);
    const notFound = await request(app.getHttpServer()).get('/no-such-route').expect(404);
    const unauthorised = await request(app.getHttpServer()).get('/me').expect(401);
    for (const res of [ok, notFound, unauthorised]) expect(res.headers['x-raseed-min-client']).toBe(String(getEnv().MIN_CLIENT_LEVEL));
  });

  it('the CORS config exposes X-Raseed-Min-Client to the browser', async () => {
    const res = await request(app.getHttpServer()).get('/health').set('Origin', allowed());
    expect(res.headers['access-control-expose-headers']).toMatch(/x-raseed-min-client/i);
  });

  it('keeps a Cache-Control a handler set itself', async () => {
    const res = await request(app.getHttpServer()).get('/test-own-cache-control').expect(200);
    expect(res.headers['cache-control']).toBe('private, max-age=60');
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
    expect(res.body).toEqual({ requestId: expect.any(String), code: 'VALIDATION_FAILED' });
  });

  // M15 (D-127): body-parser's 415s reach the filter's http-errors branch, which keeps the status. Recorded in
  // ERROR_HTTP_STATUS as VALIDATION_FAILED [400, 415, 422]; the error contract checks the body and the pair.
  it.each([
    ['an unreadable charset', { 'content-type': 'application/json; charset=iso-8859-1' }],
    ['an unknown Content-Encoding', { 'content-type': 'application/json', 'content-encoding': 'br-x' }],
  ])('a body in %s is 415 VALIDATION_FAILED, not 500', async (_name, headers) => {
    const res = await request(app.getHttpServer()).post('/auth/login').set(headers).send('{"identifier":"a"}');
    expect(res.status).toBe(415);
    expect(res.body).toEqual({ requestId: expect.any(String), code: 'VALIDATION_FAILED' });
  });
});
