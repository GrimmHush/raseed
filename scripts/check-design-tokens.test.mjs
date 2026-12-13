import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkSources, findTokenViolations } from './check-design-tokens.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-design-tokens.mjs');
const WEB = 'apps/web/src/routes/X.tsx';
const rules = (file, src) => findTokenViolations(file, src).map((h) => h.rule);

test('flags a hex colour in a component', () => {
  assert.deepEqual(rules(WEB, '<rect fill="#0f766e" />'), ['hex']);
  assert.deepEqual(rules(WEB, "const c = '#FFF';"), ['hex']);
});

test('flags an arbitrary px class', () => {
  assert.deepEqual(rules(WEB, '<p className="text-[13px]">x</p>'), ['px']);
  assert.deepEqual(rules(WEB, '<p className="lg:text-[40px] -mt-[2px]">x</p>'), ['px', 'px']);
});

test('flags ad hoc number formatting', () => {
  assert.deepEqual(rules(WEB, 'const s = n.toFixed(2);'), ['format']);
  assert.deepEqual(rules(WEB, 'const s = n.toLocaleString();'), ['format']);
  assert.deepEqual(rules(WEB, "const f = new Intl.NumberFormat('en');"), ['format']);
  assert.deepEqual(rules('packages/shared/src/other.ts', 'd.toFixed(2)'), ['format']);
});

test('accepts token classes, rem arbitrary values and the shared formatters', () => {
  const src = [
    '<p className="text-sm text-ink bg-brand-700 min-w-[40rem]">{formatQtyUnit(q, u, locale)}</p>',
    '<a href="#main">skip</a>',
    "const id = `#${row.id}`;",
  ].join('\n');
  assert.deepEqual(findTokenViolations(WEB, src), []);
});

test('the formatter module itself may format numbers, but not colours', () => {
  assert.deepEqual(rules('packages/shared/src/format.ts', "new Intl.NumberFormat('en'); d.toFixed(2)"), []);
});

test('reports file, line and the offending text', () => {
  const [hit] = findTokenViolations(WEB, 'one\ntwo\n<i className="w-[3px]" />');
  assert.deepEqual({ line: hit.line, text: hit.text, file: hit.file }, { line: 3, text: '[3px]', file: WEB });
});

test('an allow-list entry clears its hit only, and needs a reason', () => {
  const files = [{ file: WEB, source: 'a.toFixed(1)\nb.toFixed(2)' }];
  const allow = [{ file: WEB, rule: 'format', line: 'a.toFixed(1)', reason: 'fixture' }];
  const { violations, stale, invalid } = checkSources(files, allow);
  assert.deepEqual(violations.map((v) => v.line), [2]);
  assert.deepEqual(stale, []);
  assert.deepEqual(invalid, []);
  const unexplained = checkSources(files, [{ ...allow[0], reason: ' ' }]);
  assert.equal(unexplained.invalid.length, 1);
  assert.equal(unexplained.violations.length, 2, 'an entry without a reason allows nothing');
});

test('an allow-list entry that matches nothing is reported as stale', () => {
  const { stale } = checkSources([{ file: WEB, source: 'clean' }], [{ file: WEB, rule: 'hex', line: '#fff', reason: 'gone' }]);
  assert.equal(stale.length, 1);
});

/** The CLI over a throwaway repo: proves the globs reach a new file and the exit code. */
function runIn(files) {
  const root = mkdtempSync(join(tmpdir(), 'design-tokens-'));
  try {
    for (const [path, source] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), source);
    }
    return spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: 'utf8' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('CLI: a fixture with a hex colour fails and names it', () => {
  const run = runIn({ 'apps/web/src/components/Chart.tsx': '<rect fill="#0f766e" />\n' });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stderr, /apps\/web\/src\/components\/Chart\.tsx:1 {2}hex {2}#0f766e/);
});

test('CLI: a clean fixture passes', () => {
  const run = runIn({
    'apps/web/src/components/Chart.tsx': '<rect className="fill-brand-700" />\n',
    'packages/shared/src/format.ts': "new Intl.NumberFormat('en')\n",
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /design-tokens: ok/);
});

test('CLI: tests and security-headers.ts are not scanned', () => {
  const run = runIn({
    'apps/web/src/components/Chart.test.tsx': '<rect fill="#0f766e" />\n',
    'apps/web/src/test/fixtures.ts': 'n.toFixed(2)\n',
    'apps/web/security-headers.ts': "const h = '#abc';\n",
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});
