#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// M18 Task 2 (ruling M18-f step 7, D-165): the drift check of the CI upgrade job. `prisma migrate diff ... --script`
// prints what would make the database the migrations build match schema.prisma. While D-144 waits for its contract
// half, that is exactly one ALTER TABLE "plans" dropping the eight price columns, so `--exit-code` alone would always
// fail. This compares SETS: the DROP COLUMN names on "plans" must equal the allow-list (scripts/ci/drift-allow.txt),
// and any other statement fails. Whitespace, comments and column order cannot fail it.
//
//   node scripts/ci/check-drift.mjs <prisma migrate diff --script output> <allow-list file>

const PLANS_DROP = /^ALTER TABLE "plans"\s+(DROP COLUMN "[A-Za-z0-9_]+"\s*,\s*)*DROP COLUMN "[A-Za-z0-9_]+"$/;

// The allow-list: one column name a line; blank lines and # comments are ignored.
export function parseAllow(text) {
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('#'));
}

// The statements of a --script output, comments and blank lines removed. Prisma prints "-- This is an empty
// migration." and nothing else when there is no difference.
export function statements(sql) {
  return sql
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .split(';')
    .map((s) => s.trim().replace(/\s+/g, ' '))
    .filter((s) => s !== '');
}

// Returns the list of problems; empty when the drift is exactly the allowed plans drops.
export function checkDrift(sql, allowText) {
  const allowed = parseAllow(allowText);
  const problems = [];
  const dupes = allowed.filter((c, i) => allowed.indexOf(c) !== i);
  if (dupes.length) problems.push(`the allow-list names a column twice: ${[...new Set(dupes)].join(', ')}`);
  const dropped = [];
  for (const s of statements(sql)) {
    if (!PLANS_DROP.test(s)) {
      problems.push(`unexpected statement (only the D-144 plans DROP COLUMNs are allowed): ${s}`);
      continue;
    }
    for (const m of s.matchAll(/DROP COLUMN "([A-Za-z0-9_]+)"/g)) dropped.push(m[1]);
  }
  const allowSet = new Set(allowed);
  const dropSet = new Set(dropped);
  const extra = [...dropSet].filter((c) => !allowSet.has(c)).sort();
  const missing = [...allowSet].filter((c) => !dropSet.has(c)).sort();
  if (extra.length) problems.push(`plans columns dropped but not in the allow-list: ${extra.join(', ')}`);
  if (missing.length) {
    problems.push(
      `allow-list columns the diff no longer drops: ${missing.join(', ')} (if D-144's contract half landed, empty ` +
        'scripts/ci/drift-allow.txt in the same change)',
    );
  }
  return problems;
}

async function main() {
  const [sqlPath, allowPath] = process.argv.slice(2);
  if (!sqlPath || !allowPath) {
    console.error('usage: node scripts/ci/check-drift.mjs <diff.sql> <drift-allow.txt>');
    process.exitCode = 2;
    return;
  }
  const sql = await readFile(sqlPath, 'utf8');
  const problems = checkDrift(sql, await readFile(allowPath, 'utf8'));
  if (problems.length === 0) {
    console.log(`drift: ok (only the ${parseAllow(await readFile(allowPath, 'utf8')).length} allowed plans DROP COLUMNs)`);
    return;
  }
  console.error('drift: schema.prisma and the migrations disagree beyond the allow-list.');
  for (const p of problems) console.error(`  ${p}`);
  console.error('---- prisma migrate diff --script ----');
  console.error(sql);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
