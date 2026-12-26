#!/usr/bin/env node
import { pathToFileURL } from 'node:url';

// M18 Task 2 (D-165): the `gate` job of .github/workflows/ci.yml, which master requires (with gitleaks). It runs
// always (`if: always()`) and reads `toJSON(needs)` from $NEEDS. It passes only when:
//   - `changes` succeeded and printed both outputs as exactly "true" or "false";
//   - every code job succeeded, or `code` is false and the job was skipped;
//   - `upgrade` succeeded, or `migrations` is false and it was skipped;
//   - no other job is in `needs` (an unknown job fails the gate, whatever its result).
// A failed, cancelled or unexpectedly skipped job fails the gate, so a mis-wired filter cannot turn the run green by
// skipping everything.
//
//   NEEDS='${{ toJSON(needs) }}' node scripts/ci/gate.mjs

export const CODE_JOBS = ['check', 'unit-web', 'e2e', 'browser', 'build', 'images', 'fresh-clone'];
export const MIGRATION_JOBS = ['upgrade'];

// Returns the list of problems; empty when the gate passes.
export function checkGate(needs) {
  const problems = [];
  const changes = needs?.changes;
  if (!changes || changes.result !== 'success') {
    return [`changes: ${changes ? changes.result : 'missing from needs'} (it must succeed)`];
  }
  const flags = {};
  for (const name of ['code', 'migrations']) {
    const v = changes.outputs?.[name];
    if (v !== 'true' && v !== 'false') problems.push(`changes.outputs.${name} is ${JSON.stringify(v)}, not "true" or "false"`);
    flags[name] = v === 'true';
  }
  if (problems.length) return problems;
  // A job the gate does not know (added to `needs` but not to the lists above) fails it, whatever its result: the
  // gate cannot say when such a job may be skipped. Add it to CODE_JOBS or MIGRATION_JOBS.
  const known = new Set(['changes', ...CODE_JOBS, ...MIGRATION_JOBS]);
  for (const job of Object.keys(needs)) {
    if (!known.has(job)) problems.push(`${job}: ${needs[job]?.result} (a job the gate does not know; add it to scripts/ci/gate.mjs)`);
  }
  const expect = (jobs, flag) => {
    for (const job of jobs) {
      const r = needs[job]?.result;
      if (r === 'success') continue;
      if (!flag && r === 'skipped') continue;
      problems.push(`${job}: ${r ?? 'missing from needs'} (${flag ? 'it must succeed' : 'it must succeed or be skipped'})`);
    }
  };
  expect(CODE_JOBS, flags.code);
  expect(MIGRATION_JOBS, flags.migrations);
  return problems;
}

function main() {
  let needs;
  try {
    needs = JSON.parse(process.env.NEEDS ?? '');
  } catch {
    console.error('gate: $NEEDS is not the JSON of `needs`');
    process.exitCode = 1;
    return;
  }
  for (const [job, v] of Object.entries(needs)) console.log(`  ${job}: ${v.result}`);
  const problems = checkGate(needs);
  if (problems.length === 0) {
    console.log('gate: pass');
    return;
  }
  for (const p of problems) console.error(`gate: ${p}`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
