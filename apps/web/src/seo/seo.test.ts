import { describe, expect, it } from 'vitest';
import robotsTxt from '../../public/robots.txt?raw';
import sitemapXml from '../../public/sitemap.xml?raw';
import { CANONICAL_HOST, CANONICAL_ORIGIN, INDEXABLE_PATHS, NOINDEX, SITEMAP_PATHS, isArabicLandingPath, robotsTag } from './site';

const APEX = CANONICAL_HOST;
const RAILWAY = 'web-production-b9b533dd.up.railway.app';

describe('robotsTag: the spec model of the Caddyfile indexing rule (M19 T1, D-177)', () => {
  it.each(['/', '/ar', '/terms', '/terms/2026-12-15', '/terms/', '/terms/x/y', '/privacy', '/refunds', '/login', '/signup'])('%s is indexable on the apex', (path) => {
    expect(robotsTag(path, APEX)).toBeNull();
  });

  it.each([
    '/items',
    '/settings/billing',
    '/platform/login',
    '/forgot-password',
    '/api/health',
    '/termsx',
    '/privacy/x',
    '/ar/',
    '/login/x',
  ])('%s is noindex on the apex', (path) => {
    expect(robotsTag(path, APEX)).toBe(NOINDEX);
  });

  it('static files: robots.txt and sitemap.xml carry no noindex, the rest of the static tree does', () => {
    expect(robotsTag('/robots.txt', APEX)).toBeNull();
    expect(robotsTag('/sitemap.xml', APEX)).toBeNull();
    for (const path of ['/assets/index-abc.js', '/icons/icon-192.png', '/guide/step-1.png', '/favicon.ico']) {
      expect(robotsTag(path, APEX)).toBe(NOINDEX);
    }
  });

  it('every path is noindex on any other host, robots.txt and the landing included', () => {
    for (const path of ['/', '/ar', '/terms', '/login', '/robots.txt', '/sitemap.xml', '/items']) {
      expect(robotsTag(path, RAILWAY)).toBe(NOINDEX);
      expect(robotsTag(path, 'www.raseedstock.com')).toBe(NOINDEX);
      expect(robotsTag(path, 'localhost')).toBe(NOINDEX);
    }
  });

  it('the sitemap pages are all indexable', () => {
    for (const path of SITEMAP_PATHS) expect(robotsTag(path, APEX)).toBeNull();
    expect(INDEXABLE_PATHS).toEqual(expect.arrayContaining([...SITEMAP_PATHS]));
  });
});

describe('robots.txt', () => {
  it('allows everything, names the sitemap, and disallows nothing', () => {
    expect(robotsTxt.trim().split(/\r?\n/)).toEqual(['User-agent: *', 'Allow: /', `Sitemap: ${CANONICAL_ORIGIN}/sitemap.xml`]);
    // Not even /api/: Google's renderer obeys robots.txt for the page's own fetches, so a disallowed
    // /api/public/plans would leave the crawled landing with no prices, and a disallowed path's noindex is never seen.
    expect(robotsTxt).not.toMatch(/disallow/i);
  });
});

describe('sitemap.xml', () => {
  const urls = [...sitemapXml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]!);
  const loc = (block: string) => /<loc>([^<]*)<\/loc>/.exec(block)![1]!;

  it('lists exactly the sitemap pages under the canonical origin', () => {
    expect(urls.map(loc)).toEqual(SITEMAP_PATHS.map((p) => `${CANONICAL_ORIGIN}${p === '/' ? '/' : p}`));
  });

  it('/ and /ar each carry en, ar and x-default (to /) alternates', () => {
    for (const block of urls.filter((b) => [`${CANONICAL_ORIGIN}/`, `${CANONICAL_ORIGIN}/ar`].includes(loc(b)))) {
      const links = [...block.matchAll(/<xhtml:link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]]);
      expect(links).toEqual([
        ['en', `${CANONICAL_ORIGIN}/`],
        ['ar', `${CANONICAL_ORIGIN}/ar`],
        ['x-default', `${CANONICAL_ORIGIN}/`],
      ]);
    }
    expect(urls).toHaveLength(SITEMAP_PATHS.length);
  });
});

describe('isArabicLandingPath (M20 T2; D-177: only /ar is canonical, the spellings are served)', () => {
  it.each(['/ar', '/AR', '/Ar', '/ar/'])('is true for %s', (path) => {
    expect(isArabicLandingPath(path)).toBe(true);
  });
  it.each(['/', '/ar/x', '/arx', '/ar//', '/arabic', '/x/ar', ''])('is false for %j', (path) => {
    expect(isArabicLandingPath(path)).toBe(false);
  });
});
