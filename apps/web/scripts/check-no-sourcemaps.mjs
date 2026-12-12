// Runs after `vite build` and check-sw (see the build script): fails the build if the bundle would
// publish the source. Maps are uploaded to Sentry and deleted (or never built); no .js may point at one.
//
// Also (M9, D-079): a build without VITE_SENTRY_DSN must contain no Sentry code at all. The SDK import is
// behind a build-time constant (src/observability/sentry.ts); if a change ever pulls @sentry/* into the
// bundle unconditionally, every user would download it for nothing, so a text file in dist that mentions
// `sentry.io` or `@sentry/` fails a DSN-less build. (A build WITH a DSN legitimately contains both.)
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const sentryOff = !process.env.VITE_SENTRY_DSN;
const TEXT = /\.(?:m?js|html|css|json|webmanifest|txt|svg)$/;
const SENTRY = /sentry\.io|@sentry\//;
// M12: an ANALYZE=1 build writes the bundle report dist/stats.html, which lists every module in the graph,
// tree-shaken ones included (the unused @sentry/* modules show with no chunk). It is a local report, never
// deployed: a deploy build does not set ANALYZE, and Vite empties dist first, so it is skipped only then.
const REPORT = process.env.ANALYZE === '1' ? 'stats.html' : null;
const problems = [];

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(path);
      continue;
    }
    if (entry.name.endsWith('.map')) {
      problems.push(`source map left in dist: ${path}`);
      continue;
    }
    if (!TEXT.test(entry.name) || entry.name === REPORT) continue;
    const text = readFileSync(path, 'utf8');
    if (entry.name.endsWith('.js') && /sourceMappingURL=/.test(text)) problems.push(`sourceMappingURL in ${path}`);
    if (sentryOff && SENTRY.test(text)) problems.push(`Sentry code in a build without VITE_SENTRY_DSN: ${path}`);
  }
}
walk(dist);

if (problems.length) {
  console.error('check-no-sourcemaps failed:\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log(`check-no-sourcemaps: ok${sentryOff ? ' (no Sentry code: VITE_SENTRY_DSN is empty)' : ''}`);
