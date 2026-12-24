// Runs after `vite build` (see the build script): the JS budget (M12, checklist 03).
//   node scripts/check-bundle-size.mjs [distDir]
// Initial JS is what the first page load must fetch before the app runs: the entry script index.html loads, every
// <link rel="modulepreload"> in it, and every chunk those import statically, followed transitively (Vite can hoist
// vendor code into a statically imported chunk). It must stay within 210 KB gzip in total. Every other chunk is
// lazy and must stay within 100 KB gzip on its own. Sizes are gzip level 9. Split before raising a limit: a raise
// needs a decision entry, as the 200 to 210 KB raise has (D-196).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

// 210 since M25 (D-196): zod 4's JSON-schema code is in every schema; was 200 (D-098)
export const INITIAL_LIMIT = 210 * 1024;
/**
 * What the production build adds to the initial JS and a plain build does not have: the error-tracking start-up code
 * (VITE_SENTRY_DSN, about 1.05 KB) and the id its upload step writes into every chunk (SENTRY_AUTH_TOKEN, about 0.45).
 * A build without them must leave that room, or it passes here and in CI and fails on Railway (D-215).
 */
export const trackingReserve = (env) => (env.VITE_SENTRY_DSN ? 0 : 1.2 * 1024) + (env.SENTRY_AUTH_TOKEN ? 0 : 0.55 * 1024);
export const LAZY_LIMIT = 100 * 1024;

const kb = (bytes) => (bytes / 1024).toFixed(2);

/** Root-absolute or relative script URLs in index.html, as paths relative to dist. */
function htmlScripts(html) {
  const urls = [];
  for (const tag of html.match(/<script\b[^>]*>/gi) ?? []) {
    if (!/type\s*=\s*["']module["']/i.test(tag)) continue;
    const src = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (src) urls.push(src[1]);
  }
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/rel\s*=\s*["']modulepreload["']/i.test(tag)) continue;
    const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (href) urls.push(href[1]);
  }
  return urls.filter((url) => !/^[a-z]+:|^\/\//i.test(url)).map((url) => posix.normalize(url.replace(/^\//, '')));
}

/**
 * The relative specifiers a chunk imports statically: `import … from "./x.js"`, bare `import "./x.js"` and
 * `export … from "./x.js"`, wherever they are. They are not always first: Vite puts its preload map first in a chunk
 * with dynamic imports, and Rollup can put helper code before an import of a manualChunks vendor chunk.
 * `import("./x.js")` is a dynamic import (a lazy chunk) and is never matched, nor is `x.import`.
 */
export function staticImports(code) {
  const statement = /(?<![\w$.])(?:import|export)\s*(?:[\w$*{}\s,]+?\s*from\s*)?["'](\.\.?\/[^"'\n]+)["']/g;
  return [...code.matchAll(statement)].map((match) => match[1]);
}

export function checkBundle(distDir, env = process.env) {
  const initialLimit = INITIAL_LIMIT - trackingReserve(env);
  const assetsDir = join(distDir, 'assets');
  const chunks = readdirSync(assetsDir).filter((name) => name.endsWith('.js')).map((name) => `assets/${name}`);
  const sizes = new Map(chunks.map((path) => [path, gzipSync(readFileSync(join(distDir, path)), { level: 9 }).length]));

  const roots = htmlScripts(readFileSync(join(distDir, 'index.html'), 'utf8')).filter((path) => path.endsWith('.js'));
  const problems = [];
  if (!roots.length) problems.push('index.html loads no module script');
  const initial = new Set();
  const queue = [...roots];
  while (queue.length) {
    const path = queue.shift();
    if (initial.has(path)) continue;
    const file = join(distDir, path);
    if (!existsSync(file)) {
      problems.push(`${path} is loaded at start but is not in dist`);
      continue;
    }
    initial.add(path);
    // latin1 keeps every byte, so a stray non-UTF-8 byte cannot shift the parse.
    // Only specifiers naming a file in dist: anything else matched inside a string literal is not a chunk.
    for (const spec of staticImports(readFileSync(file, 'latin1'))) {
      const target = posix.join(posix.dirname(path), spec);
      if (existsSync(join(distDir, target))) queue.push(target);
    }
  }

  const rows = [...sizes].sort((a, b) => b[1] - a[1]);
  const initialBytes = [...initial].reduce((sum, path) => sum + (sizes.get(path) ?? gzipSync(readFileSync(join(distDir, path)), { level: 9 }).length), 0);
  if (initialBytes > initialLimit) problems.push(`initial JS is ${kb(initialBytes)} KB gzip, over the ${kb(initialLimit)} KB budget`);
  for (const [path, bytes] of rows) {
    if (!initial.has(path) && bytes > LAZY_LIMIT) problems.push(`lazy chunk ${path} is ${kb(bytes)} KB gzip, over the ${kb(LAZY_LIMIT)} KB limit`);
  }
  return { rows, initial, initialBytes, initialLimit, problems };
}

function main() {
  const distDir = resolve(process.argv[2] ?? fileURLToPath(new URL('../dist', import.meta.url)));
  const { rows, initial, initialBytes, initialLimit, problems } = checkBundle(distDir);
  const width = Math.max(...rows.map(([path]) => path.length), 5);
  console.log(`${'chunk'.padEnd(width)}  ${'gzip KB'.padStart(9)}  kind`);
  for (const [path, bytes] of rows) console.log(`${path.padEnd(width)}  ${kb(bytes).padStart(9)}  ${initial.has(path) ? 'initial' : 'lazy'}`);
  console.log(`initial JS: ${kb(initialBytes)} KB gzip of ${kb(initialLimit)} KB (${initial.size} file(s)); lazy limit ${kb(LAZY_LIMIT)} KB each`);
  if (problems.length) {
    console.error('check-bundle-size failed:\n- ' + problems.join('\n- '));
    process.exit(1);
  }
  console.log('check-bundle-size: ok');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
