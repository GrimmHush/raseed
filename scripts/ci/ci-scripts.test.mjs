import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDrift, parseAllow, statements } from './check-drift.mjs';
import { classify } from './changes.mjs';
import { checkGate, CODE_JOBS } from './gate.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const ALLOW = readFileSync(join(here, 'drift-allow.txt'), 'utf8');

// Prisma 6.1's own output for the D-144 drift, byte for byte: `prisma migrate diff --from-schema-datamodel <HEAD
// schema with the eight columns added to Plan> --to-schema-datamodel apps/api/prisma/schema.prisma --script`.
const PRISMA_D144 = [
  '-- AlterTable',
  'ALTER TABLE "plans" DROP COLUMN "annualPriceKes",',
  'DROP COLUMN "annualPriceUsd",',
  'DROP COLUMN "extraProjectPriceKes",',
  'DROP COLUMN "extraProjectPriceUsd",',
  'DROP COLUMN "extraSeatPriceKes",',
  'DROP COLUMN "extraSeatPriceUsd",',
  'DROP COLUMN "monthlyPriceKes",',
  'DROP COLUMN "monthlyPriceUsd";',
  '',
].join('\n');
const EMPTY = '-- This is an empty migration.\n';

// ---- check-drift ----

test('drift: the allow-list names D-144 eight plans columns', () => {
  assert.deepEqual(parseAllow(ALLOW).sort(), [
    'annualPriceKes', 'annualPriceUsd', 'extraProjectPriceKes', 'extraProjectPriceUsd',
    'extraSeatPriceKes', 'extraSeatPriceUsd', 'monthlyPriceKes', 'monthlyPriceUsd',
  ]);
});

test('drift: Prisma output of exactly the eight drops passes', () => {
  assert.deepEqual(checkDrift(PRISMA_D144, ALLOW), []);
});

test('drift: CRLF, other whitespace and another column order pass', () => {
  const reordered =
    '-- AlterTable\r\nALTER TABLE "plans"\r\n  DROP COLUMN "monthlyPriceUsd" ,  DROP COLUMN "monthlyPriceKes",\r\n' +
    'DROP COLUMN "annualPriceKes", DROP COLUMN "annualPriceUsd",\r\n' +
    'DROP COLUMN "extraProjectPriceKes",DROP COLUMN "extraProjectPriceUsd",\r\n' +
    'DROP COLUMN "extraSeatPriceKes",\r\n\tDROP COLUMN "extraSeatPriceUsd";\r\n\r\n';
  assert.equal(statements(reordered).length, 1);
  assert.deepEqual(checkDrift(reordered, ALLOW), []);
});

test('drift: an allow-list line deleted fails (the diff drops a column the list does not allow)', () => {
  const allow = ALLOW.replace('extraSeatPriceUsd\n', '');
  assert.match(checkDrift(PRISMA_D144, allow).join('\n'), /not in the allow-list: extraSeatPriceUsd/);
});

test('drift: a ninth dropped plans column fails', () => {
  const sql = PRISMA_D144.replace('DROP COLUMN "monthlyPriceUsd";', 'DROP COLUMN "monthlyPriceUsd",\nDROP COLUMN "maxProjects";');
  assert.match(checkDrift(sql, ALLOW).join('\n'), /not in the allow-list: maxProjects/);
});

test('drift: any other statement fails', () => {
  const sql = `${PRISMA_D144}\n-- AlterTable\nALTER TABLE "users" ADD COLUMN "x" TEXT;\n`;
  assert.match(checkDrift(sql, ALLOW).join('\n'), /unexpected statement.*"users"/);
  const index = `${PRISMA_D144}\n-- DropIndex\nDROP INDEX "movements_companyId_occurredAt_issue_idx";\n`;
  assert.match(checkDrift(index, ALLOW).join('\n'), /unexpected statement.*DROP INDEX/);
  const other = 'ALTER TABLE "plans" DROP COLUMN "monthlyPriceKes", ALTER COLUMN "maxProjects" SET NOT NULL;';
  assert.match(checkDrift(other, ALLOW).join('\n'), /unexpected statement/);
});

test('drift: an empty diff fails while the allow-list is not empty, and passes once it is', () => {
  assert.match(checkDrift(EMPTY, ALLOW).join('\n'), /no longer drops/);
  assert.deepEqual(checkDrift(EMPTY, '# nothing\n'), []);
});

test('drift: a column named twice in the allow-list fails', () => {
  assert.match(checkDrift(PRISMA_D144, `${ALLOW}monthlyPriceKes\n`).join('\n'), /twice: monthlyPriceKes/);
});

