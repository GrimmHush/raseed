// The opt-in performance spec (HANDOVER section 13 targets). Not part of `test:e2e` or CI:
// jest-e2e.config.js ignores test/perf, and this config matches only it.
const base = require('./jest-e2e.config.js');

module.exports = {
  ...base,
  testPathIgnorePatterns: ['/node_modules/'],
  testRegex: 'test/perf/.*\\.e2e-spec\\.ts$',
  testTimeout: 600_000,
};
