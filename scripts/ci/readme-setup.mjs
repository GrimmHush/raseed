#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// M25 (fresh-clone job of .github/workflows/ci.yml): the commands of the README's setup block, the one fenced bash
// block between <!-- setup:start --> and <!-- setup:end -->, without blank lines and whole-line # comments, so the job
// runs what the README says and the two cannot drift.
//
//   node scripts/ci/readme-setup.mjs README.md > setup.sh

const START = '<!-- setup:start -->';
const END = '<!-- setup:end -->';

export function extractSetup(readme) {
  const starts = readme.split(START).length - 1;
  const ends = readme.split(END).length - 1;
  if (starts === 0 || ends === 0) throw new Error(`the README needs both ${START} and ${END}`);
  if (starts > 1 || ends > 1) throw new Error(`${START} and ${END} may each appear once, not twice`);
  const between = readme.slice(readme.indexOf(START) + START.length, readme.indexOf(END));
  const block = /```bash\r?\n([\s\S]*?)```/.exec(between);
  if (!block) throw new Error('no fenced bash block between the setup markers');
  return block[1]
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== '' && !l.trim().startsWith('#'));
}

function main() {
  const [file] = process.argv.slice(2);
  if (!file) {
    console.error('usage: node scripts/ci/readme-setup.mjs <README.md>');
    process.exitCode = 2;
    return;
  }
  console.log(extractSetup(readFileSync(file, 'utf8')).join('\n'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
