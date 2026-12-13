// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pwaOptions } from '../../vite.config';

// The built sw.js itself is checked by scripts/check-sw.mjs, which runs in `pnpm build` (and so in CI).
// This test pins the options that produce it and always runs.
describe('VitePWA options (D-047)', () => {
  it('registers in prompt mode with the plugin injecting nothing', () => {
    expect(pwaOptions.registerType).toBe('prompt');
    expect(pwaOptions.injectRegister).toBe(false);
  });

  it('writes no source map for sw.js, so a Sentry token build leaves no sourceMappingURL', () => {
    expect(pwaOptions.workbox!.sourcemap).toBe(false);
  });

  it('opens the installed app on the login screen, in English', () => {
    expect(pwaOptions.manifest).toMatchObject({ start_url: '/login', lang: 'en', dir: 'ltr' });
  });

  it('keeps the app identity at / now that start_url is /login', () => {
    expect(pwaOptions.manifest).toMatchObject({ id: '/' });
  });

  it('never precaches the opt-in bundle report (M12), and keeps Workbox\'s own node_modules ignore', () => {
    expect(pwaOptions.workbox!.globIgnores).toEqual(expect.arrayContaining(['stats.html', '**/node_modules/**/*']));
  });

  it('never precaches the import guide screenshots, which belong to an online screen (M12, R5)', () => {
    expect(pwaOptions.workbox!.globIgnores).toContain('guide/**');
  });

  it('precaches the trimmed woff2 fonts with the shell (M12)', () => {
    expect(pwaOptions.workbox!.globPatterns).toEqual(['**/*.{js,css,html,woff2,png,svg,webmanifest}']);
  });

  it('falls back to index.html except for /api, and caches no API response', () => {
    const w = pwaOptions.workbox!;
    expect(w.navigateFallback).toBe('index.html');
    expect(w.navigateFallbackDenylist!.some((re) => re.test('/api/x'))).toBe(true);
    expect(w.navigateFallbackDenylist!.some((re) => re.test('/items'))).toBe(false);
    // The platform console is a normal online page: the shell must still answer /platform and /platform/login.
    expect(w.navigateFallbackDenylist!.some((re) => re.test('/platform'))).toBe(false);
    expect(w.navigateFallbackDenylist!.some((re) => re.test('/platform/login'))).toBe(false);
    expect(w.runtimeCaching).toBeUndefined();
  });
});

describe('browser floor and manifest (M13, ruling M13-d)', () => {
  it('declares the browser floor', async () => {
    const config = (await import('../../vite.config')).default as { build?: { target?: unknown } };
    expect(config.build?.target).toEqual(['chrome92', 'edge92', 'firefox90', 'safari15.4', 'ios15.4']);
  });

  it('pins cleanupOutdatedCaches', () => {
    expect(pwaOptions.workbox!.cleanupOutdatedCaches).toBe(true);
  });

  // English only: a static manifest has one language (known limit).
  it('manifest shortcuts open movement entry and incoming transfers', () => {
    const shortcuts = (pwaOptions.manifest as { shortcuts?: Array<{ url: string; icons: Array<{ src: string }> }> }).shortcuts!;
    expect(shortcuts.map((s) => s.url)).toEqual(['/movements/new', '/transfers?tab=incoming']);
    for (const s of shortcuts) expect(s.icons).toEqual([{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }]);
  });

  it('no min-h-screen or 100vh in src', () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(tsx?|css)$/.test(name) && !name.endsWith('pwaConfig.test.ts') && /(?:min-|max-)?h-screen|\b100[sl]?vh\b/.test(readFileSync(path, 'utf8'))) hits.push(path);
      }
    };
    walk(join(__dirname, '..'));
    expect(hits).toEqual([]);
  });
});

describe('production build (M7)', () => {
  it('ships no source maps', async () => {
    const config = (await import('../../vite.config')).default as { build?: { sourcemap?: unknown } };
    expect(config.build?.sourcemap).toBe(false);
  });
});
