// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * AppShell's skip link is `href="#main"`, and AppShell is rendered by each route file rather than a layout route, so
 * every screen that renders it must give its own <main> that id. Without it the link works only through its click
 * handler: Lighthouse and axe's skip-link rule fail, and so does any activation that does not fire `click`.
 */
const src = fileURLToPath(new URL('../..', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [path] : [];
  });
}

const shells = sources(src).filter((path) => readFileSync(path, 'utf8').includes('<AppShell'));

describe('skip link target', () => {
  it('finds the screens that render AppShell', () => {
    // A guard on the scan itself: a moved folder would otherwise leave nothing to check.
    expect(shells.length).toBeGreaterThanOrEqual(27);
  });

  it.each(shells.map((path) => [path.slice(src.length).replace(/\\/g, '/')]))('%s has exactly one <main id="main"> or <Page>', (file) => {
    const text = readFileSync(join(src, file), 'utf8');
    // A screen's <main> is either its own element with id="main" or the kit's <Page>, which renders main#main.
    const mains = text.match(/<main\b[^>]*>|<Page\b[^>]*>/g) ?? [];
    expect(mains).toHaveLength(1);
    expect(mains[0]).toMatch(/^<Page\b|\bid="main"/);
  });
});
