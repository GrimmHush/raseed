#!/usr/bin/env node
import { readFile, glob } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// Utilities that only exist with a value suffix (ml-4, left-0). A bare "left"
// is ordinary prose, so these must be followed by -<value>.
const VALUE_REQUIRED = ['ml', 'mr', 'pl', 'pr', 'left', 'right'];
// Utilities that are valid bare (border-l) or with a value (border-l-2).
const BARE_OR_VALUE = [
  'border-l', 'border-r',
  'rounded-l', 'rounded-r', 'rounded-tl', 'rounded-tr', 'rounded-bl', 'rounded-br',
];
const EXACT = ['text-left', 'text-right', 'float-left', 'float-right', 'clear-left', 'clear-right'];

// A utility token is delimited by a word boundary on the left and either a
// hyphen-value or the token end on the right. The leading (?<![\w-]) stops
// `small-gap` matching `ml`, `html-right-pane` matching `right` and
// `--left-x` (CSS custom property) matching `left`. One optional leading `-`
// is consumed so negative utilities (-ml-4) are reported with their sign;
// in `--left-x` the first `-` is followed by `-`, not a prefix, so it fails.
const VALUE = '[\\w./[\\]%-]+';
const pattern = new RegExp(
  `(?<![\\w-])-?(?:(?:${VALUE_REQUIRED.join('|')})-${VALUE}|(?:${BARE_OR_VALUE.join('|')})(?:-${VALUE})?|${EXACT.join('|')})(?![\\w-])`,
  'g',
);

export function findPhysicalUtilities(file, source) {
  const hits = [];
  source.split('\n').forEach((text, index) => {
    if (text.includes('logical-css-ignore')) return;
    for (const match of text.matchAll(pattern)) {
      hits.push({ file, line: index + 1, utility: match[0] });
    }
  });
  return hits;
}

async function main() {
  const all = [];
  for await (const file of glob('apps/web/src/**/*.{ts,tsx,css}')) {
    all.push(...findPhysicalUtilities(file, await readFile(file, 'utf8')));
  }
  if (all.length === 0) {
    console.log('logical-css: ok');
    return;
  }
  console.error('Physical-direction CSS found. HANDOVER section 12 requires logical utilities.');
  for (const h of all) console.error(`  ${h.file}:${h.line}  ${h.utility}`);
  console.error('\nUse ms-/me-/ps-/pe-/start-/end-/text-start/text-end instead.');
  console.error('If a case is genuinely direction-agnostic, add: // logical-css-ignore: <reason>');
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
