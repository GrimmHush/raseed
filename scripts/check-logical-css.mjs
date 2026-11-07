#!/usr/bin/env node
import { readFile, glob } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const PHYSICAL = [
  'ml', 'mr', 'pl', 'pr', 'border-l', 'border-r',
  'rounded-l', 'rounded-r', 'rounded-tl', 'rounded-tr', 'rounded-bl', 'rounded-br',
  'left', 'right', 'inset-l', 'inset-r',
];
const EXACT = ['text-left', 'text-right', 'float-left', 'float-right', 'clear-left', 'clear-right'];

// A utility token is delimited by a word boundary on the left and either a
// hyphen-value or the token end on the right. The leading (?<![\w-]) stops
// `small-gap` matching `ml` and `html-right-pane` matching `right`.
const pattern = new RegExp(
  `(?<![\\w-])(?:(?:${PHYSICAL.join('|')})-[\\w./[\\]%-]+|${EXACT.join('|')})(?![\\w-])`,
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
