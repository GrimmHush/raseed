import { describe, expect, it } from 'vitest';
import caddyfile from './Caddyfile?raw';
import indexHtml from './index.html?raw';
import { CANONICAL_HOST, CANONICAL_ORIGIN, CRAWLER_FILES, INDEXABLE_PATHS } from './src/seo/site';
import payHtml from './pay.html?raw';
import payHomeHtml from './pay-home.html?raw';
import { CONTENT_SECURITY_POLICY, PAY_CONTENT_SECURITY_POLICY, PAY_HOME_CONTENT_SECURITY_POLICY, PAY_PERMISSIONS_POLICY, PERMISSIONS_POLICY, SECURITY_HEADERS } from './security-headers';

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

describe('the checkout page /pay (M31, D-201)', () => {
  const start = caddyfile.indexOf('handle @pay {');
  const block = caddyfile.slice(start, caddyfile.indexOf('\n\t}', start));

  it('is served as its own document, before the app, with exactly its own headers', () => {
    expect(caddyfile).toMatch(/^\s*@pay path \/pay \/pay\.html\s*$/m);
    expect(start).toBeGreaterThan(-1);
    expect(start).toBeLessThan(caddyfile.indexOf('\thandle {'));
    expect(block).toContain('rewrite * /pay.html');
    expect(caddyfile.match(/^\timport checkout_page$/gm)).toHaveLength(2); // the app's site, and the payment host's
    const sent = Object.fromEntries([...block.matchAll(/^\s*header ([A-Za-z-]+) (["`])(.*)\2\s*$/gm)].map((m) => [m[1]!, m[3]!]));
    expect(sent).toEqual({
      ...SECURITY_HEADERS,
      'Permissions-Policy': PAY_PERMISSIONS_POLICY,
      'Content-Security-Policy': PAY_CONTENT_SECURITY_POLICY,
      'Cache-Control': 'no-cache',
    });
  });

  it('allows only Paddle beyond this site, and no inline script or eval', () => {
    const hosts = PAY_CONTENT_SECURITY_POLICY.match(/https:\/\/[^\s;]+/g)!;
    for (const host of hosts) expect(host).toMatch(/^https:\/\/[a-z-]+\.paddle\.com$/);
    expect(/script-src ([^;]*)/.exec(PAY_CONTENT_SECURITY_POLICY)![1]).toBe("'self' https://cdn.paddle.com");
    expect([...payHtml.matchAll(/<script\b([^>]*)>/gi)].filter((m) => !/\bsrc\s*=/.test(m[1]!))).toEqual([]);
    expect(CONTENT_SECURITY_POLICY).not.toContain('paddle');
  });
});

describe("the payment host's front page (D-207)", () => {
  const start = caddyfile.indexOf('handle @payHome {');
  const block = caddyfile.slice(start, caddyfile.indexOf('\n\t}', start));

  it('is served at / of the payment host only, with its own headers', () => {
    expect(caddyfile).toMatch(/^\s*@payHome path \/\s*$/m);
    expect(start).toBeGreaterThan(caddyfile.indexOf('http://{$PAY_HOST'));
    expect(caddyfile.match(/handle @payHome \{/g)).toHaveLength(1);
    expect(block).toContain('rewrite * /pay-home.html');
    expect(caddyfile).toMatch(/handle \/pay-home\.html \{\s*respond 404\s*\}/); // never on the app's host
    const sent = Object.fromEntries([...block.matchAll(/^\s*header ([A-Za-z-]+) "(.*)"\s*$/gm)].map((m) => [m[1]!, m[2]!]));
    expect(sent).toEqual({ ...SECURITY_HEADERS, 'Content-Security-Policy': PAY_HOME_CONTENT_SECURITY_POLICY, 'Cache-Control': 'no-cache' });
  });

  it('runs no script and links to the prices and every legal page', () => {
    expect(payHomeHtml).not.toMatch(/<script\b|\sstyle=/i);
    for (const path of ['/', '/#pricing', '/terms', '/privacy', '/refunds']) expect(payHomeHtml).toContain(`href="${CANONICAL_ORIGIN}${path}"`);
  });
});

describe('Caddyfile: manifests (M22 Task 14)', () => {
  it('revalidates both manifests', () => {
    const line = /^\s*@revalidate path (.*)$/m.exec(caddyfile)?.[1]?.split(/\s+/) ?? [];
    expect(line).toContain('/manifest.webmanifest');
    expect(line).toContain('/manifest-ar.webmanifest');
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
 * checked with curl by scripts/ci/web-image-smoke.sh (CI's `images` job; staging-smoke.sh section 5).
 */
/** The headers of the blocks open just before `index`, outermost first: [] outside every block. */
export function openBlocksAt(text: string, index: number): string[] {
  const open: string[] = [];
  for (const raw of text.slice(0, index).split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#')) continue;
    if (line.endsWith('{')) open.push(line);
    else if (line === '}') open.pop();
  }
  return open;
}

describe('openBlocksAt', () => {
  const sample = '{\n\tadmin off\n}\n:8080 {\n\t# a { comment\n\tredir a b\n\thandle {\n\t\tredir c d\n\t}\n\tredir e f\n}\n';
  it('names the site block at the site level, the global block, and a handle inside it', () => {
    expect(openBlocksAt(sample, sample.indexOf('admin'))).toEqual(['{']);
    expect(openBlocksAt(sample, sample.indexOf('redir a'))).toEqual([':8080 {']);
    expect(openBlocksAt(sample, sample.indexOf('redir c'))).toEqual([':8080 {', 'handle {']);
    expect(openBlocksAt(sample, sample.indexOf('redir e'))).toEqual([':8080 {']);
  });
});

describe('Caddyfile: indexing (M19-a, D-177)', () => {
  const lines = caddyfile.split(/\r?\n/).map((l) => l.trim());
  // In the app's own site block: the checkout page's shared block stands before it (M31, D-203).
  const app = caddyfile.indexOf('\n:{$PORT:8080} {');
  const firstHandle = app + caddyfile.slice(app).search(/^\s*handle(_path)?\b/m);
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

  // "Before the first handle" alone passes a line that sits in the global options block or the site block's own
  // braces earlier on; the rule needs the line directly inside the site block (the site block `:{$PORT:8080} {`, see the Caddyfile comment).
  it.each(siteLevel)('has the line "%s" at the site level, not inside a braced block', (line) => {
    const at = caddyfile.search(new RegExp(`^[ \\t]*${line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]*$`, 'm'));
    expect(at).toBeGreaterThan(-1);
    const open = openBlocksAt(caddyfile, at);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatch(/^:\{\$PORT/); // the site block, not the global options block `{`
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

describe('Caddyfile: compression (checklist 03)', () => {
  it('encodes zstd and gzip at the site level, so /api/* responses are compressed too', () => {
    const at = caddyfile.search(/^[ \t]*encode zstd gzip[ \t]*$/m);
    expect(at).toBeGreaterThan(-1);
    const open = openBlocksAt(caddyfile, at);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatch(/^:\{\$PORT/);
    expect(at).toBeLessThan(caddyfile.indexOf('handle_path /api/*'));
  });
});
