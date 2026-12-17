#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// M18 Task 2 (D-165): the `changes` job of .github/workflows/ci.yml. Reads the changed paths of a pull request (one a
// line, `git diff --no-renames --name-only <base> HEAD`) and prints the two job outputs as `name=value` lines for
// $GITHUB_OUTPUT:
//   code=true        when any path is outside docs/**, **/*.md and out/** (what paths-ignore used to skip);
//   migrations=true  when any path can change what the upgrade job tests: apps/api/prisma/** (the schema and the seed
//                    as well as migrations/), the upgrade fixture, scripts/ci/**, scripts/lib/pg-compare.sh (the
//                    schema snapshot it diffs) or this workflow.
// --no-renames: a code file moved into docs/ must list its old path too, or `code` would come out false.
//
//   node scripts/ci/changes.mjs <file with the changed paths>

export function isDocsOnly(path) {
  return path.startsWith('docs/') || path.startsWith('out/') || path.endsWith('.md');
}

const MIGRATION_PATHS = [
  (p) => p.startsWith('apps/api/prisma/'),
  (p) => p.startsWith('apps/api/test/fixtures/upgrade/'),
  (p) => p.startsWith('scripts/ci/'),
  (p) => p === 'scripts/lib/pg-compare.sh',
  (p) => p === '.github/workflows/ci.yml',
];

export function classify(text) {
  const paths = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '');
  return {
    code: paths.some((p) => !isDocsOnly(p)),
    migrations: paths.some((p) => MIGRATION_PATHS.some((m) => m(p))),
  };
}

async function main() {
  const [file] = process.argv.slice(2);
  if (!file) {
    console.error('usage: node scripts/ci/changes.mjs <changed-paths file>');
    process.exitCode = 2;
    return;
  }
  const text = await readFile(file, 'utf8');
  const { code, migrations } = classify(text);
  const n = text.split(/\r?\n/).filter((l) => l.trim() !== '').length;
  console.error(`changes: ${n} paths; code=${code} migrations=${migrations}`);
  console.log(`code=${code}`);
  console.log(`migrations=${migrations}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
