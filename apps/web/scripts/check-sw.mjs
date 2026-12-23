// Runs after `vite build` (see the build script): fails the build if dist/sw.js could ever serve
// /api from the shell or the cache (D-047).
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const sw = readFileSync(fileURLToPath(new URL('../dist/sw.js', import.meta.url)), 'utf8');
const problems = [];
// Minified or not (the bundle is unminified when NODE_ENV is not production), whitespace may differ.
// The list is /api/, /.well-known/, then the crawler files (M19 T1: robots.txt, sitemap.xml and favicon.ico are plain
// files, never the shell). The first two stay in this order and the whole list is stripped before the /api check below.
const DENYLIST = /denylist\s*:\s*\[\s*\/\^\\\/api\\\/\/\s*,\s*\/\^\\\/\\\.well-known\\\/\/\s*,\s*\/\^\\\/\(robots\\\.txt\|sitemap\\\.xml\|favicon\\\.ico\)\$\/\s*,\s*\/\^\\\/pay\(\\\.html\)\?\(\\\?\|\$\)\/\s*\]/;

if (!DENYLIST.test(sw)) problems.push('navigation fallback denylist for /api/, /.well-known/ and the crawler files and /pay is missing');
// M31: from the precache the checkout page would lose its own security policy.
if (/url["']?\s*:\s*["']pay\.html["']/.test(sw)) problems.push('pay.html is precached');
if (!sw.includes('index.html')) problems.push('index.html is not precached');
// index.html loads it as a blocking script (the CSP allows no inline one): offline, a missing precache entry
// would drop the Arabic direction boot (M9, checklist 10).
if (!/url["']?\s*:\s*["']locale-boot\.js["']/.test(sw)) problems.push('locale-boot.js is not precached');
// M12: every route is a lazy chunk, and the offline screens must open offline even if never visited, so
// every script in assets/ is precached. The opt-in bundle report (ANALYZE=1) never is.
const assetNames = readdirSync(fileURLToPath(new URL('../dist/assets', import.meta.url)));
const assets = assetNames.filter((name) => name.endsWith('.js'));
const unprecached = assets.filter((name) => !sw.includes(`assets/${name}`));
if (unprecached.length) problems.push(`chunks not precached: ${unprecached.join(', ')}`);
// The UI's own Latin and Arabic woff2 files are precached too, so offline text renders in its typeface (M12).
const fonts = assetNames.filter((name) => name.endsWith('.woff2'));
for (const subset of ['ibm-plex-sans-latin-', 'ibm-plex-sans-arabic-arabic-']) {
  if (!fonts.some((name) => name.startsWith(subset))) problems.push(`no ${subset}*.woff2 font in dist/assets`);
}
const unprecachedFonts = fonts.filter((name) => !sw.includes(`assets/${name}`));
if (unprecachedFonts.length) problems.push(`fonts not precached: ${unprecachedFonts.join(', ')}`);
if (sw.includes('stats.html')) problems.push('the bundle report stats.html is precached');
// The import guide's screenshots belong to an online screen: about 1.1 MB the precache must not carry (M12, R5).
if (/["']guide\//.test(sw)) problems.push('the guide screenshots are precached');
// generateSW emits registerRoute() only for runtimeCaching entries; the app configures none, so
// any call at all means something started caching requests.
if (/registerRoute\s*\(/.test(sw.replace(/registerRoute\s*\(\s*new [\w.]*NavigationRoute/g, ''))) problems.push('a runtime caching route is registered');
if (/\/api/.test(sw.replace(DENYLIST, ''))) problems.push('sw.js mentions /api outside the denylist');

if (problems.length) {
  console.error('check-sw failed:\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log('check-sw: ok');
