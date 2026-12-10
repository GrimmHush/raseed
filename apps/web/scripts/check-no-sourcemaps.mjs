// Runs after `vite build` and check-sw (see the build script): fails the build if the bundle would
// publish the source. Maps are uploaded to Sentry and deleted (or never built); no .js may point at one.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const problems = [];

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (entry.name.endsWith('.map')) problems.push(`source map left in dist: ${path}`);
    else if (entry.name.endsWith('.js') && /sourceMappingURL=/.test(readFileSync(path, 'utf8'))) problems.push(`sourceMappingURL in ${path}`);
  }
}
walk(dist);

if (problems.length) {
  console.error('check-no-sourcemaps failed:\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log('check-no-sourcemaps: ok');
