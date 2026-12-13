module.exports = {
  rootDir: '.',
  testEnvironment: 'node',
  testRegex: '\\.(test|spec)\\.ts$',
  testPathIgnorePatterns: ['/node_modules/', '/dist/', '\\.e2e-spec\\.ts$'],
  transform: { '^.+\\.ts$': ['ts-jest', { tsconfig: 'tsconfig.json' }] },
  moduleNameMapper: { '^@raseed/shared$': '<rootDir>/../../packages/shared/src/index.ts' },
  clearMocks: true,
  // Final review I2, a backstop only: a test that takes 44 ms alone must not fail at 5 s on a loaded machine.
  testTimeout: 15_000,
};
