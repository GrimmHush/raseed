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

  it('never answers the checkout page from the cache or with the shell (M31)', () => {
    const w = pwaOptions.workbox!;
    expect(w.globIgnores).toEqual(expect.arrayContaining(['pay.html', 'pay-home.html']));
    for (const path of ['/pay', '/pay.html', '/pay?_ptxn=txn_1']) expect(w.navigateFallbackDenylist!.some((re) => re.test(path))).toBe(true);
    expect(w.navigateFallbackDenylist!.some((re) => re.test('/payments'))).toBe(false);
  });

  it('precaches the trimmed woff2 fonts with the shell (M12)', () => {
    expect(pwaOptions.workbox!.globPatterns).toEqual(['**/*.{js,css,html,woff2,png,svg,webmanifest}']);
  });

  it('falls back to index.html except for /api, and caches no API response', () => {
    const w = pwaOptions.workbox!;
    expect(w.navigateFallback).toBe('index.html');
    expect(w.navigateFallbackDenylist!.some((re) => re.test('/api/x'))).toBe(true);
    expect(w.navigateFallbackDenylist!.some((re) => re.test('/items'))).toBe(false);
    // Crawler files are plain files (M19-d): the service worker must not answer them with the shell.
    for (const file of ['/robots.txt', '/sitemap.xml', '/favicon.ico']) {
      expect(w.navigateFallbackDenylist!.some((re) => re.test(file))).toBe(true);
    }
    // The platform console is a normal online page: the shell must still answer /platform and /platform/login.
    expect(w.navigateFallbackDenylist!.some((re) => re.test('/platform'))).toBe(false);
    expect(w.navigateFallbackDenylist!.some((re) => re.test('/platform/login'))).toBe(false);
    expect(w.runtimeCaching).toBeUndefined();
  });
});

function walkSrc(visit: (path: string, text: string) => void, dir = join(__dirname, '..')): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walkSrc(visit, path);
    else if (/\.(tsx?|css)$/.test(name) && !name.endsWith('pwaConfig.test.ts')) visit(path, readFileSync(path, 'utf8'));
  }
}

const DVH_FALLBACK = /@supports not \(height: 1dvh\) \{\n[\s\S]*?\n\}\n/;
const dvhFallbackBlock = (css: string) => DVH_FALLBACK.exec(css)?.[0] ?? '';
const withoutDvhFallback = (css: string) => css.replace(DVH_FALLBACK, '');

describe('browser floor and manifest (M13, ruling M13-d)', () => {
  // Ruling F-2: Firefox 98 (native <dialog>), not 90.
  it('declares the browser floor, the same in build.target and browserslist', async () => {
    const config = (await import('../../vite.config')).default as { build?: { target?: unknown } };
    expect(config.build?.target).toEqual(['chrome92', 'edge92', 'firefox98', 'safari15.4', 'ios15.4']);
    const pkg = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as { browserslist: string[] };
    expect(pkg.browserslist).toEqual(['chrome >= 92', 'edge >= 92', 'firefox >= 98', 'safari >= 15.4', 'ios_saf >= 15.4', 'samsung >= 16']);
  });

  it('pins cleanupOutdatedCaches', () => {
    expect(pwaOptions.workbox!.cleanupOutdatedCaches).toBe(true);
  });

  // The English manifest; the Arabic one is public/manifest-ar.webmanifest (M22 Task 14).
  it('manifest shortcuts open movement entry and incoming transfers', () => {
    const shortcuts = (pwaOptions.manifest as { shortcuts?: Array<{ url: string; icons: Array<{ src: string }> }> }).shortcuts!;
    expect(shortcuts.map((s) => s.url)).toEqual(['/movements/new', '/transfers?tab=incoming']);
    for (const s of shortcuts) expect(s.icons).toEqual([{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }]);
  });

  it('no min-h-screen or 100vh in src (the dvh fallback block of index.css aside)', () => {
    const hits: string[] = [];
    walkSrc((path, text) => {
      if (/(?:min-|max-)?h-screen|\b\d+[sl]?vh\b/.test(path.endsWith('index.css') ? withoutDvhFallback(text) : text)) hits.push(path);
    });
    expect(hits).toEqual([]);
  });

  // Final review M1: dvh needs Chrome/Edge 108, Firefox 101, Samsung 21, above the floor. Below it the declaration is
  // dropped; every dvh utility the app uses gets the vh value there instead.
  it('every dvh utility in src has a vh fallback for browsers without dvh', () => {
    const used = new Set<string>();
    walkSrc((path, text) => {
      if (!path.endsWith('.tsx') || path.endsWith('.test.tsx')) return;
      for (const m of text.matchAll(/(?<![\w-])((?:min-|max-)?h-(?:dvh|\[\d+dvh\]))(?![\w-])/g)) used.add(m[1]!);
    });
    expect(used.size).toBeGreaterThan(0);
    const fallback = dvhFallbackBlock(readFileSync(join(__dirname, '../index.css'), 'utf8'));
    for (const utility of used) {
      const selector = `.${utility.replace(/[[\]]/g, (c) => `\\${c}`)}`;
      const value = /\[(\d+)dvh\]/.exec(utility)?.[1] ?? '100';
      const property = utility.startsWith('min-') ? 'min-height' : utility.startsWith('max-') ? 'max-height' : 'height';
      expect(fallback, utility).toContain(`${selector} {\n    ${property}: ${value}vh;\n  }`);
    }
  });
});

type Manifest = Record<string, unknown> & { shortcuts: Array<Record<string, unknown>> };
const LANGUAGE_FIELDS = ['name', 'short_name', 'description', 'lang', 'dir'];
function withoutLanguage(m: Manifest): unknown {
  const rest = Object.fromEntries(Object.entries(m).filter(([k]) => !LANGUAGE_FIELDS.includes(k)));
  return { ...rest, shortcuts: m.shortcuts.map(({ name: _name, ...s }) => s) };
}

describe('the Arabic manifest (M22 Task 14)', () => {
  const arabic = JSON.parse(readFileSync(join(__dirname, '../../public/manifest-ar.webmanifest'), 'utf8')) as Manifest;

  it('the Arabic manifest matches the English one except language fields', () => {
    expect(withoutLanguage(arabic)).toEqual(withoutLanguage(pwaOptions.manifest as Manifest));
    expect(arabic.short_name).toBe('رصيد ستوك');
    expect(arabic.name).toBe('رصيد ستوك');
    expect(arabic.lang).toBe('ar');
    expect(arabic.dir).toBe('rtl');
    expect(arabic.id).toBe('/');
    expect(arabic.shortcuts.map((s) => s.name)).toEqual(['تسجيل حركة', 'التحويلات الواردة']);
  });

  it('precaches the Arabic manifest', () => {
    expect(pwaOptions.workbox!.globPatterns![0]).toContain('webmanifest');
    expect(statSync(join(__dirname, '../../public/manifest-ar.webmanifest')).isFile()).toBe(true);
  });
});

describe('production build (M7)', () => {
  it('ships no source maps', async () => {
    const config = (await import('../../vite.config')).default as { build?: { sourcemap?: unknown } };
    expect(config.build?.sourcemap).toBe(false);
  });
});
