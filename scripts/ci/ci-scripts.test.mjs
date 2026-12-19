import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, posix, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDrift, parseAllow, statements } from './check-drift.mjs';
import { calendarRunbooks, classify, isDocsOnly, TEST_READ_DOCS } from './changes.mjs';
import { checkGate, CODE_JOBS, MIGRATION_JOBS } from './gate.mjs';
import { extractSetup } from './readme-setup.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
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
  assert.deepEqual(classify('docs/OPERATIONS.md\nscripts/NOTES.md\nout/report.html\ndocs/x/y.png\n'), {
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
    'apps/api/package.json',
    'packages/shared/src/subscription.ts',
    'pnpm-lock.yaml',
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

test('gate: a job the gate does not know fails it, whatever its result', () => {
  for (const result of ['failure', 'success', 'skipped']) {
    const n = ok({ code: 'true', migrations: 'true' });
    n.newjob = { result, outputs: {} };
    assert.match(checkGate(n).join('\n'), /newjob: .*does not know/, result);
  }
});

// The jobs of ci.yml, read from the text (no YAML dependency): every two-space key under `jobs:`, and gate's needs.
function workflowJobs() {
  const text = readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8').replace(/\r/g, '');
  const body = text.slice(text.indexOf('\njobs:\n') + 7);
  const jobs = [...body.matchAll(/^ {2}([A-Za-z0-9_-]+):\s*$/gm)].map((m) => m[1]);
  const gate = body.slice(body.indexOf('\n  gate:\n'));
  const needs = /^ {4}needs: \[([^\]]*)\]/m.exec(gate);
  assert.ok(needs, 'gate has a one-line `needs: [...]`');
  return { jobs, gateNeeds: needs[1].split(',').map((s) => s.trim()).filter(Boolean) };
}

test('gate: ci.yml jobs other than gate == gate.needs == changes + CODE_JOBS + MIGRATION_JOBS', () => {
  const { jobs, gateNeeds } = workflowJobs();
  assert.ok(jobs.includes('gate'));
  const sorted = (a) => [...a].sort();
  const expected = sorted(['changes', ...CODE_JOBS, ...MIGRATION_JOBS]);
  assert.deepEqual(sorted(jobs.filter((j) => j !== 'gate')), expected);
  assert.deepEqual(sorted(gateNeeds), expected);
});

test('changes: a .md under apps/, packages/ or e2e/ is code; a test-read docs/ file is code', () => {
  assert.equal(classify('apps/web/src/components/ui/__snapshots__/contrast-table.md\n').code, true);
  assert.equal(classify('packages/shared/README.md\n').code, true);
  assert.equal(classify('e2e/NOTES.md\n').code, true);
  for (const d of TEST_READ_DOCS) assert.equal(classify(`${d}\n`).code, true, d);
  assert.equal(classify('docs/OPERATIONS.md\n').code, false);
});

// M20 T4 (a): ops-calendar.test.mjs checks that every runbook the calendar names exists, so a docs-only rename of one
// would skip `check` and break master later. The named set is read from the calendar itself.
test('changes: a runbook the calendar names is code; one it does not name stays docs-only', () => {
  const calendar = readFileSync(join(root, 'docs', 'operations-calendar.md'), 'utf8');
  const named = [...calendarRunbooks(calendar)];
  assert.ok(named.length > 0, 'the calendar names no runbook');
  const live = readdirSync(join(root, 'docs', 'runbooks')).map((f) => `docs/runbooks/${f}`);
  const unnamed = live.find((p) => !named.includes(p)) ?? 'docs/runbooks/made-up-unnamed.md';
  for (const p of named) {
    assert.equal(isDocsOnly(p), false, `${p} is named by the calendar`);
    assert.equal(classify(`${p}\n`).code, true);
  }
  assert.equal(isDocsOnly(unnamed), true, `${unnamed} is not named by the calendar`);
  assert.equal(classify(`${unnamed}\n`).code, false);
});

test('changes: calendarRunbooks reads runbook paths out of text and nothing else', () => {
  assert.deepEqual([...calendarRunbooks('| a | `docs/runbooks/x-y.md` | docs/operations-log.md | docs/runbooks/x-y.md')], ['docs/runbooks/x-y.md']);
  assert.deepEqual([...calendarRunbooks('no paths')], []);
});

// Guard: every docs file a test or check reads, and every toMatchFileSnapshot target, must classify as code. A new
// test that reads a doc fails here until changes.mjs knows it.
function sourceFiles(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'coverage', '.turbo', 'playwright-report', 'test-results'].includes(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) sourceFiles(p, out);
    else if (/\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(e.name)) out.push(p);
  }
  return out;
}
const toRepo = (abs) => relative(root, abs).split(sep).join('/');

