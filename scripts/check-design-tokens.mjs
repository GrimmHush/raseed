#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { readFile, glob } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// Design-token guard (M12 Task 11). Colours come from the Tailwind theme (tailwind.config.ts, which
// is the token source and is not scanned), sizes from the type and spacing scale, and every figure
// from packages/shared/src/format.ts, which pins Western digits and half-up rounding in both
// languages. A raw hex, an arbitrary px class or an ad hoc number formatter skips one of those.
//
// Scope: the web app's TypeScript (apps/web/src) for all three rules, and the shared package for
// the formatting rule. Out of scope by design: tests and test helpers (fixtures need literal
// values), apps/web/security-headers.ts (CSP hashes and sources, not styles), stylesheets
// (index.css holds the focus ring and safe-area insets as plain CSS) and the API, whose toFixed
// calls serialise Decimals for the wire rather than format figures for a reader.

const RULES = [
  { id: 'hex', re: /#[0-9a-fA-F]{3,8}\b/g, applies: (file) => file.startsWith('apps/web/src/'),
    hint: 'use a theme colour class (brand-*, ink, success-*, ...) from tailwind.config.ts' },
  { id: 'px', re: /\[-?\d*\.?\d+px\]/g, applies: (file) => file.startsWith('apps/web/src/'),
    hint: 'use the Tailwind scale (text-sm, mt-2, ...) or a rem value' },
  { id: 'format', re: /\btoFixed\(|\btoLocaleString\(|new\s+Intl\.NumberFormat\b/g,
    applies: (file) => file !== 'packages/shared/src/format.ts',
    hint: 'use formatQty / formatQtyUnit / formatMoney / formatInt from @raseed/shared' },
];

export const SCAN = ['apps/web/src/**/*.{ts,tsx}', 'packages/shared/src/**/*.ts'];
export const ALLOW_FILE = 'scripts/design-tokens-allow.json';

const slash = (p) => p.replaceAll('\\', '/');
const excluded = (file) =>
  /(^|\/)(node_modules|dist|dev-dist)\//.test(file) ||
  /\.test\.(ts|tsx)$/.test(file) ||
  file.startsWith('apps/web/src/test/') ||
  file === 'apps/web/security-headers.ts';

export function findTokenViolations(file, source) {
  const hits = [];
  const path = slash(file);
  source.split('\n').forEach((text, index) => {
    for (const { id, re, applies, hint } of RULES) {
      if (!applies(path)) continue;
      for (const match of text.matchAll(re)) {
        hits.push({ file: path, line: index + 1, rule: id, text: match[0], source: text, hint });
      }
    }
  });
  return hits;
}

/**
 * Hits minus the allow-list. An entry names a file, a rule and a fragment of the offending line
 * (not a line number, which any edit above it would break), plus the reason it is allowed. An entry
 * without a reason allows nothing, and one that matches no hit is stale and fails the run, so the
 * list cannot quietly outlive the code it excuses.
 */
export function checkSources(files, allow) {
  const invalid = allow.filter((e) => typeof e.reason !== 'string' || e.reason.trim() === '');
  const valid = allow.filter((e) => !invalid.includes(e));
  const used = new Set();
  const violations = [];
  for (const { file, source } of files) {
    for (const hit of findTokenViolations(file, source)) {
      const entry = valid.find((e) => e.file === hit.file && e.rule === hit.rule && hit.source.includes(e.line));
      if (entry) used.add(entry);
      else violations.push(hit);
    }
  }
  const stale = valid.filter((e) => !used.has(e));
  return { violations, stale, invalid };
}

async function main() {
  const files = new Set();
  for await (const file of glob(SCAN)) {
    const path = slash(file);
    if (!excluded(path)) files.add(path);
  }
  const sources = [...files].sort().map((file) => ({ file, source: readFileSync(file, 'utf8') }));
  const allow = existsSync(ALLOW_FILE) ? JSON.parse(await readFile(ALLOW_FILE, 'utf8')) : [];
  const { violations, stale, invalid } = checkSources(sources, allow);
  if (violations.length === 0 && stale.length === 0 && invalid.length === 0) {
    console.log(`design-tokens: ok (${sources.length} files, ${allow.length} allow-listed)`);
    return;
  }
  if (violations.length) {
    console.error('Values outside the design tokens or the shared formatters:');
    for (const v of violations) console.error(`  ${v.file}:${v.line}  ${v.rule}  ${v.text}  -> ${v.hint}`);
  }
  for (const e of invalid) console.error(`  ${ALLOW_FILE}: entry for ${e.file} (${e.rule}) has no reason`);
  for (const e of stale) console.error(`  ${ALLOW_FILE}: stale entry for ${e.file} (${e.rule}) "${e.line}" matches nothing`);
  console.error(`\nIf a case is genuine, add it to ${ALLOW_FILE} with { file, rule, line, reason }.`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
