#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// M18 Task 2 (D-165): the `changes` job of .github/workflows/ci.yml. Reads the changed paths of a pull request (one a
// line, `git diff --no-renames --name-only <base> HEAD`) and prints the two job outputs as `name=value` lines for
// $GITHUB_OUTPUT:
//   code=true        when any path is code. Docs-only means docs/**, out/** or a *.md OUTSIDE apps/, packages/ and
//                    e2e/, minus the docs/ files a test reads (TEST_READ_DOCS): those are code, because editing one
//                    can fail a suite. A *.md under apps/, packages/ or e2e/ is always code (a vitest
//                    toMatchFileSnapshot target, for one). Every docs/runbooks/*.md that docs/operations-calendar.md names
//                    is code too (M20 T4: scripts/ops/ops-calendar.test.mjs checks those paths exist, so a docs-only
//                    rename would skip `check` and break master later); the set is read from the calendar, not listed
//                    here. README.md at the root is code as well: the fresh-clone job runs its setup block
//                    (ROOT_CODE_DOCS). scripts/ci/ci-scripts.test.mjs greps the test sources and
//                    fails when a test reads a doc this classifies as docs-only;
//   migrations=true  when any path can change what the upgrade job tests: apps/api/prisma/** (the schema and the seed
//                    as well as migrations/), the upgrade fixture, apps/api/package.json (the Prisma version),
//                    packages/shared/** (the seed imports it), pnpm-lock.yaml, scripts/ci/**, scripts/lib/pg-compare.sh
//                    (the schema snapshot it diffs) or this workflow.
// --no-renames: a code file moved into docs/ must list its old path too, or `code` would come out false.
//
//   node scripts/ci/changes.mjs <file with the changed paths>

// docs/ files a test or a CI check reads. Keep in step: the guard test in ci-scripts.test.mjs fails otherwise.
export const TEST_READ_DOCS = [
  'docs/ERROR-CODES.md', // pnpm docs:errors:test (scripts/error-code-table.mjs)
  'docs/INFRASTRUCTURE.md', // apps/api/src/config/env-doc.test.ts
  'docs/operations-calendar.md', // scripts/ops/ops-calendar.test.mjs
  'docs/reports.md', // apps/api/src/reports/reports-doc.test.ts
  'docs/runbooks/legal-publish.md', // apps/api/test/terms-notice.e2e-spec.ts
  'docs/runbooks/platform-mfa.md', // apps/api/test/platform-admin-cli.e2e-spec.ts
];

// The runbook paths a calendar text names: the ones its tests check exist.
export function calendarRunbooks(text) {
  return new Set(text.match(/docs\/runbooks\/[A-Za-z0-9_.-]+\.md/g) ?? []);
}

const CALENDAR_RUNBOOKS = calendarRunbooks(
  readFileSync(new URL('../../docs/operations-calendar.md', import.meta.url), 'utf8'),
);

const CODE_TREES = ['apps/', 'packages/', 'e2e/'];

// Root docs a CI job executes: editing one can break the fresh-clone job (scripts/ci/readme-setup.mjs).
export const ROOT_CODE_DOCS = ['README.md'];

export function isDocsOnly(path) {
  if (ROOT_CODE_DOCS.includes(path) || TEST_READ_DOCS.includes(path) || CALENDAR_RUNBOOKS.has(path)) return false;
  if (CODE_TREES.some((t) => path.startsWith(t))) return false;
  return path.startsWith('docs/') || path.startsWith('out/') || path.endsWith('.md');
}

const MIGRATION_PATHS = [
  (p) => p.startsWith('apps/api/prisma/'),
  (p) => p.startsWith('apps/api/test/fixtures/upgrade/'),
  (p) => p === 'apps/api/package.json',
  (p) => p.startsWith('packages/shared/'),
  (p) => p === 'pnpm-lock.yaml',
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
