import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA, type VitePWAOptions } from 'vite-plugin-pwa';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { visualizer } from 'rollup-plugin-visualizer';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CONTENT_SECURITY_POLICY, SECURITY_HEADERS } from './security-headers';
import { assertEuSentryDsn } from './sentry-dsn';

// Sentry's EU region only (D-079): a DSN on another host fails the build. The Docker build passes the DSN in
// the environment; loadEnv also reads an apps/web/.env.production, should one ever hold it.
assertEuSentryDsn(loadEnv('production', fileURLToPath(new URL('.', import.meta.url)), 'VITE_SENTRY_DSN').VITE_SENTRY_DSN);

// Source maps exist only to be uploaded to Sentry (M9, checklist 16): built hidden, uploaded, then deleted
// from dist. Without the upload token no map is built. scripts/check-no-sourcemaps.mjs enforces it.
const uploadMaps = Boolean(process.env.SENTRY_AUTH_TOKEN);
if (uploadMaps && !process.env.VITE_RELEASE) {
  // Maps are matched to events by release: an upload without one could never resolve a stack.
  throw new Error('SENTRY_AUTH_TOKEN is set but VITE_RELEASE is not: refusing to build source maps that cannot be matched to a release');
}

/**
 * react-router 7's package exports point every condition at dist/development (no "production" condition), so a
 * production build shipped the dev-warning build (M12). The two builds differ only in ENABLE_DEV_WARNINGS; this
 * points `react-router` and `react-router/dom` (both, or the app would get two routers) at dist/production in builds
 * only. Fails the build if an upgrade moves the files, rather than silently going back to the dev build.
 */
export function reactRouterProduction(): Plugin {
  return {
    name: 'raseed:react-router-production',
    apply: 'build',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (source !== 'react-router' && source !== 'react-router/dom') return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved) return null;
      const id = resolved.id.replace(/([\\/])dist\1development\1/, '$1dist$1production$1');
      if (id === resolved.id || !existsSync(id)) {
        throw new Error(`react-router-production: no production build beside ${resolved.id}`);
      }
      return { ...resolved, id };
    },
  };
}

/** Exported so a test can pin them (src/pwa/pwaConfig.test.ts). */
export const pwaOptions: Partial<VitePWAOptions> = {
  // A new version waits for the user's Reload (D-047); registration is in src/pwa/updateStore.ts. A signed-out page,
  // which has no banner, applies it itself when no form holds typed input (M21 Task 8, src/pwa/PublicPageUpdate.tsx).
  // favicon.ico stays out of globPatterns (not precached) and in the denylist below (a file, never the shell).
  registerType: 'prompt',
  injectRegister: false,
  // Precache the shell only. No runtime caching of /api: reference data lives in Dexie, and a stale
  // cached API response must never read as live (D-047).
  // sourcemap: false stops Workbox leaving a sourceMappingURL in sw.js / workbox-*.js on a token build
  // (scripts/check-no-sourcemaps.mjs would fail it).
  // globIgnores: the opt-in bundle report (ANALYZE=1) lands in dist and must never be precached or served offline.
  workbox: {
    navigateFallback: 'index.html',
    navigateFallbackDenylist: [/^\/api\//, /^\/\.well-known\//, /^\/(robots\.txt|sitemap\.xml|favicon\.ico)$/, /^\/pay(\.html)?(\?|$)/],
    sourcemap: false,
    cleanupOutdatedCaches: true,
    // pay.html (M31; Workbox matches the denylist against the path AND its query, `?_ptxn=`): from the cache it would carry no security policy of its own, so it is always fetched. pay-home.html (D-207) is the payment host's front page, never the app's.
    // guide/**: the import guide's screenshots (about 1.1 MB) belong to an online screen and are never precached (R5).
    globIgnores: ['**/node_modules/**/*', 'stats.html', 'guide/**', 'pay.html', 'pay-home.html'],
    // woff2 (M12): the trimmed Latin and Arabic font files, so the offline UI renders in its own typeface.
    globPatterns: ['**/*.{js,css,html,woff2,png,svg,webmanifest}'],
  },
  manifest: {
    // Keeps the identity of any existing install now that start_url is /login (F-2).
    id: '/',
    name: 'Raseed Stock',
    short_name: 'Raseed Stock',
    description: 'Warehouse and projects inventory',
    lang: 'en',
    dir: 'ltr',
    start_url: '/login',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#0f766e',
    // The English manifest. The Arabic one is public/manifest-ar.webmanifest (same id, start_url and icons); the
    // <link rel="manifest"> is swapped with the UI language by applyManifest (src/i18n/index.ts).
    shortcuts: [
      { name: 'Record a movement', url: '/movements/new', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
      { name: 'Incoming transfers', url: '/transfers?tab=incoming', icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] },
    ],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
};

export default defineConfig({
  plugins: [
    reactRouterProduction(),
    react(),
    VitePWA(pwaOptions),
    // M12: `ANALYZE=1 pnpm --filter @raseed/web build` writes the bundle report to dist/stats.html.
    ...(process.env.ANALYZE === '1' ? [visualizer({ filename: 'dist/stats.html', gzipSize: true })] : []),
    // Last, so it sees the final chunks.
    ...(uploadMaps
      ? [
          sentryVitePlugin({
            org: process.env.SENTRY_ORG,
            project: process.env.SENTRY_PROJECT,
            authToken: process.env.SENTRY_AUTH_TOKEN,
            // Sentry's EU region (Global Constraints).
            url: process.env.SENTRY_URL ?? 'https://de.sentry.io',
            release: { name: process.env.VITE_RELEASE },
            sourcemaps: { filesToDeleteAfterUpload: ['dist/**/*.map'] },
            telemetry: false,
          }),
        ]
      : []),
  ],
  resolve: {
    alias: {
      '@raseed/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // M7: the production bundle ships no source maps (they would publish the source). 'hidden' writes no
  // sourceMappingURL comment, and the maps are deleted after upload.
  // M13 (ruling M13-d): the browser floor, as in package.json browserslist. Safari 15.4 is the owner's iOS floor;
  // Firefox 98 is native <dialog> (ruling F-2). APIs newer than the floor are kept out by the lint guard
  // (eslint-shared.cjs BROWSER_FLOOR_RULES): esbuild lowers syntax to this target, never library calls.
  build: { sourcemap: uploadMaps ? 'hidden' : false, target: ['chrome92', 'edge92', 'firefox98', 'safari15.4', 'ios15.4'], rollupOptions: { input: { index: 'index.html', pay: 'pay.html', payHome: 'pay-home.html' } } },
  server: {
    port: 5173,
    // Proxying in dev keeps the API same-origin, so the httpOnly refresh
    // cookie is sent without any SameSite exception.
    proxy: { '/api': { target: 'http://localhost:3000', changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, '') } },
  },
  // The browser e2e suite serves the production bundle through `vite preview`
  // (playwright.config.ts), so the port has to be stated here: Vite falls back to
  // `server.proxy` for the preview server but NOT to `server.port`, and would
  // otherwise listen on its own default of 4173. strictPort so a port already in
  // use fails loudly instead of serving the suite from an unexpected one.
  preview: {
    port: 5173,
    strictPort: true,
    // The browser suite runs under the policy that ships (M9, checklist 10); Caddy sends the same in production.
    headers: { ...SECURITY_HEADERS, 'Content-Security-Policy': CONTENT_SECURITY_POLICY },
  },
});
