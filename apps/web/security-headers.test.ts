import { describe, expect, it } from 'vitest';
import caddyfile from './Caddyfile?raw';
import indexHtml from './index.html?raw';
import { CANONICAL_HOST, CANONICAL_ORIGIN, CRAWLER_FILES, INDEXABLE_PATHS } from './src/seo/site';
import { CONTENT_SECURITY_POLICY, PERMISSIONS_POLICY, SECURITY_HEADERS } from './security-headers';

/** The `header { ... }` block of the document handler: name -> value, as written in the Caddyfile. */
function caddyHeaders(): Record<string, string> {
  const block = /\bheader \{([^}]*)\}/.exec(caddyfile);
  if (!block) throw new Error('no header { } block in the Caddyfile');
  const out: Record<string, string> = {};
  for (const line of block[1]!.split('\n')) {
    const m = /^\s*([A-Za-z-]+)\s+"([^"]*)"\s*$/.exec(line);
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

describe('security headers (M9 checklist 10)', () => {
  it('the Caddyfile sends exactly the Content-Security-Policy in security-headers.ts', () => {
    expect(caddyHeaders()['Content-Security-Policy']).toBe(CONTENT_SECURITY_POLICY);
  });

  it('the Caddyfile sends the other five headers unchanged', () => {
    const { 'Content-Security-Policy': _csp, ...others } = caddyHeaders();
    expect(others).toEqual(SECURITY_HEADERS);
  });

  it('the Permissions-Policy denies the powerful features and leaves the clipboard alone (M14, ZAP 10063)', () => {
    for (const feature of ['camera', 'microphone', 'geolocation', 'payment', 'usb']) {
      expect(PERMISSIONS_POLICY.split(', ')).toContain(`${feature}=()`);
    }
    expect(PERMISSIONS_POLICY).not.toMatch(/clipboard/);
  });

  it('never relaxes scripts', () => {
    expect(CONTENT_SECURITY_POLICY).toMatch(/(^|; )script-src 'self'(;|$)/);
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/unsafe-inline|unsafe-eval/);
  });

  it('index.html has no inline script, so script-src needs no hash or nonce', () => {
    const inline = [...indexHtml.matchAll(/<script\b([^>]*)>/gi)].filter((m) => !/\bsrc\s*=/.test(m[1]!));
    expect(inline).toEqual([]);
  });

  it('the locale boot script is a classic blocking script in <head>', () => {
    const head = /<head>([\s\S]*?)<\/head>/.exec(indexHtml)![1]!;
    expect(head).toMatch(/<script src="\/locale-boot\.js"><\/script>/);
  });
});

/**
 * M15 Task 6 (D-122): the scheduled-job route is never served through the public web service. Checked against a real
 * Caddy 2.11.9 when written (case, `//` and `..` variants all 404); this keeps the block from being dropped or moved
 * after the `/api/*` proxy, where it would never match.
 */
describe('Caddyfile: /api/jobs is blocked (D-122)', () => {
  it('declares @jobs for /api/jobs and /api/jobs/*, answered with a plain 404', () => {
    expect(caddyfile).toMatch(/^\s*@jobs path \/api\/jobs \/api\/jobs\/\*\s*$/m);
    expect(caddyfile).toMatch(/handle @jobs \{\s*respond 404\s*\}/);
  });

  it('the @jobs handle precedes handle_path /api/*', () => {
    const block = caddyfile.indexOf('handle @jobs {');
    const proxy = caddyfile.indexOf('handle_path /api/* {');
    expect(block).toBeGreaterThan(-1);
    expect(proxy).toBeGreaterThan(-1);
    expect(block).toBeLessThan(proxy);
  });
});

/**
 * M19 T1 (M19-a, D-177): one origin, so the landing is indexable and the app is not. The lines are built from
 * src/seo/site.ts so the Caddyfile cannot drift from the spec model that seo.test.ts pins. Caddy's real behaviour is
 * checked with curl by scripts/ci/web-image-smoke.sh (CI's `images` job; staging-smoke.sh section 4b).
 */
describe('Caddyfile: indexing (M19-a, D-177)', () => {
  const lines = caddyfile.split(/\r?\n/).map((l) => l.trim());
  const firstHandle = caddyfile.search(/^\s*handle(_path)?\b/m);
  const www = `www.${CANONICAL_HOST}`;
  const siteLevel = [
    `@wwwHost host ${www}`,
    `redir @wwwHost ${CANONICAL_ORIGIN}{uri} 301`,
    `@notApex not host ${CANONICAL_HOST}`,
    'header @notApex X-Robots-Tag "noindex"',
    `@noindexPath not path ${[...INDEXABLE_PATHS, ...CRAWLER_FILES].join(' ')}`,
    'header @noindexPath X-Robots-Tag "noindex"',
  ];

  it.each(siteLevel)('has the line "%s", before the first handle', (line) => {
    expect(lines).toContain(line);
    expect(caddyfile.indexOf(line)).toBeLessThan(firstHandle);
  });

  it('serves robots.txt, sitemap.xml and favicon.ico as plain files, never the shell', () => {
    expect(lines).toContain('@seoFiles path /robots.txt /sitemap.xml /favicon.ico');
    const start = caddyfile.indexOf('handle @seoFiles {');
    expect(start).toBeGreaterThan(-1);
    const block = caddyfile.slice(start, caddyfile.indexOf('\n\t}', start));
    expect(block).toMatch(/\bfile_server\b/);
    expect(block).not.toMatch(/try_files/);
    expect(start).toBeLessThan(caddyfile.indexOf('\thandle {'));
  });

  it('keeps the security block the first `header {` block', () => {
    expect(caddyHeaders()['Content-Security-Policy']).toBe(CONTENT_SECURITY_POLICY);
  });
});
