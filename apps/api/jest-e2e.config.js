module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testRegex: '\\.e2e-spec\\.ts$',
  // test/perf is the opt-in performance spec (`pnpm test:perf`, jest-perf.config.js).
  testPathIgnorePatterns: ['/node_modules/', '<rootDir>/test/perf/'],
  // 151002: ts-jest's isolatedModules advice, printed once per test file. Type errors still fail a test.
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json', diagnostics: { ignoreCodes: [151002] } }] },
  moduleNameMapper: { '^@raseed/shared$': '<rootDir>/../../packages/shared/src/index.ts' },
  globalSetup: '<rootDir>/test/global-setup.ts',
  setupFiles: ['<rootDir>/test/setup-env.ts'],
  // M15 (D-127): fails a file whose error responses broke the shared error schema (test/helpers/error-contract.ts).
  setupFilesAfterEnv: ['<rootDir>/test/setup-error-contract.ts'],
  // Suites share one database and mutate process.env and a plan row, so they
  // must never run in parallel. This pin holds unless the caller overrides it
  // with --maxWorkers=N; the test:e2e script passes --runInBand.
  maxWorkers: 1,
  testTimeout: 30_000,
};