// ---- changes ----

test('changes: docs, markdown and out/ only is neither code nor migrations', () => {
  assert.deepEqual(classify('docs/OPERATIONS.md\nREADME.md\napps/web/NOTES.md\nout/report.html\ndocs/x/y.png\n'), {
    code: false,
    migrations: false,
  });
  assert.deepEqual(classify(''), { code: false, migrations: false });
});

test('changes: a code path is code; one outside the upgrade inputs is not migrations', () => {
  assert.deepEqual(classify('docs/a.md\napps/web/src/App.tsx\n'), { code: true, migrations: false });
  assert.deepEqual(classify('docs/ci.yml.txt\n'), { code: false, migrations: false });
});

test('changes: each upgrade input sets migrations', () => {
  for (const p of [
    'apps/api/prisma/migrations/20270101000000_x/migration.sql',
    'apps/api/prisma/schema.prisma',
    'apps/api/prisma/seed.ts',
    'apps/api/test/fixtures/upgrade/release-fixture.sql',
    'scripts/ci/create-roles.sh',
    'scripts/lib/pg-compare.sh',
    '.github/workflows/ci.yml',
  ]) {
    assert.deepEqual(classify(`${p}\n`), { code: true, migrations: true }, p);
  }
  assert.equal(classify('.github/workflows/secrets.yml\n').migrations, false);
  assert.equal(classify('scripts/lib/pg-docker.sh\n').migrations, false);
});

test('changes: CRLF input', () => {
  assert.deepEqual(classify('docs/a.md\r\napps/api/prisma/schema.prisma\r\n'), { code: true, migrations: true });
});

// ---- gate ----

const ok = (outputs, results = {}) => {
  const needs = { changes: { result: 'success', outputs } };
  for (const j of [...CODE_JOBS, 'upgrade']) needs[j] = { result: results[j] ?? 'success', outputs: {} };
  return needs;
};
const skipped = (jobs) => Object.fromEntries(jobs.map((j) => [j, 'skipped']));

test('gate: everything green passes', () => {
  assert.deepEqual(checkGate(ok({ code: 'true', migrations: 'true' })), []);
});

test('gate: a docs-only run (every job skipped, both flags false) passes', () => {
  assert.deepEqual(checkGate(ok({ code: 'false', migrations: 'false' }, skipped([...CODE_JOBS, 'upgrade']))), []);
});

test('gate: code without migrations passes with upgrade skipped', () => {
  assert.deepEqual(checkGate(ok({ code: 'true', migrations: 'false' }, skipped(['upgrade']))), []);
});

test('gate: a failed or cancelled job fails', () => {
  for (const job of [...CODE_JOBS, 'upgrade']) {
    for (const r of ['failure', 'cancelled']) {
      assert.ok(checkGate(ok({ code: 'true', migrations: 'true' }, { [job]: r })).length > 0, `${job} ${r}`);
    }
  }
  assert.ok(checkGate(ok({ code: 'false', migrations: 'false' }, { check: 'failure' })).length > 0);
});

test('gate: a job skipped while its flag is true fails', () => {
  assert.match(checkGate(ok({ code: 'true', migrations: 'true' }, skipped(['e2e']))).join('\n'), /e2e: skipped/);
  assert.match(checkGate(ok({ code: 'true', migrations: 'true' }, skipped(['upgrade']))).join('\n'), /upgrade: skipped/);
});

test('gate: changes failed, skipped or with a missing or odd output fails', () => {
  const n = ok({ code: 'true', migrations: 'true' });
  assert.ok(checkGate({ ...n, changes: { result: 'failure', outputs: {} } }).length > 0);
  assert.ok(checkGate({ ...n, changes: { result: 'skipped', outputs: {} } }).length > 0);
  assert.ok(checkGate(ok({ code: '', migrations: 'false' }, skipped([...CODE_JOBS, 'upgrade']))).length > 0);
  assert.ok(checkGate(ok({ migrations: 'false' }, skipped([...CODE_JOBS, 'upgrade']))).length > 0);
  assert.ok(checkGate(ok({ code: 'TRUE', migrations: 'false' })).length > 0);
  const { changes: _dropped, ...noChanges } = n;
  assert.ok(checkGate(noChanges).length > 0);
});

test('gate: a code job missing from needs fails', () => {
  const n = ok({ code: 'true', migrations: 'true' });
  delete n.images;
  assert.match(checkGate(n).join('\n'), /images: missing/);
});
