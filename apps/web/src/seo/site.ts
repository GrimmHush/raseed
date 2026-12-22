/**
 * Which URLs search engines may index (M19 T1, D-177). One origin serves the landing and the signed-in app, so the
 * rule is "noindex everything except these". The runtime rule is the Caddyfile's `@notApex` and `@noindexPath`
 * matchers; `robotsTag` below is the SPEC MODEL of that rule and no runtime code calls it. `seo.test.ts` pins its
 * table, `security-headers.test.ts` pins that the Caddyfile is built from these constants, and
 * `scripts/ci/web-image-smoke.sh` checks Caddy's real behaviour with curl (CI's `images` job and the staging smoke). Its
 * path lists are written out: keep them in step with these.
 */
export const CANONICAL_HOST = 'raseedstock.com';
export const CANONICAL_ORIGIN = `https://${CANONICAL_HOST}`;

/** Indexable pages, in Caddy `path` syntax: a trailing `/*` matches any path that starts with that prefix and slash (`/terms/2026-12-15`, `/terms/`, `/terms/x/y`), as Caddy does; `/terms` itself is the exact entry. */
export const INDEXABLE_PATHS = ['/', '/ar', '/terms', '/terms/*', '/privacy', '/refunds', '/login', '/signup'] as const;

/** The pages the sitemap lists. */
export const SITEMAP_PATHS = ['/', '/ar', '/terms', '/privacy', '/refunds'] as const;

/**
 * Files the crawler must read as they are, with no noindex: robots.txt and the sitemap. They are not in
 * INDEXABLE_PATHS or SITEMAP_PATHS; the Caddyfile exempts them from the `@noindexPath` matcher.
 */
export const CRAWLER_FILES = ['/robots.txt', '/sitemap.xml'] as const;

export const NOINDEX = 'noindex';

/**
 * The Arabic landing URL: `/ar`, any case, one optional trailing slash (`/AR`, `/ar/`). Not `/ar/x` or `/arx`. The
 * router serves all three spellings; only `/ar` is canonical and indexable (D-177), and `public/locale-boot.js` holds
 * a copy of this rule (it is a classic script and cannot import).
 */
export function isArabicLandingPath(pathname: string): boolean {
  return /^\/ar\/?$/i.test(pathname);
}

function matches(pattern: string, path: string): boolean {
  if (pattern.endsWith('/*')) return path.startsWith(pattern.slice(0, -1));
  return pattern === path;
}

/** `X-Robots-Tag` for a request, or null when the page may be indexed. Paths are compared case-insensitively, as Caddy does. */
export function robotsTag(path: string, host: string): string | null {
  if (host.toLowerCase() !== CANONICAL_HOST) return NOINDEX;
  const p = path.toLowerCase();
  if ((CRAWLER_FILES as readonly string[]).includes(p)) return null;
  return INDEXABLE_PATHS.some((pattern) => matches(pattern, p)) ? null : NOINDEX;
}
