import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA, type VitePWAOptions } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';

/** Exported so a test can pin them (src/pwa/pwaConfig.test.ts). */
export const pwaOptions: Partial<VitePWAOptions> = {
  // A new version waits for the user's Reload (D-047); registration is in src/pwa/updateStore.ts.
  registerType: 'prompt',
  injectRegister: false,
  // Precache the shell only. No runtime caching of /api: reference data lives in Dexie, and a stale
  // cached API response must never read as live (D-047).
  workbox: { navigateFallback: 'index.html', navigateFallbackDenylist: [/^\/api\//] },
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
  ],
  resolve: {
    alias: {
      '@raseed/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // M7: the production bundle ships no source maps (they would publish the source). Stated, not left to the default.
  build: { sourcemap: false },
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
  },
});
