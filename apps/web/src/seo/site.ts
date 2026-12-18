/**
 * Which URLs search engines may index (M19 T1, D-177). One origin serves the landing and the signed-in app, so the
 * rule is "noindex everything except these". The runtime rule is the Caddyfile's `@notApex` and `@noindexPath`
 * matchers; `robotsTag` below is the SPEC MODEL of that rule and no runtime code calls it. `seo.test.ts` pins its
 * table, `security-headers.test.ts` pins that the Caddyfile is built from these constants, and the staging smoke
 * checks Caddy's real behaviour with curl.
 */
export const CANONICAL_HOST = 'raseedstock.com';
export const CANONICAL_ORIGIN = `https://${CANONICAL_HOST}`;

/** Indexable pages, in Caddy `path` syntax: `/*` means exactly one further segment (`/terms/2026-12-15`, not `/terms/x/y`). */
export const INDEXABLE_PATHS = ['/', '/ar', '/terms', '/terms/*', '/login', '/signup'] as const;

/** The pages the sitemap lists. */
export const SITEMAP_PATHS = ['/', '/ar', '/terms'] as const;

/**
 * Files the crawler must read as they are, with no noindex: robots.txt and the sitemap. They are not in
 * INDEXABLE_PATHS or SITEMAP_PATHS; the Caddyfile exempts them from the `@noindexPath` matcher.
 */
export const CRAWLER_FILES = ['/robots.txt', '/sitemap.xml'] as const;

export const NOINDEX = 'noindex';

function matches(pattern: string, path: string): boolean {
  if (pattern.endsWith('/*')) {
    const base = pattern.slice(0, -2);
    return path.startsWith(`${base}/`) && path.length > base.length + 1 && !path.slice(base.length + 1).includes('/');
  }
  return pattern === path;
}

/** `X-Robots-Tag` for a request, or null when the page may be indexed. Paths are compared case-insensitively, as Caddy does. */
export function robotsTag(path: string, host: string): string | null {
  if (host.toLowerCase() !== CANONICAL_HOST) return NOINDEX;
  const p = path.toLowerCase();
  if ((CRAWLER_FILES as readonly string[]).includes(p)) return null;
  return INDEXABLE_PATHS.some((pattern) => matches(pattern, p)) ? null : NOINDEX;
}
