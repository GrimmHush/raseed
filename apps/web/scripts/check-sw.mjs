// Runs after `vite build` (see the build script): fails the build if dist/sw.js could ever serve
// /api from the shell or the cache (D-047).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const sw = readFileSync(fileURLToPath(new URL('../dist/sw.js', import.meta.url)), 'utf8');
const problems = [];
// Minified or not (the bundle is unminified when NODE_ENV is not production), whitespace may differ.
const DENYLIST = /denylist\s*:\s*\[\s*\/\^\\\/api\\\/\/\s*,\s*\/\^\\\/\\\.well-known\\\/\/\s*\]/;

if (!DENYLIST.test(sw)) problems.push('navigation fallback denylist for /api/ and /.well-known/ is missing');
if (!sw.includes('index.html')) problems.push('index.html is not precached');
// index.html loads it as a blocking script (the CSP allows no inline one): offline, a missing precache entry
// would drop the Arabic direction boot (M9, checklist 10).
if (!/url["']?\s*:\s*["']locale-boot\.js["']/.test(sw)) problems.push('locale-boot.js is not precached');
// generateSW emits registerRoute() only for runtimeCaching entries; the app configures none, so
// any call at all means something started caching requests.
if (/registerRoute\s*\(/.test(sw.replace(/registerRoute\s*\(\s*new [\w.]*NavigationRoute/g, ''))) problems.push('a runtime caching route is registered');
if (/\/api/.test(sw.replace(DENYLIST, ''))) problems.push('sw.js mentions /api outside the denylist');

if (problems.length) {
  console.error('check-sw failed:\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log('check-sw: ok');
