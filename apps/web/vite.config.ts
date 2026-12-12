import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA, type VitePWAOptions } from 'vite-plugin-pwa';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { visualizer } from 'rollup-plugin-visualizer';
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

/** Exported so a test can pin them (src/pwa/pwaConfig.test.ts). */
export const pwaOptions: Partial<VitePWAOptions> = {
  // A new version waits for the user's Reload (D-047); registration is in src/pwa/updateStore.ts.
  registerType: 'prompt',
  injectRegister: false,
  // Precache the shell only. No runtime caching of /api: reference data lives in Dexie, and a stale
  // cached API response must never read as live (D-047).
  // sourcemap: false stops Workbox leaving a sourceMappingURL in sw.js / workbox-*.js on a token build
  // (scripts/check-no-sourcemaps.mjs would fail it).
  // globIgnores: the opt-in bundle report (ANALYZE=1) lands in dist and must never be precached or served offline.
  workbox: {
    navigateFallback: 'index.html',
    navigateFallbackDenylist: [/^\/api\//, /^\/\.well-known\//],
    sourcemap: false,
    globIgnores: ['**/node_modules/**/*', 'stats.html'],
  },
  manifest: {
    // Keeps the identity of any existing install now that start_url is /login (F-2).
    id: '/',
    name: 'Raseed',
    short_name: 'Raseed',
    description: 'Warehouse and projects inventory',
    lang: 'en',
    dir: 'ltr',
    start_url: '/login',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#0f766e',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-512-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
};

export default defineConfig({
  plugins: [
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
  build: { sourcemap: uploadMaps ? 'hidden' : false },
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
