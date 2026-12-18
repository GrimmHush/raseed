import request from 'supertest';
import { ERROR_CODES, termsCurrentMetaSchema, termsCurrentSchema, termsVersionListSchema, termsVersionSchema } from '@raseed/shared';
import { createTestApp, resetDb, resetThrottle, type TestApp } from './helpers/app';

/**
 * M17c (T2, C3): the published Terms versions, public and unauthenticated. `GET /legal/terms/current` answers the latest
 * version (null while none is: dormant); `GET /legal/terms/:version` answers one version, old ones included, and 404
 * for anything else. Both on the `public` throttle bucket, as `GET /public/plans`.
 */
describe('GET /legal/terms (M17c T2, C3)', () => {
  let ctx: TestApp;
  const at = (iso: string) => new Date(iso);
  const publish = (version: string, publishedAt: Date, effectiveAt: Date, isMaterial = false) =>
    ctx.owner.termsVersion.create({
      data: { version, publishedAt, effectiveAt, isMaterial, summaryEn: `en ${version}`, summaryAr: `ar ${version}`, bodyEn: `# ${version}`, bodyAr: `# ع ${version}`, createdBy: 'test' },
    });

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.close());
  beforeEach(async () => {
    await resetDb(ctx);
    await resetThrottle(ctx);
  });

  it('dormant: current is null with no row, and no version is found', async () => {
    const res = await request(ctx.app.getHttpServer()).get('/legal/terms/current').expect(200);
    expect(termsCurrentSchema.parse(res.body)).toEqual({ current: null });
    const missing = await request(ctx.app.getHttpServer()).get('/legal/terms/2027-01-01').expect(404);
    expect(missing.body.code).toBe(ERROR_CODES.NOT_FOUND);
  });

  it('current is the latest version, without a session; an older one stays readable by its label', async () => {
    await publish('2027-01-01', at('2027-01-01T09:00:00.000Z'), at('2027-01-01T09:00:00.000Z'));
    await publish('2027-01-01.1', at('2027-01-01T10:00:00.000Z'), at('2027-02-01T10:00:00.000Z'), true);
    const current = await request(ctx.app.getHttpServer()).get('/legal/terms/current').expect(200);
    expect(termsCurrentSchema.parse(current.body)).toEqual({
      current: {
        version: '2027-01-01.1',
        publishedAt: '2027-01-01T10:00:00.000Z',
        effectiveAt: '2027-02-01T10:00:00.000Z',
        isMaterial: true,
        summaryEn: 'en 2027-01-01.1',
        summaryAr: 'ar 2027-01-01.1',
        bodyEn: '# 2027-01-01.1',
        bodyAr: '# ع 2027-01-01.1',
      },
    });
    const old = await request(ctx.app.getHttpServer()).get('/legal/terms/2027-01-01').expect(200);
    expect(termsVersionSchema.parse(old.body)).toMatchObject({ version: '2027-01-01', isMaterial: false, bodyAr: '# ع 2027-01-01' });
  });

  it.each(['2027-01-02', '2027-13-01', 'v1', '..%2F..%2Fetc'])('answers 404 NOT_FOUND for %s', async (version) => {
    await publish('2027-01-01', at('2027-01-01T09:00:00.000Z'), at('2027-01-01T09:00:00.000Z'));
    const res = await request(ctx.app.getHttpServer()).get(`/legal/terms/${version}`).expect(404);
    expect(res.body.code).toBe(ERROR_CODES.NOT_FOUND);
  });

  // Fix round 1 (M8): what the signup form needs, without the bodies (tens of kilobytes each), cacheable for a minute
  // by the browser and any shared cache: it is the same for everyone and holds no session data.
  it('current/meta answers the latest version and its dates only, public and cacheable for 60 s; null while dormant', async () => {
    const dormant = await request(ctx.app.getHttpServer()).get('/legal/terms/current/meta').expect(200);
    expect(termsCurrentMetaSchema.parse(dormant.body)).toEqual({ current: null });
    expect(dormant.headers['cache-control']).toBe('public, max-age=60');
    await publish('2027-01-01', at('2027-01-01T09:00:00.000Z'), at('2027-01-01T09:00:00.000Z'));
    await publish('2027-01-01.1', at('2027-01-01T10:00:00.000Z'), at('2027-02-01T10:00:00.000Z'), true);
    const res = await request(ctx.app.getHttpServer()).get('/legal/terms/current/meta').expect(200);
    expect(res.body).toEqual({
      current: { version: '2027-01-01.1', publishedAt: '2027-01-01T10:00:00.000Z', effectiveAt: '2027-02-01T10:00:00.000Z', isMaterial: true },
    });
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    // The full routes stay as they were: never cached (M13).
    const full = await request(ctx.app.getHttpServer()).get('/legal/terms/current').expect(200);
    expect(full.headers['cache-control']).toBe('no-store');
  });

  // M17c Task 3: the version list for the public /terms page: every version's label and dates, newest first, no texts.
  it('GET /legal/terms lists every version newest first, labels and dates only, without a session; empty while dormant', async () => {
    const dormant = await request(ctx.app.getHttpServer()).get('/legal/terms').expect(200);
    expect(dormant.body).toEqual({ versions: [] });
    // The list is the same for everyone, so like current/meta it is cacheable for a minute (M19 T8); the full routes stay no-store.
    expect(dormant.headers['cache-control']).toBe('public, max-age=60');
    await publish('2027-01-01', at('2027-01-01T09:00:00.000Z'), at('2027-01-01T09:00:00.000Z'));
    await publish('2027-01-01.1', at('2027-01-01T10:00:00.000Z'), at('2027-02-01T10:00:00.000Z'), true);
    await publish('2027-01-02', at('2027-01-02T10:00:00.000Z'), at('2027-02-02T10:00:00.000Z'));
    const res = await request(ctx.app.getHttpServer()).get('/legal/terms').expect(200);
    expect(res.body).toEqual({
      versions: [
        { version: '2027-01-02', publishedAt: '2027-01-02T10:00:00.000Z', effectiveAt: '2027-02-02T10:00:00.000Z', isMaterial: false },
        { version: '2027-01-01.1', publishedAt: '2027-01-01T10:00:00.000Z', effectiveAt: '2027-02-01T10:00:00.000Z', isMaterial: true },
        { version: '2027-01-01', publishedAt: '2027-01-01T09:00:00.000Z', effectiveAt: '2027-01-01T09:00:00.000Z', isMaterial: false },
      ],
    });
    expect(termsVersionListSchema.parse(res.body)).toEqual(res.body);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    const current = await request(ctx.app.getHttpServer()).get('/legal/terms/current').expect(200);
    expect(current.headers['cache-control']).toBe('no-store');
  });
});
