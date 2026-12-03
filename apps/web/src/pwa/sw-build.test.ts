import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Reads the production build (vitest runs from apps/web), so it skips cleanly when `pnpm build` has not run.
const sw = resolve(process.cwd(), 'dist/sw.js');

describe.skipIf(!existsSync(sw))('built service worker (D-047)', () => {
  const text = existsSync(sw) ? readFileSync(sw, 'utf8') : '';

  it('keeps /api out of the navigation fallback and precaches the shell', () => {
    expect(text).toContain(String.raw`denylist:[/^\/api\//]`);
    expect(text).toContain('index.html');
  });

  it('has no runtime caching route for /api', () => {
    expect(text).not.toMatch(/registerRoute\([^)]*api/);
  });
});
