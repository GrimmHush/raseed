#!/usr/bin/env node
// M19 T6 (checklist 24 "Translation review of new strings by a native Arabic speaker", D-185): the Arabic strings added
// or changed since a git ref, with their English twin, so the native reviewer reads a list instead of hunting.
//
//   pnpm locale:diff --since origin/release      # since the code production runs (git fetch first)
//   pnpm locale:diff --since <commit or tag>
//
// For every apps/web/src/locales/ar/<ns>.json it compares `git show <ref>:<file>` with the working tree, flattens the
// keys (`ns:a.b.c`) and prints one tab-separated line per added or changed key: key, English (current), Arabic
// (current). A namespace that did not exist at the ref counts as all new. Removed keys are not listed: there is
// nothing to read. No dependency; scripts/ops/locale-diff.test.mjs pins localeDiff.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** `{ a: { b: 'x' } }` -> `{ 'a.b': 'x' }`. Arrays and other values become strings. */
export function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = typeof v === 'string' ? v : JSON.stringify(v);
  }
  return out;
}

/**
 * The Arabic keys that are new in `after` or whose value differs from `before`, in `after`'s order, each with the
 * English value from `en` (the same namespace, current) when it has one; an Arabic-only plural form takes the English `_other`.
 * @param {Record<string, unknown>} before the Arabic namespace at the ref ({} when it did not exist)
 * @param {Record<string, unknown>} after the Arabic namespace now
 * @param {Record<string, unknown>} [en] the English namespace now
 * @returns {{ key: string, en?: string, ar: string }[]}
 */
export function localeDiff(before, after, en = {}) {
  const old = flatten(before);
  const now = flatten(after);
  const english = flatten(en);
  const out = [];
  for (const [key, ar] of Object.entries(now)) {
    if (Object.prototype.hasOwnProperty.call(old, key) && old[key] === ar) continue;
    // Arabic has six plural forms and English two: `_zero`, `_two`, `_few` and `_many` read against English `_other`.
    const plural = /_(zero|one|two|few|many|other)$/.exec(key);
    const twin = english[key] ?? (plural ? english[`${key.slice(0, plural.index)}_other`] : undefined);
    out.push(twin === undefined ? { key, ar } : { key, en: twin, ar });
  }
  return out;
}

const HELP = `Usage: node scripts/ops/locale-diff.mjs --since <git ref>

Prints, for every Arabic string added or changed since <ref>, one line: ns:key<TAB>English<TAB>Arabic.
Example: pnpm locale:diff --since origin/release (run git fetch first).`;

function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf('--since');
  const ref = at >= 0 ? args[at + 1] : undefined;
  if (args.includes('--help') || args.includes('-h')) {
    console.log(HELP);
    return;
  }
  if (!ref || ref.startsWith('-')) {
    console.error(HELP);
    process.exitCode = 2;
    return;
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const dir = join(root, 'apps', 'web', 'src', 'locales');
  // The ref must exist; a typo would otherwise read as "every namespace is new".
  execFileSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  let total = 0;
  for (const file of readdirSync(join(dir, 'ar')).filter((f) => f.endsWith('.json')).sort()) {
    const ns = file.slice(0, -'.json'.length);
    let before = {};
    try {
      const text = execFileSync('git', ['show', `${ref}:apps/web/src/locales/ar/${file}`], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      before = JSON.parse(text);
    } catch {
      before = {}; // the namespace is new since the ref
    }
    const after = JSON.parse(readFileSync(join(dir, 'ar', file), 'utf8'));
    let en = {};
    try {
      en = JSON.parse(readFileSync(join(dir, 'en', file), 'utf8'));
    } catch {
      en = {};
    }
    for (const line of localeDiff(before, after, en)) {
      total += 1;
      console.log(`${ns}:${line.key}\t${line.en ?? ''}\t${line.ar}`);
    }
  }
  console.error(`locale:diff: ${total} Arabic strings added or changed since ${ref}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (err) {
    console.error(`locale:diff: ${err.message}`);
    process.exitCode = 1;
  }
}
