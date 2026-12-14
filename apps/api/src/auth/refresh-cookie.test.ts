import { Controller, HttpCode, Post, Req, Res, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import type { Request, Response } from 'express';
import request from 'supertest';
import type { Env } from '../config/env';
import {
  clearRefreshCookies,
  LEGACY_REFRESH_COOKIE,
  readRefreshCookie,
  REFRESH_COOKIE,
  refreshCookieIsSecure,
  setRefreshCookies,
} from './refresh-cookie';

/**
 * D-108 (Ruling M14-e). The cookies go through a real Express response, so these are the Set-Cookie lines a
 * browser receives. The e2e suite runs with NODE_ENV=test, where Secure is off: this is the only place the
 * production attributes are proven.
 */
const TTL = 2_592_000;
let env: Pick<Env, 'NODE_ENV' | 'JWT_REFRESH_TTL'> = { NODE_ENV: 'production', JWT_REFRESH_TTL: TTL };

@Controller()
class CookieProbe {
  @Post('set')
  @HttpCode(200)
  set(@Res({ passthrough: true }) res: Response): void {
    setRefreshCookies(res, 'the-token', env);
  }

  @Post('clear')
  @HttpCode(204)
  clear(@Res({ passthrough: true }) res: Response): void {
    clearRefreshCookies(res, env);
  }

  @Post('read')
  @HttpCode(200)
  read(@Req() req: Request): { token: string | null } {
    return { token: readRefreshCookie(req) ?? null };
  }
}

/** One Set-Cookie line as its name, value and attribute list (names lower-cased, Expires kept). */
function parse(line: string) {
  const [pair, ...rest] = line.split(';').map((p) => p.trim());
  const eq = pair!.indexOf('=');
  return {
    name: pair!.slice(0, eq),
    value: pair!.slice(eq + 1),
    attrs: rest.map((a) => {
      const i = a.indexOf('=');
      return i < 0 ? a.toLowerCase() : `${a.slice(0, i).toLowerCase()}=${a.slice(i + 1)}`;
    }),
  };
}

describe('refresh cookie (D-108, Ruling M14-e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [CookieProbe] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    app.use(cookieParser());
    await app.init();
  });
  afterAll(() => app.close());

  const setCookies = async (path: string) =>
    ((await request(app.getHttpServer()).post(path)).headers['set-cookie'] as unknown as string[] | undefined ?? []).map(parse);

  it('names: __Host-raseed_refresh, and the legacy raseed_rt', () => {
    expect([REFRESH_COOKIE, LEGACY_REFRESH_COOKIE]).toEqual(['__Host-raseed_refresh', 'raseed_rt']);
  });

  it('is Secure exactly where NODE_ENV is production (the condition that set Secure before M14)', () => {
    expect(refreshCookieIsSecure({ NODE_ENV: 'production' })).toBe(true);
    expect(refreshCookieIsSecure({ NODE_ENV: 'test' })).toBe(false);
    expect(refreshCookieIsSecure({ NODE_ENV: 'development' })).toBe(false);
  });

  describe('in production', () => {
    beforeAll(() => {
      env = { NODE_ENV: 'production', JWT_REFRESH_TTL: TTL };
    });

    it('sets __Host-raseed_refresh Secure, HttpOnly, SameSite=Lax, Path=/, no Domain, and the legacy name alike', async () => {
      const cookies = await setCookies('/set');
      expect(cookies.map((c) => c.name)).toEqual([REFRESH_COOKIE, LEGACY_REFRESH_COOKIE]);
      for (const cookie of cookies) {
        expect(cookie.value).toBe('the-token');
        expect(cookie.attrs).toEqual(
          expect.arrayContaining(['secure', 'httponly', 'samesite=Lax', 'path=/', `max-age=${TTL}`]),
        );
        expect(cookie.attrs.some((a) => a.startsWith('domain='))).toBe(false);
      }
    });

    it('logout clears both names, each Secure with Path=/ (a browser ignores a __Host- deletion without them)', async () => {
      const cookies = await setCookies('/clear');
      expect(cookies.map((c) => c.name)).toEqual([REFRESH_COOKIE, LEGACY_REFRESH_COOKIE]);
      for (const cookie of cookies) {
        expect(cookie.value).toBe('');
        expect(cookie.attrs).toEqual(expect.arrayContaining(['secure', 'path=/', 'expires=Thu, 01 Jan 1970 00:00:00 GMT']));
        expect(cookie.attrs.some((a) => a.startsWith('domain='))).toBe(false);
      }
    });
  });

  describe('where the cookie is not Secure (dev and test, over http)', () => {
    beforeAll(() => {
      env = { NODE_ENV: 'test', JWT_REFRESH_TTL: TTL };
    });

    it('sets only raseed_rt, without Secure: a __Host- cookie without Secure would be dropped', async () => {
      const cookies = await setCookies('/set');
      expect(cookies.map((c) => c.name)).toEqual([LEGACY_REFRESH_COOKIE]);
      expect(cookies[0]!.attrs).toEqual(expect.arrayContaining(['httponly', 'samesite=Lax', 'path=/']));
      expect(cookies[0]!.attrs).not.toContain('secure');
    });

    it('logout still clears both names, the __Host- one with Secure', async () => {
      const cookies = await setCookies('/clear');
      expect(cookies.map((c) => c.name)).toEqual([REFRESH_COOKIE, LEGACY_REFRESH_COOKIE]);
      expect(cookies[0]!.attrs).toContain('secure');
      expect(cookies[1]!.attrs).not.toContain('secure');
    });
  });

  describe('reading', () => {
    const read = async (cookie?: string) => {
      const req = request(app.getHttpServer()).post('/read');
      return ((await (cookie === undefined ? req : req.set('Cookie', cookie))).body as { token: string | null }).token;
    };

    it('reads either name, the __Host- one first', async () => {
      expect(await read(`${REFRESH_COOKIE}=new`)).toBe('new');
      expect(await read(`${LEGACY_REFRESH_COOKIE}=old`)).toBe('old');
      expect(await read(`${LEGACY_REFRESH_COOKIE}=old; ${REFRESH_COOKIE}=new`)).toBe('new');
      expect(await read('other=x')).toBeNull();
      expect(await read()).toBeNull();
    });

    it('ignores a cookie-parser JSON value (j:...), which is not a token', async () => {
      expect(await read(`${REFRESH_COOKIE}=${encodeURIComponent('j:{"a":1}')}; ${LEGACY_REFRESH_COOKIE}=old`)).toBe('old');
    });
  });
});
