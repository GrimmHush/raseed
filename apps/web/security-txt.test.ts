// @vitest-environment node
import { describe, expect, it } from 'vitest';
import caddyfile from './Caddyfile?raw';
import securityTxt from './public/.well-known/security.txt?raw';
import { pwaOptions } from './vite.config';

const DAY = 24 * 60 * 60 * 1000;

/** RFC 9116 fields: name -> every value, in order. */
function fields(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const line of securityTxt.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    const m = /^([A-Za-z-]+):\s*(.+?)\s*$/.exec(line);
    if (!m) throw new Error(`security.txt line is not "Field: value": ${line}`);
    (out[m[1]!] ??= []).push(m[2]!);
  }
  return out;
}

describe('security.txt (M11 gap 24, RFC 9116)', () => {
  it('lists the security mailbox first, then the support line (ruling M11-f), and the canonical URL', () => {
    const f = fields();
    expect(f.Contact).toEqual(['mailto:security@raseedstock.com', 'https://wa.me/254795029950']);
    expect(f.Canonical).toEqual(['https://raseedstock.com/.well-known/security.txt']);
    expect(f['Preferred-Languages']).toEqual(['en, ar']);
  });

  it('has exactly one Expires, in ISO 8601 UTC, in the future and within 366 days', () => {
    const exp = fields().Expires;
    expect(exp).toHaveLength(1);
    expect(exp![0]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    const left = Date.parse(exp![0]!) - Date.now();
    // Failing here is the renewal reminder (checklist 24, "Every year before Expires"): push Expires one year ahead.
    expect(left, `security.txt Expires (${exp![0]}) has passed or is under 30 days away: renew it in apps/web/public/.well-known/security.txt (checklist 24)`).toBeGreaterThan(30 * DAY);
    expect(left, `security.txt Expires (${exp![0]}) is more than 366 days ahead; RFC 9116 asks for under a year`).toBeLessThanOrEqual(366 * DAY);
  });

  it('Caddy serves /.well-known/ from its own handler, ahead of the SPA fallback', () => {
    const wk = caddyfile.indexOf('handle /.well-known/*');
    const spa = caddyfile.indexOf('try_files {path} /index.html');
    expect(wk).toBeGreaterThan(-1);
    expect(wk).toBeLessThan(spa);
    const block = /handle \/\.well-known\/\* \{([^}]*)\}/.exec(caddyfile)![1]!;
    expect(block).toMatch(/file_server/);
    expect(block).not.toMatch(/try_files|rewrite/);
  });

  it('the service worker navigation fallback skips /.well-known/', () => {
    const deny = pwaOptions.workbox!.navigateFallbackDenylist!;
    expect(deny.some((re) => re.test('/.well-known/security.txt'))).toBe(true);
    expect(deny.some((re) => re.test('/items'))).toBe(false);
  });
});
