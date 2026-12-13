const browserFloor = require('../../eslint-browser-floor.cjs');

module.exports = {
  extends: ['../../.eslintrc.cjs'],
  parserOptions: { project: ['./tsconfig.json'], tsconfigRootDir: __dirname },
  rules: {
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/no-misused-promises': 'error',
    '@typescript-eslint/await-thenable': 'error',
    // Final review I1 (ruling F-1): this code runs in the browser too; no API above its floor (D-102).
    ...browserFloor.rules,
  },
  overrides: [
    { files: browserFloor.testFiles, rules: { 'no-restricted-properties': 'off', 'no-restricted-globals': 'off' } },
  ],
};
