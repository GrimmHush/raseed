module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testRegex: '\\.e2e-spec\\.ts$',
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }] },
  moduleNameMapper: { '^@raseed/shared$': '<rootDir>/../../packages/shared/src/index.ts' },
  globalSetup: '<rootDir>/test/global-setup.ts',
  setupFiles: ['<rootDir>/test/setup-env.ts'],
  // Suites share one database and mutate process.env and a plan row, so they
  // must never run in parallel. This pin holds unless the caller overrides it
  // with --maxWorkers=N; the test:e2e script passes --runInBand.
  maxWorkers: 1,
  testTimeout: 30_000,
};
