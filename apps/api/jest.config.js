module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testRegex: '\\.(test|spec)\\.ts$',
  testPathIgnorePatterns: ['/node_modules/', '/dist/', '\\.e2e-spec\\.ts$'],
  // 151002: ts-jest's isolatedModules advice, printed once per test file. Type errors still fail a test.
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json', diagnostics: { ignoreCodes: [151002] } }] },
  moduleNameMapper: { '^@raseed/shared$': '<rootDir>/../../packages/shared/src/index.ts' },
  clearMocks: true,
  // M16-o: coverage is report-only (no coverageThreshold; nothing fails on a percentage). Collected from the domain
  // logic only, and only when `--coverage` is passed (the `test:coverage` script and CI); the e2e config has none.
  collectCoverageFrom: [
    'src/{valuation,movements,transfers,imports,billing,entitlements,sync,auth,edit-requests}/**/*.ts',
    '!src/**/*.{test,spec}.ts',
    '!src/**/*.module.ts',
    '!src/**/dto/**',
    '!src/**/*.dto.ts',
    '!src/**/*.schema.ts',
    '!src/**/index.ts',
  ],
  coverageDirectory: 'coverage',
  coverageReporters: ['text-summary', 'json-summary', 'lcov'],
  // Final review I2, a backstop only: a test that takes 44 ms alone must not fail at 5 s on a loaded machine.
  testTimeout: 15_000,
};
