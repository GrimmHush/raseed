import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildReport, parseLine, percentile, toRequest } from './log-latency-report.mjs';

const script = fileURLToPath(new URL('./log-latency-report.mjs', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/api-request-log.ndjson', import.meta.url));

const run = (...args) => execFileSync(process.execPath, [script, ...args], { encoding: 'utf8' });
const row = (out, route) => out.split('\n').find((l) => l.startsWith(route))?.trim().split(/\s{2,}/);

test('prints p50, p95 and p99 per route template, with the error share', () => {
  const out = run(fixture);
  // route, count, req/min, 4xx%, 5xx%, p50, p95, p99
  assert.deepEqual(row(out, 'GET /api/items/:id')?.slice(1), ['100', '60.61', '0.0', '0.0', '50', '95', '99']);
  assert.deepEqual(row(out, 'POST /api/movements')?.slice(3), ['10.0', '10.0', '50', '100', '100']);
  assert.ok(row(out, 'GET (unmatched)'), 'a request no route matched is grouped, not dropped');
});

test('reads a line the export wrapped in a message field', () => {
  assert.deepEqual(row(run(fixture), 'GET /api/projects')?.slice(1, 2), ['1']);
});

test('ignores /health*, other log lines and noise', () => {
  const out = run(fixture);
  assert.doesNotMatch(out, /health|sync batch/);
  assert.match(out, /^112 requests/);
});

test('reads standard input when no file is given', () => {
  const line = '{"msg":"request completed","method":"GET","route":"/a","statusCode":200,"responseTime":5,"time":1}';
  const out = execFileSync(process.execPath, [script], { input: line, encoding: 'utf8' });
  assert.match(out, /GET \/a/);
});

test('--help says how to export from Railway', () => {
  assert.match(run('--help'), /railway logs --json/);
});

test('percentile is nearest rank', () => {
  const sorted = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.deepEqual([50, 95, 99, 100].map((p) => percentile(sorted, p)), [50, 95, 99, 100]);
  assert.equal(percentile([7], 99), 7);
});

test('parseLine and toRequest reject what is not a finished request', () => {
  assert.equal(parseLine('plain text'), null);
  assert.equal(toRequest(parseLine('{"msg":"sync batch","applied":1}')), null);
  assert.equal(toRequest({ msg: 'request completed', path: '/health/ready', statusCode: 200, responseTime: 1 }), null);
  assert.equal(buildReport([]).rows.length, 0);
});

test('--min-count must be a whole number of at least 1: anything else prints usage and exits 2', () => {
  for (const bad of ['abc', '0', '1.5', '-2', '']) {
    const result = spawnSync(process.execPath, [script, '--min-count', bad, fixture], { encoding: 'utf8' });
    assert.equal(result.status, 2, `--min-count '${bad}'`);
    assert.match(result.stderr, /--min-count needs a whole number/);
    assert.match(result.stderr, /Usage:/);
    assert.equal(result.stdout, '');
  }
  assert.equal(spawnSync(process.execPath, [script, '--min-count'], { encoding: 'utf8' }).status, 2);
  assert.equal(spawnSync(process.execPath, [script, '--min-count', '2', fixture], { encoding: 'utf8' }).status, 0);
});
