// `seed:large` (scripts/seed-large.ts) runs under Jest because tsx cannot boot the Nest app. This config matches only
// its runner, test/seed/*.seed-spec.ts, which jest-e2e.config.js and jest-perf.config.js never match.
const base = require('./jest-e2e.config.js');

module.exports = {
  ...base,
  testRegex: 'test/seed/.*\\.seed-spec\\.ts$',
  // Runs the local-database guard before the e2e global setup writes the plan rows (test/seed/global-setup.ts).
  globalSetup: '<rootDir>/test/seed/global-setup.ts',
  testTimeout: 1_800_000,
};