// A doc read through path.join / resolve: join(root, 'docs', 'runbooks', 'x.md') is reported as docs/runbooks/x.md.
// Only a call whose last segment is a *.md counts; the "docs" segment must be a whole quoted string.
export function docsBySegments(text) {
  const out = [];
  for (const m of text.matchAll(/['"`]docs['"`]((?:\s*,\s*['"`][A-Za-z0-9_.-]+['"`])+)/g)) {
    const segs = [...m[1].matchAll(/['"`]([^'"`]+)['"`]/g)].map((x) => x[1]);
    if (segs.at(-1).endsWith('.md')) out.push(['docs', ...segs].join('/'));
  }
  return out;
}

function testReadDocs() {
  const found = new Map();
  const files = ['apps', 'packages', 'e2e', 'scripts'].flatMap((d) => sourceFiles(join(root, d)));
  for (const file of files) {
    const rel = toRepo(file);
    if (rel.startsWith('scripts/ci/')) continue; // these files name docs paths as classifier fixtures
    // Code lines only (comments cite runbooks without reading them), and the path as a whole quoted string literal.
    const text = readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
      .join('\n');
    for (const m of text.matchAll(/['"`](?:\.\.\/)*(docs\/[A-Za-z0-9_./-]+\.md)['"`]/g)) found.set(m[1], rel);
    for (const d of docsBySegments(text)) found.set(d, rel);
    for (const m of text.matchAll(/toMatchFileSnapshot\(\s*['"`]([^'"`]+)['"`]/g)) {
      found.set(posix.normalize(posix.join(posix.dirname(rel), m[1])), rel);
    }
  }
  return found;
}

test('changes: guard: every docs file a test reads, and every file snapshot, classifies as code', () => {
  const found = testReadDocs();
  // the scan itself must see the known readers, or it proves nothing
  for (const d of [...TEST_READ_DOCS, 'apps/web/src/components/ui/__snapshots__/contrast-table.md']) {
    assert.ok(found.has(d), `the scan did not find ${d}`);
  }
  const docsOnly = [...found].filter(([p]) => isDocsOnly(p)).map(([p, by]) => `${p} (read by ${by})`);
  assert.deepEqual(docsOnly, [], 'add these to TEST_READ_DOCS in scripts/ci/changes.mjs');
});

test('changes: guard: the segment form (path.join) of a docs read is found', () => {
  assert.deepEqual(docsBySegments("readFileSync(join(root, 'docs', 'runbooks', 'x.md'), 'utf8')"), ['docs/runbooks/x.md']);
  assert.deepEqual(docsBySegments("join(__dirname, '..', 'docs', 'INFRASTRUCTURE.md')"), ['docs/INFRASTRUCTURE.md']);
  // not a read of a doc: no .md at the end, or "docs" is only part of a string
  assert.deepEqual(docsBySegments("join(root, 'docs', 'runbooks')"), []);
  assert.deepEqual(docsBySegments("join(root, 'mydocs', 'x.md')"), []);
  // RED note: without the pattern in testReadDocs, the "scan did not find docs/INFRASTRUCTURE.md" assertion above
  // fails, because env-doc.test.ts reads that file only through join(__dirname, ..., 'docs', 'INFRASTRUCTURE.md').
});

test('no package.json script runs prisma migrate dev or migrate reset (D-183)', () => {
  const dirs = [root, ...['apps', 'packages'].flatMap((d) => readdirSync(join(root, d)).map((n) => join(root, d, n)))];
  const offenders = [];
  let seen = 0;
  for (const dir of dirs) {
    const file = join(dir, 'package.json');
    if (!existsSync(file)) continue;
    seen += 1;
    for (const [name, cmd] of Object.entries(JSON.parse(readFileSync(file, 'utf8')).scripts ?? {})) {
      if (/migrate\s+(dev|reset)\b/.test(cmd)) offenders.push(`${toRepo(file)}: ${name}`);
    }
  }
  assert.ok(seen >= 4, 'the scan sees the root and the workspace package.json files');
  assert.deepEqual(offenders, []);
});

// ---- fresh-clone job: the README's setup block ----

const FENCE = '```';
const sample = (body) => `intro\n<!-- setup:start -->\n${FENCE}bash\n${body}${FENCE}\n<!-- setup:end -->\nafter\n`;

test('readme-setup: extractSetup returns the commands, without blanks and comment lines', () => {
  assert.deepEqual(extractSetup(sample('# a comment\ncp a b\n\npnpm install   # trailing\n')), ['cp a b', 'pnpm install   # trailing']);
});

test('readme-setup: extractSetup throws on missing, repeated or empty markers', () => {
  assert.throws(() => extractSetup('no markers'), /setup:start/);
  assert.throws(() => extractSetup(sample('x\n') + sample('y\n')), /twice|more than once/);
  assert.throws(() => extractSetup('<!-- setup:start -->\nno block\n<!-- setup:end -->\n'), /block/);
});

test('readme-setup: the real README has the install and deploy steps and no watcher', () => {
  const lines = extractSetup(readFileSync(join(root, 'README.md'), 'utf8'));
  assert.ok(lines.includes('pnpm install'));
  assert.ok(lines.some((l) => l.includes('db:deploy')));
  for (const l of lines) assert.ok(!/pnpm dev|--watch/.test(l), `a watcher in the setup block: ${l}`);
});

test('changes: README.md is code (the fresh-clone job runs its commands)', () => {
  assert.equal(isDocsOnly('README.md'), false);
  assert.equal(classify('README.md\n').code, true);
});

test('gate: fresh-clone is a code job', () => {
  assert.ok(CODE_JOBS.includes('fresh-clone'));
});
