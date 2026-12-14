import { Controller, HttpCode, Post, Req, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';
import { assertSameOriginRequest, requestOrigin } from './same-origin-check';

/**
 * D-108 (Ruling M14-f), through a real Express request so `trust proxy`, `req.protocol` and the headers behave
 * as they do in the API. The e2e suite covers the routes; this covers what it cannot arrange: a trusted proxy.
 */
const CORS = ['https://app.example.com'];

@Controller()
class OriginProbe {
  @Post('check')
  @HttpCode(200)
  check(@Req() req: Request): { origin: string | null } {
    assertSameOriginRequest(req, CORS);
    return { origin: requestOrigin(req) };
  }
}

async function probe(trustProxy: number | false) {
  const moduleRef = await Test.createTestingModule({ controllers: [OriginProbe] }).compile();
  const app: INestApplication = moduleRef.createNestApplication({ logger: false });
  if (trustProxy !== false) (app.getHttpAdapter().getInstance() as { set(k: string, v: unknown): void }).set('trust proxy', trustProxy);
  await app.init();
  return app;
}

describe('assertSameOriginRequest (D-108, Ruling M14-f)', () => {
  describe('no trusted proxy', () => {
    let app: INestApplication;
    beforeAll(async () => {
      app = await probe(false);
    });
    afterAll(() => app.close());
    const post = (headers: Record<string, string>) => {
      const req = request(app.getHttpServer()).post('/check');
      for (const [k, v] of Object.entries(headers)) req.set(k, v);
      return req;
    };

    it.each(['same-origin', 'none'])('Sec-Fetch-Site %s passes, whatever Origin says', async (site) => {
      await post({ 'Sec-Fetch-Site': site, Origin: 'https://evil.example' }).expect(200);
    });

    it.each(['cross-site', 'same-site', 'bogus'])('Sec-Fetch-Site %s is 403 CSRF_REJECTED, whatever Origin says', async (site) => {
      const res = await post({ 'Sec-Fetch-Site': site, Host: 'raseed.example', Origin: 'http://raseed.example' }).expect(403);
      expect(res.body).toMatchObject({ code: 'CSRF_REJECTED' });
    });

    it('without Sec-Fetch-Site: the request own origin passes though not in CORS_ORIGINS', async () => {
      const res = await post({ Host: 'Raseed.Example:8080', Origin: 'http://raseed.example:8080' }).expect(200);
      expect(res.body).toEqual({ origin: 'http://raseed.example:8080' });
    });

    it('without Sec-Fetch-Site: an origin in CORS_ORIGINS passes', async () => {
      await post({ Host: 'api.internal', Origin: 'https://app.example.com' }).expect(200);
    });

    it('without Sec-Fetch-Site: a foreign Origin, another port or scheme, or "null" is 403', async () => {
      for (const origin of ['https://evil.example', 'http://raseed.example:9090', 'https://raseed.example:8080', 'null', 'not a url']) {
        const res = await post({ Host: 'raseed.example:8080', Origin: origin }).expect(403);
        expect(res.body).toMatchObject({ code: 'CSRF_REJECTED' });
      }
    });

    it('an untrusted peer cannot claim the origin through X-Forwarded-Host or X-Forwarded-Proto', async () => {
      await post({ Host: 'api.internal', 'X-Forwarded-Host': 'evil.example', Origin: 'http://evil.example' }).expect(403);
      await post({ Host: 'raseed.example', 'X-Forwarded-Proto': 'https', Origin: 'https://raseed.example' }).expect(403);
    });

    it('neither header passes (curl, server-side callers, stale clients)', async () => {
      await post({}).expect(200);
    });
  });

  describe('behind a trusted proxy (TRUST_PROXY=1)', () => {
    let app: INestApplication;
    beforeAll(async () => {
      app = await probe(1);
    });
    afterAll(() => app.close());

    it('the own origin is the forwarded scheme and host (first value), port kept', async () => {
      const res = await request(app.getHttpServer())
        .post('/check')
        .set('Host', 'api.internal:3000')
        .set('X-Forwarded-Host', 'raseedstock.example, api.internal')
        .set('X-Forwarded-Proto', 'https')
        .set('Origin', 'https://raseedstock.example')
        .expect(200);
      expect(res.body).toEqual({ origin: 'https://raseedstock.example' });
    });

    it('and the internal Host is then not the own origin', async () => {
      await request(app.getHttpServer())
        .post('/check')
        .set('Host', 'api.internal:3000')
        .set('X-Forwarded-Host', 'raseedstock.example')
        .set('X-Forwarded-Proto', 'https')
        .set('Origin', 'http://api.internal:3000')
        .expect(403);
    });
  });
});
